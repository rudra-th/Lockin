//! Desktop shell integration: tray icon, global shortcuts, single instance and
//! native notifications. Everything here is best-effort; a failure to bind a
//! tray icon or shortcut never stops the app.
//!
//! Tray and hotkey callbacks arrive on their own threads. They send a
//! `ShellEvent` over a channel and wake egui with `Context::request_repaint()`;
//! `App::tick_shell` drains the channel on the UI thread.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use eframe::egui;
use eframe::egui::ViewportCommand;
use global_hotkey::hotkey::{Code, HotKey, Modifiers};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
use tray_icon::menu::{CheckMenuItem, Menu, MenuEvent, MenuItem};
use tray_icon::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};

const INSTANCE_ADDR: &str = "127.0.0.1:48732";

/// Headless QA modes (`LOCKIN_SHOT` or `LOCKIN_QUIT_MS`) skip the tray,
/// shortcuts and single-instance listener so parallel captures never collide.
pub fn headless() -> bool {
    std::env::var("LOCKIN_SHOT").map(|s| !s.is_empty()).unwrap_or(false)
        || std::env::var("LOCKIN_QUIT_MS").is_ok()
}

/// Whether to show the launch splash. `LOCKIN_SPLASH` forces it (for QA
/// captures), `LOCKIN_NO_SPLASH` and headless/demo modes skip it.
pub fn splash_enabled(demo: bool) -> bool {
    if std::env::var("LOCKIN_SPLASH").map(|s| !s.is_empty()).unwrap_or(false) {
        return true;
    }
    !demo && !headless() && std::env::var("LOCKIN_NO_SPLASH").is_err()
}

#[derive(Clone, Copy, Debug)]
pub enum ShellEvent {
    Show,
    Focus,
    ToggleMini,
    Quit,
}

pub struct Shell {
    pub rx: Receiver<ShellEvent>,
    mini_item: Option<CheckMenuItem>,
    _tray: Option<TrayIcon>,
    _hotkeys: Option<GlobalHotKeyManager>,
}

impl Shell {
    /// Keep the tray check mark in sync with the mini widget's real state.
    pub fn set_mini_checked(&self, on: bool) {
        if let Some(item) = &self.mini_item {
            if item.is_checked() != on {
                item.set_checked(on);
            }
        }
    }
}

fn pending_listener() -> &'static Mutex<Option<TcpListener>> {
    static CELL: OnceLock<Mutex<Option<TcpListener>>> = OnceLock::new();
    CELL.get_or_init(|| Mutex::new(None))
}

/// Bind the single-instance port for the primary process, or forward a show
/// request to the running instance and return `Err(())` for the second one.
pub fn claim_instance(qa: bool) -> Result<(), ()> {
    if qa {
        return Ok(());
    }
    match TcpListener::bind(INSTANCE_ADDR) {
        Ok(listener) => {
            if let Ok(mut slot) = pending_listener().lock() {
                *slot = Some(listener);
            }
            Ok(())
        }
        Err(_) => {
            // Another instance owns the port. Ping it until its listener is up.
            for _ in 0..40 {
                if let Ok(mut stream) = TcpStream::connect(INSTANCE_ADDR) {
                    let _ = stream.write_all(b"show");
                    return Err(());
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            // Stale socket we cannot reach: try to claim it after all.
            match TcpListener::bind(INSTANCE_ADDR) {
                Ok(listener) => {
                    if let Ok(mut slot) = pending_listener().lock() {
                        *slot = Some(listener);
                    }
                    Ok(())
                }
                Err(_) => Err(()),
            }
        }
    }
}

fn tray_icon_from_png() -> Option<tray_icon::Icon> {
    let bytes = include_bytes!("../../../desktop/src-tauri/icons/128x128.png");
    let img = image::load_from_memory(bytes).ok()?.to_rgba8();
    let (w, h) = img.dimensions();
    tray_icon::Icon::from_rgba(img.into_raw(), w, h).ok()
}

impl Shell {
    /// Start the desktop shell pieces. `qa` (headless screenshot / quit timer)
    /// skips the tray, hotkeys and listener so parallel QA runs never collide.
    pub fn start(ctx: &egui::Context, qa: bool, mini_on: bool) -> Self {
        let (tx, rx) = mpsc::channel::<ShellEvent>();
        let mut tray = None;
        let mut mini_item = None;
        let mut hotkeys = None;
        if !qa {
            /* ----- single-instance listener ----- */
            if let Some(listener) = pending_listener().lock().ok().and_then(|mut g| g.take()) {
                let tx = tx.clone();
                let ctx = ctx.clone();
                std::thread::spawn(move || {
                    for stream in listener.incoming().flatten() {
                        let mut buf = [0u8; 32];
                        let mut s = stream;
                        let _ = s.read(&mut buf);
                        let _ = tx.send(ShellEvent::Show);
                        ctx.request_repaint();
                    }
                });
            }

            /* ----- tray icon ----- */
            let open = MenuItem::with_id("show", "Open Lockin", true, None::<tray_icon::menu::accelerator::Accelerator>);
            let focus = MenuItem::with_id("focus", "Start 25-minute focus", true, None::<tray_icon::menu::accelerator::Accelerator>);
            let mini = CheckMenuItem::with_id(
                "mini",
                "Mini widget",
                true,
                mini_on,
                None::<tray_icon::menu::accelerator::Accelerator>,
            );
            let quit = MenuItem::with_id("quit", "Quit Lockin", true, None::<tray_icon::menu::accelerator::Accelerator>);
            if let Ok(menu) = Menu::with_items(&[&open, &focus, &mini, &quit]) {
                let menu_tx = tx.clone();
                let menu_ctx = ctx.clone();
                MenuEvent::set_event_handler(Some(move |event: MenuEvent| {
                    let ev = match event.id.0.as_str() {
                        "show" => ShellEvent::Show,
                        "focus" => ShellEvent::Focus,
                        "mini" => ShellEvent::ToggleMini,
                        "quit" => ShellEvent::Quit,
                        _ => return,
                    };
                    let _ = menu_tx.send(ev);
                    menu_ctx.request_repaint();
                }));
                let tray_tx = tx.clone();
                let tray_ctx = ctx.clone();
                TrayIconEvent::set_event_handler(Some(move |event: TrayIconEvent| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let _ = tray_tx.send(ShellEvent::Show);
                        tray_ctx.request_repaint();
                    }
                }));
                let mut builder = TrayIconBuilder::new()
                    .with_menu(Box::new(menu))
                    .with_tooltip("Lockin")
                    .with_menu_on_left_click(false);
                if let Some(icon) = tray_icon_from_png() {
                    builder = builder.with_icon(icon);
                }
                match builder.build() {
                    Ok(t) => {
                        tray = Some(t);
                        mini_item = Some(mini);
                    }
                    Err(e) => eprintln!("[lockin] tray icon failed: {e}"),
                }
            }

            /* ----- global shortcuts: Ctrl+Shift+L show, Ctrl+Shift+F focus, Ctrl+Shift+M mini ----- */
            if let Ok(manager) = GlobalHotKeyManager::new() {
                let show_key = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyL);
                let focus_key = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyF);
                let mini_key = HotKey::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyM);
                let show_id = show_key.id();
                let focus_id = focus_key.id();
                let mini_id = mini_key.id();
                let _ = manager.register(show_key);
                let _ = manager.register(focus_key);
                let _ = manager.register(mini_key);
                let hk_tx = tx.clone();
                let hk_ctx = ctx.clone();
                GlobalHotKeyEvent::set_event_handler(Some(move |event: GlobalHotKeyEvent| {
                    if event.state() != HotKeyState::Pressed {
                        return;
                    }
                    let ev = if event.id() == show_id {
                        ShellEvent::Show
                    } else if event.id() == focus_id {
                        ShellEvent::Focus
                    } else if event.id() == mini_id {
                        ShellEvent::ToggleMini
                    } else {
                        return;
                    };
                    let _ = hk_tx.send(ev);
                    hk_ctx.request_repaint();
                }));
                hotkeys = Some(manager);
            }
        }
        Self {
            rx,
            mini_item,
            _tray: tray,
            _hotkeys: hotkeys,
        }
    }
}

/// Bring the main window back from hidden-to-tray or minimized.
pub fn show_window(ctx: &egui::Context) {
    let root = egui::ViewportId::ROOT;
    ctx.send_viewport_cmd_to(root, ViewportCommand::Visible(true));
    ctx.send_viewport_cmd_to(root, ViewportCommand::Minimized(false));
    ctx.send_viewport_cmd_to(root, ViewportCommand::Focus);
}

/// Native system notification, truncated like the Tauri command.
pub fn notify(title: &str, body: &str) {
    let title: String = title.chars().take(80).collect();
    let body: String = body.chars().take(220).collect();
    let _ = notify_rust::Notification::new()
        .app_id("com.lockin.desktop")
        .summary(&title)
        .body(&body)
        .show();
}

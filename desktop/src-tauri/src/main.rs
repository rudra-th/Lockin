#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auth;
mod guard;

use guard::{autostart_enabled, set_autostart, Guard, Policy};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

struct Flags {
    quitting: AtomicBool,
}

fn show_main(app: &AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.close();
    }
}

fn quit_now(app: &AppHandle) {
    if let Some(guard) = app.try_state::<Arc<Guard>>() {
        guard.shutdown();
    }
    if let Some(flags) = app.try_state::<Flags>() {
        flags.quitting.store(true, Ordering::SeqCst);
    }
    app.exit(0);
}

fn status_value(guard: &Guard) -> Value {
    serde_json::to_value(guard.status()).unwrap_or(Value::Null)
}

#[tauri::command]
fn finish_splash(app: AppHandle) {
    show_main(&app);
}

#[tauri::command]
fn get_guard_status(guard: State<'_, Arc<Guard>>) -> Value {
    status_value(&guard)
}

#[tauri::command]
fn set_guard_policy(guard: State<'_, Arc<Guard>>, policy: Policy) -> Value {
    guard.set_policy(policy);
    status_value(&guard)
}

#[tauri::command]
fn set_guard_enabled(guard: State<'_, Arc<Guard>>, enabled: bool) -> Value {
    guard.set_enabled(enabled);
    status_value(&guard)
}

#[tauri::command]
fn get_app_info() -> Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "guardSupported": cfg!(windows),
        "autostart": autostart_enabled(),
    })
}

#[tauri::command]
fn set_autostart_enabled(enabled: bool) -> bool {
    set_autostart(enabled);
    autostart_enabled()
}

#[tauri::command]
fn open_url(url: String) -> bool {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return false;
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        return std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .creation_flags(0x0800_0000)
            .spawn()
            .is_ok();
    }
    #[cfg(not(windows))]
    {
        false
    }
}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) -> bool {
    app.notification()
        .builder()
        .title(title.chars().take(80).collect::<String>())
        .body(body.chars().take(220).collect::<String>())
        .show()
        .is_ok()
}

fn allowed_ai_url(url: &str) -> bool {
    if url.starts_with("https://") {
        return true;
    }
    if let Some(rest) = url.strip_prefix("http://") {
        let host = rest.split('/').next().unwrap_or("").split(':').next().unwrap_or("");
        return host.eq_ignore_ascii_case("localhost")
            || host == "127.0.0.1"
            || host == "[::1]";
    }
    false
}

#[derive(serde::Serialize)]
struct AiReply {
    ok: bool,
    status: u16,
    body: String,
}

/* BYOK AI requests go through Rust so the packaged app is never blocked by
   WebView CORS rules. Only https (or local http for Ollama) is allowed. */
#[tauri::command]
async fn ai_http(
    method: String,
    url: String,
    headers: std::collections::HashMap<String, String>,
    body: Option<String>,
) -> Result<AiReply, String> {
    if !allowed_ai_url(&url) {
        return Err("Use an https address (or a local http one).".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;
    let mut req = if method.eq_ignore_ascii_case("GET") {
        client.get(&url)
    } else {
        client.post(&url)
    };
    for (k, v) in headers {
        req = req.header(k, v);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    let res = req.send().await.map_err(|e| {
        if e.is_timeout() {
            "The provider took too long to answer.".to_string()
        } else {
            format!("Could not reach the provider. {e}")
        }
    })?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| e.to_string())?;
    Ok(AiReply {
        ok: (200..300).contains(&status),
        status,
        body: text,
    })
}

#[tauri::command]
fn win_minimize(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.minimize();
    }
}

#[tauri::command]
fn win_toggle_maximize(app: AppHandle) -> bool {
    if let Some(w) = app.get_webview_window("main") {
        let max = w.is_maximized().unwrap_or(false);
        if max {
            let _ = w.unmaximize();
        } else {
            let _ = w.maximize();
        }
        return !max;
    }
    false
}

#[tauri::command]
fn win_close(app: AppHandle) {
    if let Some(flags) = app.try_state::<Flags>() {
        if flags.quitting.load(Ordering::SeqCst) {
            quit_now(&app);
            return;
        }
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
}

#[tauri::command]
fn win_set_fullscreen(app: AppHandle, on: bool) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_fullscreen(on);
    }
}

#[tauri::command]
fn quit_app(app: AppHandle) {
    quit_now(&app);
}

fn main() {
    let guard = Guard::start().expect("Lockin guard could not bind its local port");

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show_main(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    if shortcut.matches(Modifiers::CONTROL | Modifiers::SHIFT, Code::KeyL) {
                        show_main(app);
                    } else if shortcut.matches(Modifiers::CONTROL | Modifiers::SHIFT, Code::KeyF) {
                        show_main(app);
                        let _ = app.emit("shortcut", "focus");
                    }
                })
                .build(),
        )
        .manage(guard)
        .manage(Flags {
            quitting: AtomicBool::new(false),
        })
        .invoke_handler(tauri::generate_handler![
            finish_splash,
            get_guard_status,
            set_guard_policy,
            set_guard_enabled,
            get_app_info,
            set_autostart_enabled,
            open_url,
            auth::google_sign_in,
            auth::auth_refresh,
            auth::cloud_http,
            ai_http,
            notify,
            win_minimize,
            win_toggle_maximize,
            win_close,
            win_set_fullscreen,
            quit_app,
        ])
        .setup(|app| {
            let _ = app
                .global_shortcut()
                .register(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyL));
            let _ = app
                .global_shortcut()
                .register(Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyF));

            let splash = tauri::WebviewWindowBuilder::new(
                app,
                "splash",
                tauri::WebviewUrl::App("splash.html".into()),
            )
            .title("Lockin")
            .inner_size(520.0, 320.0)
            .decorations(false)
            .transparent(false)
            .background_color(tauri::window::Color(7, 8, 10, 255))
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .center()
            .build()
            .map_err(|e| { eprintln!("lockin: splash window failed: {e}"); e })?;

            let main_builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Lockin")
            .inner_size(1440.0, 920.0)
            .min_inner_size(1120.0, 700.0)
            .decorations(false)
            .visible(false)
            .center();
            /* No custom additional_browser_args here: passing any replaces the
               defaults and makes WebView2 159 refuse to create this second
               webview (0x8007139F). The guard itself runs in Rust, off the UI
               thread, so hidden-to-tray sessions stay enforced. */

            let main = main_builder.build().map_err(|e| { eprintln!("lockin: main window failed: {e}"); e })?;
            let _ = splash.set_focus();
            let _ = main.hide();

            let close_handle = app.handle().clone();
            let close_window = main.clone();
            main.on_window_event(move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let quitting = close_handle
                        .try_state::<Flags>()
                        .map(|f| f.quitting.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if !quitting {
                        api.prevent_close();
                        let _ = close_window.hide();
                    }
                }
            });

            let show_item = MenuItem::with_id(app, "show", "Open Lockin", true, None::<&str>)?;
            let focus_item =
                MenuItem::with_id(app, "focus", "Start 25-minute focus", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Lockin", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &focus_item, &quit_item])?;
            let mut tray = TrayIconBuilder::with_id("lockin-tray")
                .menu(&menu)
                .tooltip("Lockin")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main(app),
                    "focus" => {
                        show_main(app);
                        let _ = app.emit("shortcut", "focus");
                    }
                    "quit" => quit_now(app),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            let _ = tray.build(app);

            // If the splash never finishes (an unlikely webview crash), show
            // the app anyway. The guard fails open, never closed.
            let fallback = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(3500));
                if let Some(main) = fallback.get_webview_window("main") {
                    if !main.is_visible().unwrap_or(false) {
                        show_main(&fallback);
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Lockin")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(guard) = app_handle.try_state::<Arc<Guard>>() {
                    guard.shutdown();
                }
            }
        });
}

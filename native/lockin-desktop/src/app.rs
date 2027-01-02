//! The native Lockin desktop shell: frameless window chrome, left rail, local
//! persistence hooks and the view dispatcher. Screens live in `views/`.

use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Datelike;
use eframe::egui::{
    self, Align, Align2, Color32, CornerRadius, Frame, Layout, Margin, Pos2, Rect, RichText, Sense,
    Stroke, Ui, Vec2,
};
use lockin_core::*;

use crate::audio::{self, Chime, Session as Cue};
use crate::guard::{Guard, GuardStatus};
use crate::theme::{self, *};
use crate::widgets::{self};
use crate::{store, views};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum View {
    Today,
    Focus,
    Plan,
    Blocking,
    Progress,
    Settings,
}

pub const NAV: [(View, &str); 6] = [
    (View::Today, "Today"),
    (View::Focus, "Focus"),
    (View::Plan, "Plan"),
    (View::Blocking, "Blocking"),
    (View::Progress, "Progress"),
    (View::Settings, "Settings"),
];

#[derive(Clone)]
pub struct EditBlock {
    pub id: Option<String>,
    pub name: String,
    pub kind: String,
    pub start: String,
    pub end: String,
    pub days: [bool; 7],
    pub alarm: bool,
    pub end_alert: bool,
    pub remind: i64,
    pub lock: String,
    pub date: Option<String>,
    pub created_at: i64,
    pub error: String,
}

impl EditBlock {
    pub fn new_default(weekday: u8, start_min: i64, end_min: i64) -> Self {
        let mut days = [false; 7];
        if (weekday as usize) < 7 {
            days[weekday as usize] = true;
        }
        Self {
            id: None,
            name: "Study".into(),
            kind: "study".into(),
            start: to_hm(start_min),
            end: to_hm(end_min),
            days,
            alarm: true,
            end_alert: true,
            remind: 5,
            lock: "off".into(),
            date: None,
            created_at: 0,
            error: String::new(),
        }
    }

    pub fn from_schedule(s: &Schedule) -> Self {
        let mut days = [false; 7];
        for d in &s.days {
            if (*d as usize) < 7 {
                days[*d as usize] = true;
            }
        }
        Self {
            id: Some(s.id.clone()),
            name: s.name.clone(),
            kind: s.kind.clone(),
            start: s.start.clone(),
            end: s.end.clone(),
            days,
            alarm: s.alarm,
            end_alert: s.end_alert,
            remind: s.remind,
            lock: s.lock.clone(),
            date: s.date.clone(),
            created_at: s.created_at,
            error: String::new(),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum DragMode {
    Paint,
    Erase,
}

#[derive(Clone)]
pub struct PlanDrag {
    pub anchor_col: usize,
    pub anchor_min: i64,
    pub cur_col: usize,
    pub cur_min: i64,
    pub moved: bool,
    pub start_x: f32,
    pub start_y: f32,
    pub mode: DragMode,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum BlockDragMode {
    Move,
    Start,
    End,
}

#[derive(Clone)]
pub struct BlockDrag {
    pub id: String,
    pub orig_col: usize,
    pub orig_start: i64,
    pub orig_end: i64,
    pub orig_days: Vec<u8>,
    pub mode: BlockDragMode,
    pub start_pos: Pos2,
    pub moved: bool,
    pub target_col: usize,
    pub new_start: i64,
    pub new_end: i64,
    pub new_days: Vec<u8>,
}

enum WinBtn {
    Minimize,
    Maximize,
    Close,
}

pub struct App {
    pub st: State,
    pub demo: bool,
    pub view: View,
    /// When the current view was entered; drives the rise/fade transition.
    pub view_started: Instant,
    appearance_key: String,
    pub toast_text: String,
    pub toast_until: Option<Instant>,
    toast_started: Option<Instant>,
    // Today
    pub task_input: String,
    pub debrief_day: String,
    pub debrief_mood: String,
    pub debrief_note: String,
    pub debrief_replan: bool,
    pub debrief_edit: bool,
    // Focus
    pub focus_tab: String,
    pub label_input: String,
    pub pick_tasks: Vec<String>,
    pub hold_start: Option<Instant>,
    pub recall_for: Option<String>,
    pub recall_text: String,
    // Plan
    pub brush_id: Option<String>,
    pub erase: bool,
    pub show_activity: bool,
    pub activity_name: String,
    pub activity_kind: String,
    pub activity_error: String,
    pub edit: Option<EditBlock>,
    pub drag: Option<PlanDrag>,
    pub block_drag: Option<BlockDrag>,
    pub plan_week: i64,
    pub plan_undo: Option<Vec<Schedule>>,
    pub last_removed_activity: Option<Activity>,
    // Blocking
    pub site_input: String,
    pub app_input: String,
    // Settings
    pub settings_msg: String,
    pub confirm_reset: bool,
    // Shell command palette (Ctrl K) and view switching
    pub palette_open: bool,
    pub palette_query: String,
    palette_just_opened: bool,
    // BYOK AI (Plan with AI + setup dialog)
    pub ai_state: crate::ai_ui::AiUiState,
    // Google account + two-layer cloud sync
    pub account: crate::account::AccountRuntime,
    // Onboarding
    pub onboard_open: bool,
    pub onboard_error: String,
    pub walkthrough: crate::walkthrough::Walkthrough,
    // System guard (PAC + HTTP proxy, metering, app watchdog)
    guard: Option<Arc<Guard>>,
    pub guard_status: Option<GuardStatus>,
    last_guard_key: String,
    last_guard_enabled: Option<bool>,
    last_guard_poll: Option<Instant>,
    // Desktop shell: tray, global shortcuts, close-to-tray
    shell: Option<crate::shell::Shell>,
    allow_quit: bool,
    // Always-on-top mini widget (desktop-only preference)
    pub mini: crate::mini::Mini,
    // Launch splash (shown until state is ready / timed out)
    splash: Option<crate::splash::Splash>,
    // Headless QA: close after N ms (`LOCKIN_QUIT_MS`) and/or capture (`LOCKIN_SHOT`)
    quit_at: Option<Instant>,
    shot: Option<Shot>,
}

struct Shot {
    path: String,
    after: u32,
    requested: bool,
    done: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl App {
    pub fn new(_cc: &eframe::CreationContext<'_>, demo: bool) -> Self {
        let now = now_ms();
        let (st, _existed) = if demo {
            (State::demo(now), true)
        } else {
            store::load(now)
        };
        let view = match std::env::var("LOCKIN_VIEW").unwrap_or_default().as_str() {
            "plan" => View::Plan,
            "focus" => View::Focus,
            "blocking" => View::Blocking,
            "progress" => View::Progress,
            "settings" => View::Settings,
            _ => View::Today,
        };
        let shot = std::env::var("LOCKIN_SHOT")
            .ok()
            .filter(|s| !s.is_empty())
            .map(|path| Shot {
                path,
                after: std::env::var("LOCKIN_SHOT_FRAME")
                    .ok()
                    .and_then(|s| s.parse().ok())
                    .unwrap_or(30),
                requested: false,
                done: std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)),
            });
        let onboard_open = !st.flags.onboarded && std::env::var("LOCKIN_ONBOARD").is_err();
        let onboard_step = std::env::var("LOCKIN_ONBOARD_STEP")
            .ok()
            .and_then(|s| s.parse::<usize>().ok())
            .unwrap_or(0);
        let focus_tab = if matches!(st.ui.last_mode.as_str(), "timer" | "pomo" | "stop") {
            st.ui.last_mode.clone()
        } else {
            "timer".into()
        };
        // The background PAC/proxy starts with the app. Headless screenshot
        // runs set LOCKIN_SHOT, which keeps the guard in-memory only (no
        // system proxy changes) so QA never touches the user's network.
        let guard = match Guard::start() {
            Ok(g) => Some(g),
            Err(e) => {
                eprintln!("[lockin] guard failed to start: {e}");
                None
            }
        };
        let quit_at = std::env::var("LOCKIN_QUIT_MS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .map(|ms| Instant::now() + Duration::from_millis(ms));
        let splash = crate::shell::splash_enabled(demo)
            .then(|| crate::splash::Splash::new(&_cc.egui_ctx));
        let appearance_key = format!(
            "{}|{}|{}",
            st.settings.look, st.settings.accent, st.settings.dim
        );
        theme::set_appearance(
            &_cc.egui_ctx,
            &st.settings.look,
            &st.settings.accent,
            st.settings.dim,
        );
        let mut prefs = store::load_prefs();
        if let Ok(v) = std::env::var("LOCKIN_MINI") {
            prefs.mini = !(v == "0" || v.eq_ignore_ascii_case("false"));
        }
        let mini = crate::mini::Mini::new(prefs.mini, prefs.mini_pos);
        let mini_open = mini.open;
        let mut app = Self {
            st,
            demo,
            view,
            view_started: Instant::now() - Duration::from_secs(1),
            appearance_key,
            toast_text: String::new(),
            toast_until: None,
            toast_started: None,
            task_input: String::new(),
            debrief_day: String::new(),
            debrief_mood: String::new(),
            debrief_note: String::new(),
            debrief_replan: true,
            debrief_edit: false,
            focus_tab,
            label_input: String::new(),
            pick_tasks: Vec::new(),
            recall_for: None,
            recall_text: String::new(),
            hold_start: None,
            brush_id: None,
            erase: false,
            show_activity: false,
            activity_name: String::new(),
            activity_kind: "other".into(),
            activity_error: String::new(),
            edit: None,
            drag: None,
            block_drag: None,
            plan_week: 0,
            plan_undo: None,
            last_removed_activity: None,
            site_input: String::new(),
            app_input: String::new(),
            settings_msg: String::new(),
            confirm_reset: false,
            palette_open: false,
            palette_query: String::new(),
            palette_just_opened: false,
            ai_state: crate::ai_ui::AiUiState::new(),
            account: crate::account::AccountRuntime::new(demo),
            onboard_open,
            onboard_error: String::new(),
            walkthrough: crate::walkthrough::Walkthrough::new(onboard_step),
            guard,
            guard_status: None,
            last_guard_key: String::new(),
            last_guard_enabled: None,
            last_guard_poll: None,
            shell: Some(crate::shell::Shell::start(
                &_cc.egui_ctx,
                demo || crate::shell::headless(),
                mini_open,
            )),
            allow_quit: false,
            mini,
            splash,
            quit_at,
            shot,
        };
        if demo && std::env::var("LOCKIN_ACCOUNT_DEMO").is_ok() {
            app.account.user = Some(crate::auth::User {
                uid: "demo".into(),
                email: "you@example.com".into(),
                display_name: "You".into(),
                photo_url: String::new(),
            });
            app.account.last_sync_at = now - 120_000;
            app.account.devices = vec![
                crate::sync::Device {
                    id: "desk_demo".into(),
                    kind: "desktop".into(),
                    name: "Desktop".into(),
                    app_version: env!("CARGO_PKG_VERSION").into(),
                    last_seen: now,
                },
                crate::sync::Device {
                    id: "phone_demo".into(),
                    kind: "phone".into(),
                    name: "Phone".into(),
                    app_version: env!("CARGO_PKG_VERSION").into(),
                    last_seen: now - 600_000,
                },
            ];
        }
        if demo {
            // QA hook: render the mini widget in a live / paused / stopwatch state.
            match std::env::var("LOCKIN_MINI_SESSION").unwrap_or_default().as_str() {
                "focus" => {
                    app.st
                        .start_session("timer", 25, 5, 1, "Deep work", vec![], now - 7 * 60_000);
                }
                "pomo" => {
                    app.st.start_session("pomo", 25, 5, 4, "", vec![], now - 2 * 60_000);
                }
                "stop" => {
                    app.st
                        .start_session("stop", 0, 5, 1, "", vec![], now - 13 * 60_000);
                }
                "paused" => {
                    app.st
                        .start_session("timer", 45, 5, 1, "Design review", vec![], now - 11 * 60_000);
                    if let Some(s) = app.st.session.as_mut() {
                        s.paused_at = now;
                    }
                }
                "break" => {
                    app.st.start_session("pomo", 25, 5, 4, "", vec![], now - 30 * 60_000);
                    if let Some(s) = app.st.session.as_mut() {
                        s.phase = "break".into();
                        s.break_ends_at = now + 4 * 60_000 + 20_000;
                    }
                }
                _ => {}
            }
            if std::env::var("LOCKIN_MINI_STREAK").is_ok() {
                app.st.settings.goal_min = 60;
            }
        }
        match std::env::var("LOCKIN_DIALOG").unwrap_or_default().as_str() {
            "activity" => app.show_activity = true,
            "edit" => {
                let wd = today_date().weekday().num_days_from_sunday() as u8;
                app.edit = Some(EditBlock::new_default(wd, 9 * 60, 10 * 60));
            }
            "reset" => {
                app.view = View::Settings;
                app.confirm_reset = true;
            }
            "onboard" => app.onboard_open = true,
            "ai-setup" => {
                app.view = View::Settings;
                app.ai_state.open_setup();
            }
            "ai-plan" => {
                app.view = View::Plan;
                let ws = app.st.settings.week_start;
                app.ai_state.open_plan(0, ws);
            }
            _ => {}
        }
        app
    }

    pub fn save(&mut self) {
        if self.demo {
            return;
        }
        self.account.edit_seq += 1;
        self.account.last_edit = Some(Instant::now());
        if let Err(e) = store::save(&self.st) {
            self.toast_started = Some(Instant::now());
            self.toast_text = format!("Could not save: {e}");
            self.toast_until = Some(Instant::now() + Duration::from_millis(2600));
        }
    }

    pub fn toast(&mut self, text: impl Into<String>) {
        self.toast_text = text.into();
        self.toast_until = Some(Instant::now() + Duration::from_millis(2500));
        self.toast_started = Some(Instant::now());
    }

    /// True while a headless QA capture is running.
    pub fn is_capturing(&self) -> bool {
        self.shot.is_some()
    }

    /// Persist desktop-only preferences (mini widget state and position).
    pub fn persist_prefs(&self) {
        if self.demo {
            return;
        }
        let _ = store::save_prefs(&store::DesktopPrefs {
            mini: self.mini.open,
            mini_pos: self.mini.pos,
        });
    }

    /// Show or hide the always-on-top mini widget, keeping the tray in sync.
    pub fn set_mini(&mut self, on: bool) {
        if self.mini.open == on {
            return;
        }
        self.mini.open = on;
        self.mini.reset_placement();
        self.persist_prefs();
        if let Some(sh) = &self.shell {
            sh.set_mini_checked(on);
        }
        self.toast(if on {
            "Mini widget shown"
        } else {
            "Mini widget hidden"
        });
    }

    pub fn toggle_mini(&mut self) {
        self.set_mini(!self.mini.open);
    }

    /// Switch screens with a short rise/fade transition.
    pub fn go(&mut self, view: View) {
        if self.view != view {
            self.view = view;
            self.view_started = Instant::now();
        }
    }

    /// A quieter toast that only updates the message; the view adds its own.
    pub fn toast_quiet(&mut self, text: impl Into<String>) {
        self.toast_text = text.into();
        self.toast_until = Some(Instant::now() + Duration::from_millis(2500));
        if self.toast_started.is_none() {
            self.toast_started = Some(Instant::now());
        }
    }

    /// Push the current guard settings and policy to the background proxy,
    /// then refresh the status snapshot shown on the Blocking page.
    fn sync_guard(&mut self, now: i64) {
        let Some(g) = &self.guard else { return };
        let enabled = self.st.settings.guard_on;
        if self.last_guard_enabled != Some(enabled) {
            g.set_enabled(enabled);
            self.last_guard_enabled = Some(enabled);
            self.last_guard_key.clear();
        }
        let policy = build_native_policy(&self.st, now);
        let key = serde_json::to_string(&policy).unwrap_or_default();
        if key != self.last_guard_key {
            g.set_policy(policy);
            self.last_guard_key = key;
        }
        let due = self
            .last_guard_poll
            .map(|t| t.elapsed() >= Duration::from_millis(250))
            .unwrap_or(true);
        if due {
            self.guard_status = Some(g.status());
            self.last_guard_poll = Some(Instant::now());
        }
    }

    /// Hand the splash viewport over to the main shell: normal window size,
    /// resizable, taskbar level (not always-on-top), centered, focused.
    fn enter_main(&mut self, ctx: &egui::Context) {
        let size = egui::vec2(1280.0, 820.0);
        ctx.send_viewport_cmd(egui::ViewportCommand::Resizable(true));
        ctx.send_viewport_cmd(egui::ViewportCommand::MinInnerSize(egui::vec2(
            1040.0, 680.0,
        )));
        ctx.send_viewport_cmd(egui::ViewportCommand::InnerSize(size));
        ctx.send_viewport_cmd(egui::ViewportCommand::WindowLevel(egui::WindowLevel::Normal));
        let pos = ctx.input(|i| {
            let m = i.viewport().monitor_size?;
            (m.x > 1.0 && m.y > 1.0).then(|| {
                egui::pos2(
                    ((m.x - size.x) * 0.5).max(0.0),
                    ((m.y - size.y) * 0.5).max(0.0),
                )
            })
        });
        if let Some(p) = pos {
            ctx.send_viewport_cmd(egui::ViewportCommand::OuterPosition(p));
        }
        ctx.send_viewport_cmd(egui::ViewportCommand::Focus);
        ctx.request_repaint();
    }

    fn check_toast(&mut self, ctx: &egui::Context) {
        if let Some(until) = self.toast_until {
            let now = Instant::now();
            if now >= until {
                self.toast_until = None;
                self.toast_started = None;
                self.toast_text.clear();
            } else {
                let anim_left = self
                    .toast_started
                    .map(|s| Duration::from_millis(240).saturating_sub(s.elapsed()))
                    .unwrap_or(Duration::ZERO);
                ctx.request_repaint_after(until.saturating_duration_since(now).min(anim_left.max(Duration::from_millis(16))));
            }
        }
    }

    fn toast_overlay(&self, ctx: &egui::Context) {
        let Some(until) = self.toast_until else { return };
        if Instant::now() >= until {
            return;
        }
        let t = self
            .toast_started
            .map(|s| widgets::ease_out(s.elapsed().as_secs_f32() / 0.2))
            .unwrap_or(1.0);
        egui::Area::new(egui::Id::unique("lockin-toast"))
            .anchor(Align2::CENTER_BOTTOM, [0.0, -30.0 + (1.0 - t) * 14.0])
            .order(egui::Order::Foreground)
            .interactable(false)
            .show(ctx, |ui| {
                ui.multiply_opacity(0.25 + 0.75 * t);
                Frame::new()
                    .fill(c_panel2())
                    .stroke(Stroke::new(1.0, c_border_hi()))
                    .corner_radius(CornerRadius::same(12))
                    .inner_margin(Margin::symmetric(15, 10))
                    .shadow(egui::Shadow {
                        offset: [0, 10],
                        blur: 26,
                        spread: 0,
                        color: Color32::from_black_alpha(110),
                    })
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            let (r, _) = ui.allocate_exact_size(Vec2::splat(10.0), Sense::hover());
                            ui.painter().circle_filled(r.center(), 3.0, c_accent());
                            ui.label(theme::label(&self.toast_text, 13.0, c_text()));
                        });
                    });
            });
    }

    fn guard_pill(&self) -> (&'static str, Color32) {
        let now = now_ms();
        if !self.st.settings.guard_on {
            ("Guard off", c_dim())
        } else if crate::views::guard_active(&self.st, now) {
            ("Guard active", c_accent())
        } else {
            ("Guard on", TEAL)
        }
    }

    /// Ctrl K command palette, Escape close, and plain 1–6 view shortcuts.
    fn handle_keys(&mut self, ctx: &egui::Context) {
        // Read focus first: `ctx.memory` takes a lock that must not be nested
        // inside the `ctx.input` closure.
        let typing = ctx.memory(|m| m.focused().is_some());
        let (toggle, esc, digit, enter) = ctx.input(|i| {
            let mut digit = None;
            if !typing && !i.modifiers.ctrl && !i.modifiers.alt && !i.modifiers.command {
                for (idx, key) in [
                    egui::Key::Num1,
                    egui::Key::Num2,
                    egui::Key::Num3,
                    egui::Key::Num4,
                    egui::Key::Num5,
                    egui::Key::Num6,
                ]
                .iter()
                .enumerate()
                {
                    if i.key_pressed(*key) {
                        digit = Some(idx);
                    }
                }
            }
            (
                i.modifiers.ctrl && i.key_pressed(egui::Key::K),
                i.key_pressed(egui::Key::Escape),
                digit,
                i.key_pressed(egui::Key::Enter),
            )
        });
        if toggle {
            self.palette_open = !self.palette_open;
            self.palette_query.clear();
        }
        if esc && self.palette_open {
            self.palette_open = false;
            self.palette_query.clear();
        }
        if let Some(idx) = digit {
            if !self.palette_open {
                if let Some((view, _)) = NAV.get(idx) {
                    self.go(*view);
                }
            }
        }
        if enter && self.palette_open {
            let q = self.palette_query.trim().to_lowercase();
            if let Some((view, _)) = NAV.iter().find(|(_, name)| {
                q.is_empty() || name.to_lowercase().contains(&q)
            }) {
                self.palette_query.clear();
                self.palette_open = false;
                self.go(*view);
            }
        }
    }

    fn palette_overlay(&mut self, ctx: &egui::Context) {
        if !self.palette_open {
            return;
        }
        let mut go_to: Option<View> = None;
        let mut close = false;
        let area = egui::Area::new(egui::Id::unique("lockin-palette"))
            .anchor(Align2::CENTER_TOP, [0.0, 64.0])
            .order(egui::Order::Foreground)
            .show(ctx, |ui| {
                Frame::new()
                    .fill(c_panel2())
                    .stroke(Stroke::new(1.0, c_border_hi()))
                    .corner_radius(CornerRadius::same(R_LG))
                    .inner_margin(Margin::same(14))
                    .shadow(egui::Shadow {
                        offset: [0, 24],
                        blur: 50,
                        spread: 0,
                        color: Color32::from_black_alpha(170),
                    })
                    .show(ui, |ui| {
                        ui.set_width(430.0);
                        ui.horizontal(|ui| {
                            let (ir, _) = ui.allocate_exact_size(Vec2::splat(18.0), Sense::hover());
                            widgets::paint_icon(
                                ui.painter(),
                                "search",
                                ir.center(),
                                15.0,
                                c_muted(),
                            );
                            let resp = ui.add(
                                egui::TextEdit::singleline(&mut self.palette_query)
                                    .hint_text(RichText::new("Jump to a view…").color(c_dim()))
                                    .frame(Frame::NONE)
                                    .desired_width(f32::INFINITY)
                                    .text_color(c_text())
                                    .font(widgets::font_id(14.0, false)),
                            );
                            if !resp.has_focus() {
                                resp.request_focus();
                            }
                            widgets::mini_keycap(ui, "Esc");
                        });
                        ui.add_space(8.0);
                        let q = self.palette_query.trim().to_lowercase();
                        let mut any = false;
                        for (i, (view, name)) in NAV.iter().enumerate() {
                            if !q.is_empty() && !name.to_lowercase().contains(&q) {
                                continue;
                            }
                            any = true;
                            let (rect, resp) = ui.allocate_exact_size(
                                Vec2::new(ui.available_width(), 40.0),
                                Sense::click(),
                            );
                            let hov = resp.hovered();
                            let p = ui.painter();
                            let r = CornerRadius::same(10);
                            p.rect_filled(
                                rect,
                                r,
                                alpha(Color32::WHITE, if hov { 12 } else { 0 }),
                            );
                            if hov {
                                p.rect_stroke(
                                    rect,
                                    r,
                                    Stroke::new(1.0, c_border_hi()),
                                    egui::StrokeKind::Inside,
                                );
                            }
                            widgets::paint_icon(
                                p,
                                name,
                                Pos2::new(rect.left() + 22.0, rect.center().y),
                                16.0,
                                if hov { c_accent() } else { c_muted() },
                            );
                            p.text(
                                Pos2::new(rect.left() + 42.0, rect.center().y),
                                Align2::LEFT_CENTER,
                                *name,
                                widgets::font_id(13.5, hov),
                                if hov { c_text() } else { c_muted() },
                            );
                            let _ = i;
                            if resp.hovered() {
                                ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                            }
                            if resp.clicked() {
                                go_to = Some(*view);
                            }
                        }
                        if !any {
                            ui.add_space(6.0);
                            ui.label(theme::label("No view matches that.", 12.0, c_muted()));
                            ui.add_space(6.0);
                        }
                    });
            });
        let skip_click = std::mem::take(&mut self.palette_just_opened);
        if ctx.input(|i| i.key_pressed(egui::Key::Escape))
            || (!skip_click
                && ctx.input(|i| i.pointer.any_click())
                && !area
                    .response
                    .rect
                    .contains(ctx.pointer_interact_pos().unwrap_or(Pos2::ZERO)))
        {
            close = true;
        }
        if let Some(v) = go_to {
            self.palette_open = false;
            self.palette_query.clear();
            self.go(v);
        } else if close {
            self.palette_open = false;
            self.palette_query.clear();
        }
    }

    fn window_button(&self, ui: &mut Ui, kind: WinBtn) -> bool {
        let anim_id = ui.next_auto_id();
        let (rect, resp) = ui.allocate_exact_size(Vec2::new(38.0, 30.0), Sense::click());
        let close = matches!(kind, WinBtn::Close);
        let hov = ui
            .ctx()
            .animate_value_with_time(anim_id, if resp.hovered() { 1.0 } else { 0.0 }, 0.14);
        let press = ui
            .ctx()
            .animate_value_with_time(anim_id.with("p"), if resp.is_pointer_button_down_on() { 1.0 } else { 0.0 }, 0.08);
        let r = Rect::from_center_size(rect.center(), rect.size() * (1.0 - 0.05 * press));
        let hovered = resp.hovered();
        let fill = if close {
            alpha(Color32::from_rgb(210, 66, 66), (hov * 255.0) as u8)
        } else {
            alpha(Color32::from_rgb(34, 39, 51), (hov * 255.0) as u8)
        };
        if hov > 0.01 {
            ui.painter().rect_filled(r, CornerRadius::same(8), fill);
        }
        let color = if close && hovered {
            Color32::WHITE
        } else if hovered {
            c_text()
        } else {
            c_muted()
        };
        let p = ui.painter();
        let c = r.center();
        let stroke = Stroke::new(1.5, color);
        match kind {
            WinBtn::Minimize => {
                p.line_segment([Pos2::new(c.x - 5.0, c.y), Pos2::new(c.x + 5.0, c.y)], stroke);
            }
            WinBtn::Maximize => {
                let rr = Rect::from_center_size(c, Vec2::new(10.0, 10.0));
                p.rect_stroke(rr, CornerRadius::same(2), stroke, egui::StrokeKind::Inside);
            }
            WinBtn::Close => {
                p.line_segment(
                    [Pos2::new(c.x - 5.0, c.y - 5.0), Pos2::new(c.x + 5.0, c.y + 5.0)],
                    stroke,
                );
                p.line_segment(
                    [Pos2::new(c.x + 5.0, c.y - 5.0), Pos2::new(c.x - 5.0, c.y + 5.0)],
                    stroke,
                );
            }
        }
        if hovered {
            ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
        }
        resp.clicked()
    }

    fn titlebar(&mut self, ui: &mut Ui) {
        let h = ui.available_height();
        let full = ui.max_rect();
        let (status_text, status_col) = self.guard_pill();
        let mut open_palette = false;
        let mut go_blocking = false;
        ui.horizontal_centered(|ui| {
            ui.spacing_mut().item_spacing.x = 8.0;
            // Brand mark: ring + core, no bloom.
            let (brand_rect, _) = ui.allocate_exact_size(Vec2::new(26.0, h), Sense::hover());
            {
                let p = ui.painter();
                let c = brand_rect.center();
                widgets::ring_glow(p, c, 7.6, 2.4, 0.72, c_accent(), 0.0);
                p.circle_filled(c, 2.2, c_accent());
            }
            ui.label(theme::strong("Lockin", 15.5, c_text()));
            ui.add_space(2.0);
            // Guard status pill (click jumps to Blocking)
            let status_galley = ui.painter().layout_no_wrap(
                status_text.to_owned(),
                widgets::font_id(11.5, true),
                status_col,
            );
            let status_w = (status_galley.size().x + 34.0).max(80.0);
            let (srect, sresp) = ui.allocate_exact_size(Vec2::new(status_w, 26.0), Sense::click());
            {
                let hov = sresp.hovered();
                let p = ui.painter();
                p.rect_filled(
                    srect,
                    CornerRadius::same(99),
                    alpha(Color32::WHITE, if hov { 9 } else { 4 }),
                );
                p.rect_stroke(
                    srect,
                    CornerRadius::same(99),
                    Stroke::new(1.0, if hov { c_border_hi() } else { c_border() }),
                    egui::StrokeKind::Inside,
                );
                p.circle_filled(
                    Pos2::new(srect.left() + 14.0, srect.center().y),
                    3.2,
                    status_col,
                );
                p.galley(
                    Pos2::new(
                        srect.left() + 24.0,
                        srect.center().y - status_galley.size().y * 0.5,
                    ),
                    status_galley,
                    status_col,
                );
                if sresp.hovered() {
                    ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                }
                if sresp.clicked() {
                    go_blocking = true;
                }
            }

            let buttons_w = 38.0 * 3.0 + 16.0;
            let cmd_w = 190.0 + 8.0;
            let drag_w = (ui.available_width() - cmd_w - buttons_w).max(0.0);
            let (_rect, drag) = ui.allocate_exact_size(Vec2::new(drag_w, h), Sense::click_and_drag());
            if drag.drag_started() {
                ui.send_viewport_cmd(egui::ViewportCommand::StartDrag);
            }
            if drag.double_clicked() {
                let max = ui.ctx().input(|i| i.viewport().maximized.unwrap_or(false));
                ui.send_viewport_cmd(egui::ViewportCommand::Maximized(!max));
            }

            // Command palette trigger
            let (crect, cresp) = ui.allocate_exact_size(Vec2::new(190.0, 28.0), Sense::click());
            {
                let hov = cresp.hovered();
                let p = ui.painter();
                p.rect_filled(
                    crect,
                    CornerRadius::same(9),
                    alpha(Color32::WHITE, if hov { 9 } else { 5 }),
                );
                p.rect_stroke(
                    crect,
                    CornerRadius::same(9),
                    Stroke::new(1.0, if hov { c_border_hi() } else { c_border() }),
                    egui::StrokeKind::Inside,
                );
                widgets::paint_icon(
                    p,
                    "search",
                    Pos2::new(crect.left() + 17.0, crect.center().y),
                    13.0,
                    if hov { c_text() } else { c_muted() },
                );
                p.text(
                    Pos2::new(crect.left() + 29.0, crect.center().y),
                    Align2::LEFT_CENTER,
                    "Jump to anything",
                    widgets::font_id(12.0, false),
                    if hov { c_text() } else { c_muted() },
                );
                let kg = p.layout_no_wrap(
                    "Ctrl K".to_owned(),
                    egui::FontId::new(9.5, egui::FontFamily::Monospace),
                    c_muted(),
                );
                let kw = kg.size().x + 12.0;
                let kr = Rect::from_center_size(
                    Pos2::new(crect.right() - 10.0 - kw * 0.5, crect.center().y),
                    Vec2::new(kw, 20.0),
                );
                p.rect_filled(kr, CornerRadius::same(5), alpha(Color32::WHITE, 6));
                p.rect_stroke(
                    kr,
                    CornerRadius::same(5),
                    Stroke::new(1.0, c_border_hi()),
                    egui::StrokeKind::Inside,
                );
                p.galley(
                    Pos2::new(
                        kr.center().x - kg.size().x * 0.5,
                        kr.center().y - kg.size().y * 0.5,
                    ),
                    kg,
                    c_muted(),
                );
                if cresp.hovered() {
                    ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                }
                if cresp.clicked() {
                    open_palette = true;
                }
            }
            ui.add_space(2.0);
            if self.window_button(ui, WinBtn::Minimize) {
                ui.send_viewport_cmd(egui::ViewportCommand::Minimized(true));
            }
            let max = ui.ctx().input(|i| i.viewport().maximized.unwrap_or(false));
            if self.window_button(ui, WinBtn::Maximize) {
                ui.send_viewport_cmd(egui::ViewportCommand::Maximized(!max));
            }
            if self.window_button(ui, WinBtn::Close) {
                self.save();
                ui.send_viewport_cmd(egui::ViewportCommand::Close);
            }
        });
        // Faint gradient hairline along the bottom of the title bar.
        let line = Rect::from_min_max(
            Pos2::new(full.left(), full.bottom() - 1.0),
            Pos2::new(full.right(), full.bottom()),
        );
        ui.painter().add(widgets::hairline_gradient(
            line,
            alpha(c_border_hi(), 120),
        ));
        if open_palette {
            self.palette_open = true;
            self.palette_just_opened = true;
            self.palette_query.clear();
        }
        if go_blocking {
            self.go(View::Blocking);
        }
    }

    fn rail(&mut self, ui: &mut Ui) {
        let rail_rect = ui.max_rect();
        // One restrained corner wash; the rail stays mostly flat ink.
        let p = ui.painter().clone();
        widgets::radial_glow(
            &p,
            Pos2::new(rail_rect.left() - 30.0, rail_rect.top() - 60.0),
            180.0,
            160.0,
            c_accent(),
            0.032,
        );
        // Right edge hairline.
        let edge = Rect::from_min_max(
            Pos2::new(rail_rect.right() - 1.0, rail_rect.top()),
            Pos2::new(rail_rect.right(), rail_rect.bottom()),
        );
        p.rect_filled(edge, CornerRadius::ZERO, c_border());

        ui.spacing_mut().item_spacing.y = 5.0;
        ui.add_space(2.0);
        ui.horizontal(|ui| {
            let (dot_rect, _) = ui.allocate_exact_size(Vec2::new(7.0, 14.0), Sense::hover());
            ui.painter().rect_filled(
                Rect::from_center_size(dot_rect.center(), Vec2::new(3.0, 10.0)),
                CornerRadius::same(2),
                c_accent(),
            );
            ui.label(theme::kicker("Workspace"));
        });
        ui.add_space(4.0);
        for (view, label) in NAV.iter() {
            if widgets::nav_item(ui, label, self.view == *view).clicked() {
                self.go(*view);
            }
        }

        // Bottom stack: guard status, live session, profile, version.
        let has_session = self.st.session.is_some();
        let bottom_h = (if has_session { 320.0_f32 } else { 238.0_f32 })
            .min(ui.available_height().max(0.0));
        if bottom_h > 100.0 {
            let rect = Rect::from_min_size(
                Pos2::new(ui.max_rect().left(), ui.max_rect().bottom() - bottom_h),
                Vec2::new(ui.available_width(), bottom_h),
            );
            let mut bottom_ui = ui.new_child(
                egui::UiBuilder::new()
                    .max_rect(rect)
                    .layout(Layout::bottom_up(Align::Min)),
            );
            bottom_ui.spacing_mut().item_spacing.y = 8.0;
            bottom_ui.horizontal(|ui| {
                ui.label(theme::label(
                    &format!("v{} · runs in your tray", env!("CARGO_PKG_VERSION")),
                    10.2,
                    c_dim(),
                ));
            });

            // Profile card
            let name = if self.st.profile.name.trim().is_empty() {
                "Your name".to_string()
            } else {
                self.st.profile.name.clone()
            };
            let sub = if self.st.profile.exam.trim().is_empty() {
                "Lockin".to_string()
            } else {
                self.st.profile.exam.clone()
            };
            widgets::panel(&mut bottom_ui, R_MD, Margin::same(10), c_panel(), |ui| {
                ui.horizontal(|ui| {
                    let (rect, _) = ui.allocate_exact_size(Vec2::new(32.0, 32.0), Sense::hover());
                    let c = rect.center();
                    let p = ui.painter();
                    p.circle_filled(c, 15.0, alpha(c_accent(), 22));
                    p.circle_stroke(c, 15.0, Stroke::new(1.0, alpha(c_accent(), 85)));
                    let initial = name.chars().next().unwrap_or('L').to_uppercase().to_string();
                    p.text(
                        c,
                        Align2::CENTER_CENTER,
                        initial,
                        egui::FontId::new(13.5, bold_family()),
                        c_accent(),
                    );
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        ui.label(theme::strong(&name, 12.5, c_text()));
                        ui.label(theme::label(&sub, 10.5, c_muted()));
                    });
                });
            });

            // Guard status card
            let now = now_ms();
            let guard_on = self.st.settings.guard_on;
            let active = crate::views::guard_active(&self.st, now);
            let (g_title, g_col) = if !guard_on {
                ("Guard off", c_dim())
            } else if active {
                ("Guard active", c_accent())
            } else {
                ("Guard on", TEAL)
            };
            let mut go_guard = false;
            {
                let (resp, _) = widgets::panel(&mut bottom_ui, R_MD, Margin::same(10), c_panel(), |ui| {
                    ui.horizontal(|ui| {
                        widgets::tile(
                            ui,
                            if guard_on { "shield-check" } else { "shield" },
                            g_col,
                            28.0,
                        );
                        ui.vertical(|ui| {
                            ui.spacing_mut().item_spacing.y = 0.0;
                            ui.label(theme::strong(g_title, 12.0, if guard_on { c_text() } else { c_muted() }));
                            ui.label(theme::label(
                                &format!(
                                    "{} sites · {} apps watched",
                                    self.st.sites.len(),
                                    self.st.apps.len()
                                ),
                                10.0,
                                c_muted(),
                            ));
                        });
                    });
                });
                let clicked = resp.interact(Sense::click());
                if clicked.hovered() {
                    ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                }
                if clicked.clicked() {
                    audio::tick(crate::audio::Tick::Tap);
                    go_guard = true;
                }
            }
            if go_guard {
                self.go(View::Blocking);
            }

            // Live session card
            if let Some(sess) = self.st.session.clone() {
                let now = now_ms();
                let remaining = remaining_seconds(&sess, now);
                let live = live_seconds(&sess, now);
                let ongoing = sess.phase == "focus";
                let is_paused = sess.paused_at > 0;
                let accent = if ongoing { c_accent() } else { VIOLET };
                let time = if ongoing {
                    if sess.mode == "stop" {
                        fmt_clock_secs(live)
                    } else {
                        fmt_clock_secs(remaining)
                    }
                } else {
                    fmt_clock_secs(remaining)
                };
                let total = if ongoing {
                    (sess.min * 60).max(1) as f32
                } else {
                    (sess.break_min * 60).max(1) as f32
                };
                let elapsed = if ongoing {
                    if sess.mode == "stop" {
                        live as f32
                    } else {
                        (total as i64 - remaining).max(0) as f32
                    }
                } else {
                    (total as i64 - remaining).max(0) as f32
                };
                let frac = if ongoing && sess.mode == "stop" {
                    ((live % 3600) as f32) / 3600.0
                } else {
                    (elapsed / total).clamp(0.0, 1.0)
                };
                let resp = widgets::panel(
                    &mut bottom_ui,
                    R_MD,
                    Margin::same(11),
                    c_panel(),
                    |ui| {
                        ui.horizontal(|ui| {
                            if is_paused {
                                let (r, _) = ui.allocate_exact_size(Vec2::splat(14.0), Sense::hover());
                                ui.painter().circle_filled(r.center(), 3.2, alpha(accent, 140));
                            } else {
                                widgets::live_dot(ui, accent, true);
                            }
                            ui.label(theme::strong(
                                if is_paused {
                                    "PAUSED"
                                } else if ongoing {
                                    "FOCUSING"
                                } else {
                                    "ON BREAK"
                                },
                                10.0,
                                accent,
                            ));
                            widgets::right(ui, |ui| {
                                ui.label(theme::num(&time, 13.0, c_text()));
                            });
                        });
                        ui.add_space(1.0);
                        if !sess.label.is_empty() {
                            ui.label(theme::label(&sess.label, 11.0, c_muted()));
                        } else {
                            let round = if sess.mode == "pomo" {
                                format!(" · {}/{}", sess.round, sess.rounds)
                            } else {
                                String::new()
                            };
                            ui.label(theme::label(
                                &format!("{}{round}", mode_label(&sess.mode)),
                                11.0,
                                c_muted(),
                            ));
                        }
                        ui.add_space(3.0);
                        widgets::thin_bar(ui, frac, accent, 4.0);
                    },
                )
                .0;
                let clicked = resp.interact(Sense::click());
                if clicked.hovered() {
                    ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                }
                if clicked.clicked() {
                    audio::tick(crate::audio::Tick::Tap);
                    self.go(View::Focus);
                }
            }
        }
    }

    fn onboarding(&mut self, ctx: &egui::Context) {
        if let Some(skip) = crate::walkthrough::show(
            ctx,
            &mut self.walkthrough,
            &mut self.st,
            &mut self.onboard_error,
        ) {
            self.finish_onboarding(skip);
        }
    }

    /// Reopen the first-run walkthrough from Settings without touching data.
    pub fn open_walkthrough(&mut self) {
        self.walkthrough.reset(0);
        self.onboard_error.clear();
        self.onboard_open = true;
    }

    fn finish_onboarding(&mut self, skip: bool) {
        let date = self.st.profile.exam_date.trim().to_string();
        if !date.is_empty() && parse_date(&date).is_none() {
            self.onboard_error = "Use YYYY-MM-DD for the exam date, or leave it blank.".into();
            return;
        }
        self.st.profile.exam_date = date;
        self.st.profile.name = self.st.profile.name.trim().to_string();
        self.st.profile.exam = self.st.profile.exam.trim().to_string();
        self.st.flags.onboarded = true;
        self.onboard_open = false;
        self.onboard_error.clear();
        if !skip && self.st.schedules.is_empty() {
            let now = now_ms();
            let starters = [
                ("Deep work", "06:30", "08:30", vec![1, 2, 3, 4, 5], true, 5, "study"),
                ("Revision", "21:00", "22:00", vec![0, 1, 2, 3, 4, 5, 6], false, 0, "study"),
                ("Sleep", "23:00", "06:00", vec![0, 1, 2, 3, 4, 5, 6], false, 0, "sleep"),
            ];
            for (name, start, end, days, alarm, remind, kind) in starters {
                self.st.add_schedule(
                    Schedule {
                        name: name.into(),
                        start: start.into(),
                        end: end.into(),
                        days,
                        enabled: true,
                        alarm,
                        end_alert: alarm,
                        remind,
                        kind: kind.into(),
                        created_at: now,
                        ..Default::default()
                    },
                    now,
                );
            }
        }
        self.save();
        if !skip {
            audio::session(Cue::Start);
        }
        self.toast(if skip { "You can set your goal in Settings." } else { "Welcome to Lockin." });
    }

    fn dispatch(&mut self, ui: &mut Ui) {
        match self.view {
            View::Today => self.view_today(ui),
            View::Focus => self.view_focus(ui),
            View::Plan => self.view_plan(ui),
            View::Blocking => self.view_blocking(ui),
            View::Progress => self.view_progress(ui),
            View::Settings => self.view_settings(ui),
        }
    }

    fn notify(&self, title: &str, body: &str) {
        if !self.st.settings.notify || self.demo || self.shot.is_some() {
            return;
        }
        crate::shell::notify(title, body);
    }

    fn tick_shell(&mut self, ctx: &egui::Context) {
        let events: Vec<crate::shell::ShellEvent> = match &self.shell {
            Some(sh) => sh.rx.try_iter().collect(),
            None => return,
        };
        for ev in events {
            match ev {
                crate::shell::ShellEvent::Show => crate::shell::show_window(ctx),
                crate::shell::ShellEvent::Focus => {
                    crate::shell::show_window(ctx);
                    self.quick_focus(now_ms());
                    self.go(View::Focus);
                }
                crate::shell::ShellEvent::ToggleMini => self.toggle_mini(),
                crate::shell::ShellEvent::Quit => {
                    self.allow_quit = true;
                    ctx.send_viewport_cmd(egui::ViewportCommand::Close);
                }
            }
        }
    }

    fn quick_focus(&mut self, now: i64) {
        if self.st.session.is_some() {
            return;
        }
        let mode = if matches!(self.st.ui.last_mode.as_str(), "timer" | "pomo" | "stop") {
            self.st.ui.last_mode.clone()
        } else {
            "timer".to_string()
        };
        let min = if mode == "pomo" {
            self.st.ui.last_pomo_min.max(1)
        } else {
            self.st.ui.last_min.max(1)
        };
        let break_min = self.st.ui.last_break_min.max(1);
        let rounds = self.st.ui.last_rounds.max(1);
        let tasks: Vec<String> = self
            .st
            .tasks
            .iter()
            .filter(|t| !t.done)
            .take(3)
            .map(|t| t.id.clone())
            .collect();
        if self.st.start_session(&mode, min, break_min, rounds, "", tasks, now) {
            self.st.ui.last_mode = mode;
            self.save();
            self.toast("Focus started");
        }
    }

    fn schedule_notify_tick(&mut self, now: i64) {
        if !self.st.settings.notify || self.demo || self.shot.is_some() {
            return;
        }
        if self.st.schedules.iter().all(|s| !s.enabled) {
            return;
        }
        let now_local = chrono::Local::now().naive_local();
        let from = now_local - chrono::Duration::milliseconds(3000);
        let to = now_local + chrono::Duration::minutes(20);
        let occs = occurrences_between(&self.st.schedules, from, to);
        if occs.is_empty() {
            return;
        }
        let mut changed = false;
        let mut pending: Vec<(String, String, bool)> = Vec::new();
        for occ in occs {
            let start_ms = occ.start.and_local_timezone(chrono::Local).single().map(|d| d.timestamp_millis()).unwrap_or(0);
            let base = format!("{}|{}", occ.schedule_id, start_ms);
            if occ.alarm && now >= start_ms && now - start_ms < 2600 {
                let key = format!("{base}|a");
                if !self.st.fired.contains_key(&key) {
                    self.st.fired.insert(key, serde_json::json!(now));
                    changed = true;
                    pending.push((
                        occ.name.clone(),
                        "Your plan block starts now - listed sites are closed.".into(),
                        true,
                    ));
                }
            }
            let mins = occ.remind;
            if mins > 0 {
                let remind_ms = start_ms - mins * 60_000;
                if now >= remind_ms && now - remind_ms < 2600 {
                    let key = format!("{base}|r");
                    if !self.st.fired.contains_key(&key) {
                        self.st.fired.insert(key, serde_json::json!(now));
                        changed = true;
                        pending.push((
                            format!("{} in {} min", occ.name, mins),
                            "Wrap up what you are doing and get to the starting line.".into(),
                            false,
                        ));
                    }
                }
            }
        }
        let voice = Chime::from_name(&self.st.settings.alarm_tone);
        for (title, body, is_start) in pending {
            audio::chime(voice, if is_start { 1.0 } else { 0.55 });
            crate::shell::notify(&title, &body);
        }
        if changed {
            if self.st.fired.len() > 80 {
                let cutoff = now - 3 * 86_400_000;
                self.st.fired.retain(|k, _| {
                    let ts = k.split('|').nth(1).and_then(|v| v.parse::<i64>().ok());
                    ts.map(|t| t >= cutoff).unwrap_or(true)
                });
            }
            self.save();
        }
    }

}

impl eframe::App for App {
    fn ui(&mut self, ui: &mut Ui, _frame: &mut eframe::Frame) {
        self.tick_shell(ui.ctx());
        let key = format!(
            "{}|{}|{}",
            self.st.settings.look, self.st.settings.accent, self.st.settings.dim
        );
        if key != self.appearance_key {
            self.appearance_key = key;
            theme::set_appearance(
                ui.ctx(),
                &self.st.settings.look,
                &self.st.settings.accent,
                self.st.settings.dim,
            );
        }
        if ui.ctx().input(|i| i.viewport().close_requested()) && !self.allow_quit {
            ui.ctx().send_viewport_cmd(egui::ViewportCommand::CancelClose);
            ui.ctx().send_viewport_cmd(egui::ViewportCommand::Visible(false));
        }
        if let Some(at) = self.quit_at {
            let now = Instant::now();
            if now >= at {
                self.allow_quit = true;
                ui.ctx().send_viewport_cmd(egui::ViewportCommand::Close);
            } else {
                ui.ctx().request_repaint_after(at.saturating_duration_since(now));
            }
        }
        if let Some(shot) = &mut self.shot {
            shot.after = shot.after.saturating_sub(1);
            if shot.after == 0 && !shot.requested {
                shot.requested = true;
                let out = shot.path.clone();
                let done = shot.done.clone();
                let ctx = ui.ctx().clone();
                ui.ctx().request_screenshot(move |img| {
                    let [w, h] = img.resolution();
                    let raw = img.as_raw();
                    if let Err(e) = image::save_buffer(
                        &out,
                        raw,
                        w as u32,
                        h as u32,
                        image::ColorType::Rgba8,
                    ) {
                        eprintln!("[lockin] screenshot failed: {e}");
                    }
                    done.store(true, std::sync::atomic::Ordering::Relaxed);
                    ctx.request_repaint();
                });
            } else if shot.requested
                && shot.done.load(std::sync::atomic::Ordering::Relaxed)
            {
                self.allow_quit = true;
                ui.ctx().send_viewport_cmd(egui::ViewportCommand::Close);
            }
        }
        if self.splash.is_some() {
            let finished = self.splash.as_mut().map(|s| s.show(ui)).unwrap_or(true);
            if finished {
                self.splash = None;
                self.enter_main(ui.ctx());
            }
            if let Some(shot) = &self.shot {
                if !shot.done.load(std::sync::atomic::Ordering::Relaxed) {
                    ui.ctx().request_repaint();
                }
            }
            return;
        }
        let now = now_ms();
        // Sound gates follow the saved settings; headless runs stay silent.
        audio::configure(
            self.st.settings.tactile,
            self.st.settings.sound,
            self.demo || self.shot.is_some() || crate::shell::headless(),
        );
        let focus_live = self.view == View::Focus
            && self
                .st
                .session
                .as_ref()
                .map(|s| s.phase == "focus" && s.paused_at == 0)
                .unwrap_or(false);
        audio::soundscape(&self.st.settings.soundscape, focus_live);
        self.check_toast(ui.ctx());
        self.handle_keys(ui.ctx());

        match self.st.advance_session(now) {
            Advance::None => {}
            Advance::BreakStart { record, .. } => {
                self.save();
                audio::session(Cue::Round);
                self.toast(format!("Focus logged ({}). Break time.", fmt_hm(record.sec / 60)));
                let mins = if self.st.ui.last_break_min > 0 { self.st.ui.last_break_min } else { 5 };
                self.notify(
                    "Focus round done",
                    &format!("Take a {mins}-minute break. Blocking is off while you rest."),
                );
            }
            Advance::FocusStart { round } => {
                self.save();
                audio::session(Cue::Resume);
                self.toast(format!("Round {round} — back to focus."));
                self.notify("Break over", &format!("Round {round} - back to it."));
            }
            Advance::Ended { record } => {
                self.save();
                audio::session(Cue::End);
                self.toast(format!("Session complete — {} logged.", fmt_hm(record.sec / 60)));
                self.notify(
                    "Session complete",
                    &format!("{} focused today. Nice work.", fmt_hm(record.sec / 60)),
                );
            }
        }
        self.schedule_notify_tick(now);

        self.sync_guard(now);
        let account_wait = self.tick_account(ui.ctx());
        let base_wait = if self.st.session.is_some() {
            Duration::from_millis(250)
        } else if self.mini.open {
            Duration::from_secs(1)
        } else if (self.st.settings.guard_on && self.guard.is_some())
            || (self.st.settings.notify && self.st.schedules.iter().any(|s| s.enabled))
        {
            // Keep plan/schedule guard transitions, due notifications and usage meters current.
            Duration::from_secs(1)
        } else {
            Duration::from_secs(20)
        };
        let wait = match account_wait {
            Some(w) => w.min(base_wait),
            None => base_wait,
        };
        ui.ctx().request_repaint_after(wait);

        egui::Panel::top("titlebar")
            .exact_size(48.0)
            .show_separator_line(false)
            .frame(Frame::new().fill(c_bg()).inner_margin(Margin::symmetric(16, 0)))
            .show(ui, |ui| self.titlebar(ui));

        egui::Panel::left("rail")
            .exact_size(224.0)
            .resizable(false)
            .show_separator_line(false)
            .frame(Frame::new().fill(c_bg2()).inner_margin(Margin::symmetric(14, 14)))
            .show(ui, |ui| self.rail(ui));

        egui::CentralPanel::default()
            .frame(Frame::new().fill(c_bg()).inner_margin(Margin::symmetric(28, 18)))
            .show(ui, |ui| {
                // Soft phone-style aurora: quiet corner washes, no grid.
                let rect = ui.max_rect();
                let p = ui.painter().clone();
                widgets::radial_glow(
                    &p,
                    Pos2::new(rect.left() - 60.0, rect.top() - 160.0),
                    rect.width() * 0.62,
                    rect.height() * 0.56,
                    c_accent(),
                    0.05,
                );
                widgets::radial_glow(
                    &p,
                    Pos2::new(rect.right() + 80.0, rect.top() + rect.height() * 0.16),
                    rect.width() * 0.52,
                    rect.height() * 0.50,
                    BLUE,
                    0.024,
                );
                widgets::radial_glow(
                    &p,
                    Pos2::new(rect.left() + rect.width() * 0.52, rect.bottom() + 110.0),
                    rect.width() * 0.58,
                    rect.height() * 0.46,
                    VIOLET,
                    0.018,
                );
                let full_w = ui.available_width();
                let col_w = full_w.min(820.0);
                let side = ((full_w - col_w) * 0.5).max(0.0);
                ui.horizontal_top(|ui| {
                    if side > 0.0 {
                        ui.add_space(side);
                    }
                    ui.allocate_ui_with_layout(
                        Vec2::new(col_w, ui.available_height()),
                        egui::Layout::top_down(egui::Align::Min),
                        |ui| {
                            // View transition: 220 ms fade + rise.
                            let elapsed = self.view_started.elapsed().as_secs_f32();
                            let t = widgets::ease_out((elapsed / 0.22).clamp(0.0, 1.0));
                            if t < 1.0 && !reduced_motion() {
                                ui.ctx().request_repaint_after(Duration::from_millis(16));
                            }
                            ui.multiply_opacity(0.15 + 0.85 * t);
                            ui.add_space((1.0 - t) * 10.0);
                            self.dispatch(ui);
                        },
                    );
                });
            });

        if self.edit.is_some() {
            views::plan::edit_block_dialog(self, ui.ctx());
        }
        if self.show_activity {
            views::plan::activity_dialog(self, ui.ctx());
        }
        crate::ai_ui::dialogs(self, ui.ctx());
        if self.onboard_open {
            self.onboarding(ui.ctx());
        }
        self.toast_overlay(ui.ctx());
        self.palette_overlay(ui.ctx());
        self.show_mini(ui.ctx());
        if let Some(shot) = &self.shot {
            if !shot.done.load(std::sync::atomic::Ordering::Relaxed) {
                ui.ctx().request_repaint();
            }
        }
    }

    fn on_exit(&mut self, _gl: Option<&eframe::glow::Context>) {
        if let Some(g) = &self.guard {
            g.shutdown();
        }
        if !self.demo {
            let _ = store::save(&self.st);
            self.persist_prefs();
        }
    }

    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        c_bg().to_normalized_gamma_f32()
    }
}

pub fn mode_label(mode: &str) -> &'static str {
    match mode {
        "pomo" => "Pomodoro",
        "stop" => "Stopwatch",
        _ => "Timer",
    }
}

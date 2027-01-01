//! The native Lockin desktop shell: frameless window chrome, left rail, local
//! persistence hooks and the view dispatcher. Screens live in `views/`.

use std::sync::Arc;
use std::time::{Duration, Instant};

use chrono::Datelike;
use eframe::egui::{
    self, Align, Align2, Color32, CornerRadius, Frame, Layout, Margin, Pos2, Rect, Sense, Stroke,
    Ui, Vec2,
};
use lockin_core::*;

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
    pub toast_text: String,
    pub toast_until: Option<Instant>,
    // Today
    pub task_input: String,
    // Focus
    pub focus_tab: String,
    pub label_input: String,
    pub pick_tasks: Vec<String>,
    pub hold_start: Option<Instant>,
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
    pub plan_scroll_ready: bool,
    pub last_removed_activity: Option<Activity>,
    // Blocking
    pub site_input: String,
    pub app_input: String,
    // Settings
    pub settings_msg: String,
    pub confirm_reset: bool,
    // BYOK AI (Plan with AI + setup dialog)
    pub ai_state: crate::ai_ui::AiUiState,
    // Google account + two-layer cloud sync
    pub account: crate::account::AccountRuntime,
    // Onboarding
    pub onboard_open: bool,
    pub onboard_error: String,
    // System guard (PAC + HTTP proxy, metering, app watchdog)
    guard: Option<Arc<Guard>>,
    pub guard_status: Option<GuardStatus>,
    last_guard_key: String,
    last_guard_enabled: Option<bool>,
    last_guard_poll: Option<Instant>,
    // Desktop shell: tray, global shortcuts, close-to-tray
    shell: Option<crate::shell::Shell>,
    allow_quit: bool,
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
        let mut app = Self {
            st,
            demo,
            view,
            toast_text: String::new(),
            toast_until: None,
            task_input: String::new(),
            focus_tab,
            label_input: String::new(),
            pick_tasks: Vec::new(),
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
            plan_scroll_ready: false,
            last_removed_activity: None,
            site_input: String::new(),
            app_input: String::new(),
            settings_msg: String::new(),
            confirm_reset: false,
            ai_state: crate::ai_ui::AiUiState::new(),
            account: crate::account::AccountRuntime::new(demo),
            onboard_open,
            onboard_error: String::new(),
            guard,
            guard_status: None,
            last_guard_key: String::new(),
            last_guard_enabled: None,
            last_guard_poll: None,
            shell: Some(crate::shell::Shell::start(
                &_cc.egui_ctx,
                demo || crate::shell::headless(),
            )),
            allow_quit: false,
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
                    app_version: "4.0.0".into(),
                    last_seen: now,
                },
                crate::sync::Device {
                    id: "phone_demo".into(),
                    kind: "phone".into(),
                    name: "Phone".into(),
                    app_version: "4.0.0".into(),
                    last_seen: now - 600_000,
                },
            ];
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
            self.toast_text = format!("Could not save: {e}");
            self.toast_until = Some(Instant::now() + Duration::from_millis(2600));
        }
    }

    pub fn toast(&mut self, text: impl Into<String>) {
        self.toast_text = text.into();
        self.toast_until = Some(Instant::now() + Duration::from_millis(2300));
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
                self.toast_text.clear();
            } else {
                ctx.request_repaint_after(until.saturating_duration_since(now));
            }
        }
    }

    fn toast_overlay(&self, ctx: &egui::Context) {
        let Some(until) = self.toast_until else { return };
        if Instant::now() >= until {
            return;
        }
        egui::Area::new(egui::Id::unique("lockin-toast"))
            .anchor(Align2::CENTER_BOTTOM, [0.0, -26.0])
            .order(egui::Order::Foreground)
            .interactable(false)
            .show(ctx, |ui| {
                Frame::new()
                    .fill(Color32::from_rgb(28, 33, 44))
                    .stroke(Stroke::new(1.0, BORDER_HI))
                    .corner_radius(CornerRadius::same(12))
                    .inner_margin(Margin::symmetric(16, 10))
                    .show(ui, |ui| {
                        ui.label(theme::label(&self.toast_text, 13.0, TEXT));
                    });
            });
    }

    fn window_button(&self, ui: &mut Ui, kind: WinBtn) -> bool {
        let (rect, resp) = ui.allocate_exact_size(Vec2::new(36.0, 28.0), Sense::click());
        let hovered = resp.hovered();
        let close = matches!(kind, WinBtn::Close);
        if hovered {
            let fill = if close {
                Color32::from_rgb(196, 62, 62)
            } else {
                Color32::from_rgb(28, 33, 44)
            };
            ui.painter().rect_filled(rect, CornerRadius::same(7), fill);
        }
        let color = if hovered && close { Color32::WHITE } else { MUTED };
        let p = ui.painter();
        let c = rect.center();
        let stroke = Stroke::new(1.4, color);
        match kind {
            WinBtn::Minimize => {
                p.line_segment([Pos2::new(c.x - 5.0, c.y), Pos2::new(c.x + 5.0, c.y)], stroke);
            }
            WinBtn::Maximize => {
                let r = Rect::from_center_size(c, Vec2::new(10.0, 10.0));
                p.rect_stroke(r, CornerRadius::same(1), stroke, egui::StrokeKind::Inside);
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
        ui.horizontal_centered(|ui| {
            ui.spacing_mut().item_spacing.x = 8.0;
            let (brand_rect, _) = ui.allocate_exact_size(Vec2::new(24.0, h), Sense::hover());
            let p = ui.painter();
            let c = brand_rect.center();
            widgets::ring(p, c, 8.5, 2.8, 0.72, LIME);
            p.circle_filled(c, 2.2, LIME);
            ui.label(theme::strong("Lockin", 14.0, TEXT));
            ui.label(theme::label("native", 10.5, DIM));
            let buttons_w = 36.0 * 3.0 + 16.0;
            let drag_w = (ui.available_width() - buttons_w).max(0.0);
            let (_rect, drag) = ui.allocate_exact_size(Vec2::new(drag_w, h), Sense::click_and_drag());
            if drag.drag_started() {
                ui.send_viewport_cmd(egui::ViewportCommand::StartDrag);
            }
            if drag.double_clicked() {
                let max = ui.ctx().input(|i| i.viewport().maximized.unwrap_or(false));
                ui.send_viewport_cmd(egui::ViewportCommand::Maximized(!max));
            }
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
    }

    fn rail(&mut self, ui: &mut Ui) {
        ui.spacing_mut().item_spacing.y = 6.0;
        ui.add_space(4.0);
        ui.label(theme::kicker("Workspace"));
        ui.add_space(2.0);
        for (view, label) in NAV {
            if widgets::nav_item(ui, label, self.view == view).clicked() {
                self.view = view;
                self.plan_scroll_ready = false;
            }
        }

        // Bottom stack: pinned to the bottom, added bottom-up.
        let bottom_h = 230.0_f32.min(ui.available_height());
        let rect = Rect::from_min_size(
            Pos2::new(ui.max_rect().left(), ui.max_rect().bottom() - bottom_h),
            Vec2::new(ui.available_width(), bottom_h),
        );
        let mut bottom_ui = ui.new_child(egui::UiBuilder::new().max_rect(rect).layout(Layout::bottom_up(Align::Min)));
        bottom_ui.spacing_mut().item_spacing.y = 8.0;
        bottom_ui.label(theme::label("v4.0.0 · native rust", 10.5, DIM));
        bottom_ui.add_space(2.0);
        if let Some(sess) = self.st.session.clone() {
            let now = now_ms();
            let remaining = remaining_seconds(&sess, now);
            let live = live_seconds(&sess, now);
            let ongoing = sess.phase == "focus";
            let title = if ongoing { "Focusing" } else { "On break" };
            let is_paused = sess.paused_at > 0;
            let time = if ongoing {
                if sess.mode == "stop" {
                    fmt_clock_secs(live)
                } else {
                    fmt_clock_secs(remaining)
                }
            } else {
                fmt_clock_secs(remaining)
            };
            let resp = Frame::new()
                .fill(CARD)
                .stroke(Stroke::new(1.0, if ongoing { alpha(LIME, 70) } else { alpha(VIOLET, 70) }))
                .corner_radius(CornerRadius::same(12))
                .inner_margin(Margin::same(12))
                .show(&mut bottom_ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.horizontal(|ui| {
                        let accent = if ongoing { LIME } else { VIOLET };
                        ui.label(theme::label(if is_paused { "Paused" } else { title }, 11.0, accent));
                        widgets::right(ui, |ui| {
                            ui.label(theme::strong(&time, 13.0, TEXT));
                        });
                    });
                    if !sess.label.is_empty() {
                        ui.label(theme::label(&sess.label, 11.5, MUTED));
                    } else {
                        ui.label(theme::label(mode_label(&sess.mode), 11.5, MUTED));
                    }
                })
                .response;
            if resp.interact(Sense::click()).clicked() {
                self.view = View::Focus;
            }
        }
        // Profile card at the top of the bottom stack.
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
        Frame::new()
            .fill(CARD)
            .stroke(Stroke::new(1.0, BORDER))
            .corner_radius(CornerRadius::same(12))
            .inner_margin(Margin::same(10))
            .show(&mut bottom_ui, |ui| {
                ui.set_width(ui.available_width());
                ui.horizontal(|ui| {
                    let (rect, _) = ui.allocate_exact_size(Vec2::new(32.0, 32.0), Sense::hover());
                    let c = rect.center();
                    ui.painter().circle_filled(c, 16.0, alpha(LIME, 34));
                    let initial = name.chars().next().unwrap_or('L').to_uppercase().to_string();
                    ui.painter().text(
                        c,
                        Align2::CENTER_CENTER,
                        initial,
                        egui::FontId::proportional(13.0),
                        LIME,
                    );
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 1.0;
                        ui.label(theme::strong(&name, 12.5, TEXT));
                        ui.label(theme::label(&sub, 10.5, MUTED));
                    });
                });
            });
    }

    fn onboarding(&mut self, ctx: &egui::Context) {
        egui::Window::new("lockin-onboarding")
            .title_bar(false)
            .collapsible(false)
            .resizable(false)
            .min_width(440.0)
            .max_width(440.0)
            .anchor(Align2::CENTER_CENTER, [0.0, 0.0])
            .frame(
                Frame::new()
                    .fill(CARD)
                    .stroke(Stroke::new(1.0, BORDER_HI))
                    .corner_radius(CornerRadius::same(20))
                    .inner_margin(Margin::same(26))
                    .shadow(egui::Shadow {
                        offset: [0, 18],
                        blur: 50,
                        spread: 0,
                        color: Color32::from_black_alpha(160),
                    }),
            )
            .show(ctx, |ui| {
                ui.set_width(388.0);
                ui.label(theme::kicker("Welcome"));
                ui.label(theme::strong("Set up Lockin", 24.0, TEXT));
                ui.label(theme::label(
                    "A quiet focus timer and a week you can paint.",
                    13.0,
                    MUTED,
                ));
                ui.add_space(8.0);
                ui.label(theme::label("What should we call you?", 12.0, MUTED));
                let _ = widgets::text_input(ui, &mut self.st.profile.name, "Your name");
                ui.add_space(4.0);
                ui.label(theme::label("Goal or exam (optional)", 12.0, MUTED));
                let _ = widgets::text_input(ui, &mut self.st.profile.exam, "e.g. JEE Advanced");
                ui.add_space(4.0);
                ui.label(theme::label("Exam date (optional, YYYY-MM-DD)", 12.0, MUTED));
                let _ = widgets::text_input(ui, &mut self.st.profile.exam_date, "2027-05-01");
                ui.add_space(8.0);
                ui.label(theme::label("Daily focus goal", 12.0, MUTED));
                let mut goal = self.st.settings.goal_min;
                ui.horizontal(|ui| {
                    ui.add(
                        egui::Slider::new(&mut goal, 15..=720)
                            .step_by(15.0)
                            .show_value(false),
                    );
                    ui.label(theme::strong(&fmt_hm(goal), 14.0, LIME));
                });
                self.st.settings.goal_min = goal;
                if !self.onboard_error.is_empty() {
                    ui.add_space(4.0);
                    ui.label(theme::label(&self.onboard_error, 12.0, RED));
                }
                ui.add_space(10.0);
                ui.horizontal(|ui| {
                    if widgets::primary(ui, "Start using Lockin", true).clicked() {
                        self.finish_onboarding(false);
                    }
                    if widgets::ghost(ui, "Skip for now").clicked() {
                        self.finish_onboarding(true);
                    }
                });
            });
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
                    self.view = View::Focus;
                }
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
        let mut pending: Vec<(String, String)> = Vec::new();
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
                        ));
                    }
                }
            }
        }
        for (title, body) in pending {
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
        self.check_toast(ui.ctx());

        match self.st.advance_session(now) {
            Advance::None => {}
            Advance::BreakStart { record, .. } => {
                self.save();
                self.toast(format!("Focus logged ({}). Break time.", fmt_hm(record.sec / 60)));
                let mins = if self.st.ui.last_break_min > 0 { self.st.ui.last_break_min } else { 5 };
                self.notify(
                    "Focus round done",
                    &format!("Take a {mins}-minute break. Blocking is off while you rest."),
                );
            }
            Advance::FocusStart { round } => {
                self.save();
                self.toast(format!("Round {round} — back to focus."));
                self.notify("Break over", &format!("Round {round} - back to it."));
            }
            Advance::Ended { record } => {
                self.save();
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
            .exact_size(46.0)
            .show_separator_line(false)
            .frame(Frame::new().fill(BG).inner_margin(Margin::symmetric(14, 0)))
            .show(ui, |ui| self.titlebar(ui));

        egui::Panel::left("rail")
            .exact_size(208.0)
            .resizable(false)
            .show_separator_line(false)
            .frame(Frame::new().fill(BG2).inner_margin(Margin::symmetric(12, 12)))
            .show(ui, |ui| self.rail(ui));

        egui::CentralPanel::default()
            .frame(Frame::new().fill(BG).inner_margin(Margin::symmetric(28, 18)))
            .show(ui, |ui| {
                self.dispatch(ui);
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
        }
    }

    fn clear_color(&self, _visuals: &egui::Visuals) -> [f32; 4] {
        BG.to_normalized_gamma_f32()
    }
}

pub fn mode_label(mode: &str) -> &'static str {
    match mode {
        "pomo" => "Pomodoro",
        "stop" => "Stopwatch",
        _ => "Timer",
    }
}

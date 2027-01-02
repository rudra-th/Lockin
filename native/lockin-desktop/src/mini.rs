//! Always-on-top desktop mini widget.
//!
//! Drawn as a frameless, transparent immediate viewport beside the main
//! window. It shows today's focus progress, streak, and either the live
//! session countdown or the next scheduled block. Clicking opens the app,
//! dragging moves the card, and the close button hides it (tray, Settings and
//! Ctrl+Shift+M bring it back).

use std::time::{Duration, Instant};

use eframe::egui::{
    self, Align2, Color32, CornerRadius, FontId, Rect, Sense, Stroke, Vec2, ViewportCommand,
    ViewportId,
};
use lockin_core::{fmt_clock_secs, next_occurrence, remaining_seconds, Occurrence};

use crate::app::{App, View};
use crate::theme::{alpha, c_accent, c_border, c_card, c_card_hi, c_muted, c_text, mix, AMBER, TEAL};
use crate::widgets;

pub const W: f32 = 326.0;
pub const H: f32 = 108.0;
const PAD: f32 = 9.0;
const R: u8 = 18;

pub struct Mini {
    pub open: bool,
    pub pos: Option<[f32; 2]>,
    pub placed: bool,
    pub last_outer: Option<[f32; 2]>,
    pub last_save: Option<Instant>,
    pub dirty: bool,
    dwm_done: bool,
}

impl Mini {
    pub fn new(open: bool, pos: Option<[f32; 2]>) -> Self {
        Self {
            open,
            pos,
            placed: false,
            last_outer: None,
            last_save: None,
            dirty: false,
            dwm_done: false,
        }
    }

    /// Forget per-window state so the next frame re-places and re-styles a fresh window.
    pub fn reset_placement(&mut self) {
        self.placed = false;
        self.last_outer = None;
        self.dirty = false;
        self.last_save = None;
        self.dwm_done = false;
    }
}

#[cfg(target_os = "windows")]
mod win {
    use std::ffi::c_void;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn FindWindowW(class_name: *const u16, window_name: *const u16) -> isize;
    }

    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: isize,
            attr: u32,
            val: *const c_void,
            size: u32,
        ) -> i32;
    }

    pub fn find_window(title: &str) -> Option<isize> {
        let wide: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
        let hwnd = unsafe { FindWindowW(std::ptr::null(), wide.as_ptr()) };
        (hwnd != 0).then_some(hwnd)
    }

    /// Turn off the Windows 11 frame border/rounding around this frameless card.
    pub fn strip_frame(hwnd: isize) {
        let no_round: u32 = 1; // DWMWCP_DONOTROUND
        let none: u32 = 0xFFFF_FFFE; // DWMWA_COLOR_NONE
        unsafe {
            // DWMWA_WINDOW_CORNER_PREFERENCE = 33
            let _ = DwmSetWindowAttribute(hwnd, 33, &no_round as *const u32 as *const c_void, 4);
            // DWMWA_BORDER_COLOR = 34
            let _ = DwmSetWindowAttribute(hwnd, 34, &none as *const u32 as *const c_void, 4);
        }
    }
}

pub fn viewport_id() -> ViewportId {
    ViewportId::from_hash_of("lockin-mini")
}

fn show_main(ctx: &egui::Context) {
    ctx.send_viewport_cmd_to(ViewportId::ROOT, ViewportCommand::Visible(true));
    ctx.send_viewport_cmd_to(ViewportId::ROOT, ViewportCommand::Minimized(false));
    ctx.send_viewport_cmd_to(ViewportId::ROOT, ViewportCommand::Focus);
}

fn compact_mins(min: i64) -> String {
    let min = min.max(0);
    if min >= 60 {
        let h = min / 60;
        let m = min % 60;
        if m == 0 {
            format!("{h}h")
        } else {
            format!("{h}h{m:02}")
        }
    } else {
        format!("{min}m")
    }
}

fn fit_text(painter: &egui::Painter, text: &str, font: &FontId, max_w: f32) -> String {
    if painter
        .layout_no_wrap(text.to_owned(), font.clone(), Color32::WHITE)
        .size()
        .x
        <= max_w
    {
        return text.to_owned();
    }
    let mut chars: Vec<char> = text.chars().collect();
    while !chars.is_empty() {
        chars.pop();
        let mut s: String = chars.iter().collect();
        s.push('…');
        if painter
            .layout_no_wrap(s.clone(), font.clone(), Color32::WHITE)
            .size()
            .x
            <= max_w
        {
            return s;
        }
    }
    "…".to_owned()
}

fn relative_next(occ: &Occurrence, now: chrono::NaiveDateTime) -> String {
    let mins = (occ.start - now).num_minutes().max(1);
    let days = (occ.start.date() - now.date()).num_days();
    if days == 0 {
        if mins < 60 {
            format!("in {mins} min")
        } else {
            format!("in {}h {:02}m", mins / 60, mins % 60)
        }
    } else if days == 1 {
        format!("Tomorrow {}", occ.start.format("%H:%M"))
    } else {
        format!("{} {}", occ.start.format("%a"), occ.start.format("%H:%M"))
    }
}

struct Look {
    kicker: String,
    kicker_col: Color32,
    main: String,
    main_col: Color32,
    sub: String,
    /// Dot colour + whether it pulses.
    dot: Option<(Color32, bool)>,
}

fn status(st: &lockin_core::State, now_ms: i64) -> Look {
    let accent = c_accent();
    if let Some(s) = &st.session {
        let paused = s.paused_at > 0;
        let label = s.label.trim();
        let mode_line = if s.mode == "pomo" {
            format!("Pomodoro · round {} of {}", s.round.max(1), s.rounds.max(1))
        } else if s.mode == "stop" {
            "Stopwatch".to_owned()
        } else {
            "Timer".to_owned()
        };
        let sub = if label.is_empty() {
            mode_line
        } else {
            label.to_owned()
        };
        if s.phase == "break" {
            let rem = remaining_seconds(s, now_ms);
            return Look {
                kicker: "ON BREAK".into(),
                kicker_col: TEAL,
                main: fmt_clock_secs(rem),
                main_col: TEAL,
                sub,
                dot: Some((TEAL, false)),
            };
        }
        if paused {
            let clock = if s.mode == "stop" {
                fmt_clock_secs(lockin_core::live_seconds(s, now_ms))
            } else {
                fmt_clock_secs(remaining_seconds(s, now_ms))
            };
            return Look {
                kicker: "PAUSED".into(),
                kicker_col: AMBER,
                main: clock,
                main_col: c_text(),
                sub,
                dot: Some((AMBER, false)),
            };
        }
        let clock = if s.mode == "stop" {
            fmt_clock_secs(lockin_core::live_seconds(s, now_ms))
        } else {
            fmt_clock_secs(remaining_seconds(s, now_ms))
        };
        return Look {
            kicker: "FOCUSING".into(),
            kicker_col: accent,
            main: clock,
            main_col: accent,
            sub,
            dot: Some((accent, true)),
        };
    }
    let now_naive = chrono::Local::now().naive_local();
    if let Some(occ) = next_occurrence(&st.schedules, now_naive) {
        if occ.start <= now_naive && now_naive < occ.end {
            return Look {
                kicker: "NOW".into(),
                kicker_col: TEAL,
                main: occ.name.clone(),
                main_col: c_text(),
                sub: format!("Until {}", occ.end.format("%H:%M")),
                dot: Some((TEAL, false)),
            };
        }
        return Look {
            kicker: "UP NEXT".into(),
            kicker_col: c_muted(),
            main: occ.name.clone(),
            main_col: c_text(),
            sub: format!(
                "{} · {}",
                relative_next(&occ, now_naive),
                occ.start.format("%H:%M")
            ),
            dot: None,
        };
    }
    if st.today_seconds(now_ms) >= st.goal_seconds() {
        Look {
            kicker: "TODAY".into(),
            kicker_col: c_muted(),
            main: "Daily goal done".into(),
            main_col: c_text(),
            sub: "Tap to review your day".into(),
            dot: None,
        }
    } else {
        Look {
            kicker: "TODAY".into(),
            kicker_col: c_muted(),
            main: "Ready when you are".into(),
            main_col: c_text(),
            sub: "Tap to start focusing".into(),
            dot: None,
        }
    }
}

impl App {
    pub fn show_mini(&mut self, ctx: &egui::Context) {
        if !self.mini.open || self.is_capturing() || crate::shell::headless() {
            return;
        }
        let mut builder = egui::ViewportBuilder::default()
            .with_title("Lockin mini")
            .with_app_id("lockin-mini")
            .with_inner_size([W, H])
            .with_min_inner_size([W, H])
            .with_max_inner_size([W, H])
            .with_resizable(false)
            .with_decorations(false)
            .with_transparent(true)
            .with_always_on_top()
            .with_taskbar(false)
            .with_has_shadow(false);
        if !self.mini.placed {
            if let Some([x, y]) = self.mini.pos {
                builder = builder.with_position(egui::pos2(x, y));
                self.mini.placed = true;
                self.mini.last_outer = None;
            }
        }
        ctx.show_viewport_immediate(viewport_id(), builder, |ui, _class| {
            self.mini_ui(ui);
        });
    }

    fn mini_ui(&mut self, ui: &mut egui::Ui) {
        let ctx = ui.ctx().clone();
        let now = crate::auth::now_ms();
        #[cfg(target_os = "windows")]
        if !self.mini.dwm_done {
            if let Some(hwnd) = win::find_window("Lockin mini") {
                win::strip_frame(hwnd);
                self.mini.dwm_done = true;
            }
        }

        // ----- placement + position tracking
        if !self.mini.placed {
            let monitor = ctx.input(|i| i.viewport().monitor_size);
            if let Some(ms) = monitor {
                if ms.x > 320.0 && ms.y > 240.0 {
                    let p = egui::pos2(ms.x - W - 22.0, 22.0);
                    self.mini.pos = Some([p.x, p.y]);
                    self.mini.placed = true;
                    self.mini.last_outer = None;
                    self.mini.dirty = true;
                    ctx.send_viewport_cmd(ViewportCommand::OuterPosition(p));
                }
            }
            ctx.request_repaint();
        } else if let Some(outer) = ctx.input(|i| i.viewport().outer_rect) {
            let cur = [outer.min.x, outer.min.y];
            if cur[0].is_finite() && cur[1].is_finite() {
                match self.mini.last_outer {
                    None => self.mini.last_outer = Some(cur),
                    Some(prev) => {
                        if (prev[0] - cur[0]).abs() > 0.25 || (prev[1] - cur[1]).abs() > 0.25 {
                            self.mini.last_outer = Some(cur);
                            self.mini.pos = Some(cur);
                            self.mini.dirty = true;
                        }
                    }
                }
            }
        }
        if self.mini.dirty {
            let down = ctx.input(|i| i.pointer.any_down());
            let due = self
                .mini
                .last_save
                .map(|t| t.elapsed() >= Duration::from_millis(300))
                .unwrap_or(true);
            if due || !down {
                self.mini.dirty = false;
                self.mini.last_save = Some(Instant::now());
                self.persist_prefs();
            } else {
                ctx.request_repaint_after(Duration::from_millis(300));
            }
        }

        // ----- data
        let today_sec = self.st.today_seconds(now);
        let goal_sec = self.st.goal_seconds().max(1);
        let frac = (today_sec as f32 / goal_sec as f32).clamp(0.0, 1.0);
        let minutes = (today_sec / 60).max(0);
        let streak = self.st.streak(now);
        let look = status(&self.st, now);
        let accent = c_accent();
        let card_col = c_card();
        let card_hi = c_card_hi();
        let border = c_border();

        // ----- geometry + interaction targets
        let full = ui.max_rect();
        let card = Rect::from_min_max(full.min + Vec2::splat(PAD), full.max - Vec2::splat(PAD));
        let body_id = ui.make_persistent_id("mini-body");
        let close_id = ui.make_persistent_id("mini-close");
        let close_c = egui::pos2(card.right() - 18.0, card.top() + 18.0);
        let close_rect = Rect::from_center_size(close_c, Vec2::splat(26.0));
        let body = ui.interact(card, body_id, Sense::click_and_drag());
        let close = ui.interact(close_rect, close_id.with("hit"), Sense::click());

        let hovered = body.hovered() || close.hovered();
        let hov_t = ctx.animate_bool_with_time(body_id.with("hov"), hovered, 0.14);
        let p = ui.painter().clone();

        // soft layered shadow
        for (expand, a) in [(7.0_f32, 10_u8), (5.0, 16), (3.0, 26)] {
            p.rect_filled(
                card.expand(expand),
                CornerRadius::same(R + expand as u8),
                Color32::from_black_alpha(a),
            );
        }
        p.rect_filled(card, CornerRadius::same(R), mix(card_col, card_hi, 0.55 * hov_t));
        p.rect_stroke(
            card,
            CornerRadius::same(R),
            Stroke::new(1.0, mix(border, alpha(accent, 160), 0.45 * hov_t)),
            egui::StrokeKind::Inside,
        );

        // accent wash on the ring side
        let left_w = 88.0;
        let wash = Rect::from_min_max(
            egui::pos2(card.left() + 1.0, card.top() + 1.0),
            egui::pos2(card.left() + left_w, card.max.y - 1.0),
        );
        p.rect_filled(
            wash,
            CornerRadius {
                nw: R - 1,
                ne: 0,
                sw: R - 1,
                se: 0,
            },
            alpha(accent, 10 + (6.0 * hov_t) as u8),
        );

        // today's progress ring
        let ring_c = egui::pos2(card.left() + 44.0, card.center().y);
        widgets::radial_glow(&p, ring_c, 46.0, 46.0, accent, 0.14);
        widgets::ring_glow(&p, ring_c, 22.0, 5.0, frac, accent, 0.55);
        let m_txt = compact_mins(minutes);
        let m_size = if m_txt.len() >= 4 { 10.5 } else { 11.5 };
        p.text(
            ring_c,
            Align2::CENTER_CENTER,
            &m_txt,
            widgets::font_id(m_size, true),
            c_text(),
        );

        // vertical divider
        let div_x = card.left() + 88.0;
        p.line_segment(
            [
                egui::pos2(div_x, card.top() + 15.0),
                egui::pos2(div_x, card.max.y - 15.0),
            ],
            Stroke::new(1.0, alpha(border, 190)),
        );

        // right column rows
        let rx0 = card.left() + 100.0;
        let rx1 = card.right() - 12.0;
        let rw = rx1 - rx0;
        let r1 = card.top() + 19.0;
        let r2 = card.top() + 42.0;
        let r3 = card.top() + 63.5;

        // close button
        let close_hov = ctx.animate_bool_with_time(close_id.with("hov"), close.hovered(), 0.12);
        if close_hov > 0.01 {
            p.circle_filled(
                close_c,
                11.0,
                alpha(Color32::WHITE, (24.0 * close_hov) as u8),
            );
        }
        widgets::paint_icon(&p, "x", close_c, 9.5, mix(c_muted(), c_text(), close_hov));

        // streak pill
        let pill_font = widgets::font_id(10.5, true);
        let mut kicker_right = close_c.x - 16.0;
        if streak > 0 {
            let txt = format!("{streak}d");
            let tw = p
                .layout_no_wrap(txt.clone(), pill_font.clone(), AMBER)
                .size()
                .x;
            let pw = 6.0 + 10.0 + 3.0 + tw + 7.0;
            let pr = Rect::from_min_size(
                egui::pos2(kicker_right - pw, r1 - 10.0),
                Vec2::new(pw, 20.0),
            );
            p.rect_filled(pr, CornerRadius::same(10), alpha(AMBER, 16));
            p.rect_stroke(
                pr,
                CornerRadius::same(10),
                Stroke::new(1.0, alpha(AMBER, 46)),
                egui::StrokeKind::Inside,
            );
            widgets::paint_icon(
                &p,
                "flame",
                egui::pos2(pr.left() + 6.0 + 5.0, pr.center().y),
                11.0,
                AMBER,
            );
            p.text(
                egui::pos2(pr.left() + 6.0 + 10.0 + 3.0, pr.center().y),
                Align2::LEFT_CENTER,
                &txt,
                pill_font.clone(),
                AMBER,
            );
            kicker_right = pr.left() - 7.0;
        }

        // kicker with optional status dot
        let mut kx = rx0;
        if let Some((dc, pulsing)) = look.dot {
            let a = if pulsing {
                let phase = (now % 1600) as f32 / 1600.0 * std::f32::consts::TAU;
                let s = (phase.sin() * 0.5 + 0.5) * 0.55 + 0.45;
                p.circle_filled(egui::pos2(kx + 3.5, r1), 5.6, alpha(dc, 34));
                (s * 255.0) as u8
            } else {
                235
            };
            p.circle_filled(egui::pos2(kx + 3.5, r1), 3.1, alpha(dc, a));
            kx += 12.0;
        }
        let k_font = widgets::font_id(9.5, true);
        let k_txt = fit_text(&p, &look.kicker, &k_font, (kicker_right - kx).max(20.0));
        p.text(
            egui::pos2(kx, r1),
            Align2::LEFT_CENTER,
            &k_txt,
            k_font,
            look.kicker_col,
        );

        // main line + sub line
        let main_font = widgets::font_id(14.0, true);
        let main_txt = fit_text(&p, &look.main, &main_font, rw);
        p.text(
            egui::pos2(rx0, r2),
            Align2::LEFT_CENTER,
            &main_txt,
            main_font,
            look.main_col,
        );
        let sub_font = widgets::font_id(10.8, false);
        let sub_txt = fit_text(&p, &look.sub, &sub_font, rw);
        p.text(
            egui::pos2(rx0, r3),
            Align2::LEFT_CENTER,
            &sub_txt,
            sub_font,
            c_muted(),
        );

        // ----- interactions
        if hovered {
            ctx.set_cursor_icon(egui::CursorIcon::PointingHand);
        }
        if body.drag_started() {
            ctx.send_viewport_cmd(ViewportCommand::StartDrag);
        }
        if close.clicked() {
            self.set_mini(false);
            ctx.request_repaint();
            return;
        }
        if body.clicked() && !close.hovered() {
            show_main(&ctx);
            let target = if self.st.session.is_some() {
                View::Focus
            } else {
                View::Today
            };
            self.go(target);
        }
        if look.dot.map(|(_, pulsing)| pulsing).unwrap_or(false) {
            ctx.request_repaint_after(Duration::from_millis(150));
        }
    }
}

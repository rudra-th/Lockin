//! Focus room: pick a mode, hold to start, and the live session stage.

use std::time::{Duration, Instant};

use eframe::egui::{
    self, Align, Align2, Color32, CornerRadius, FontFamily, FontId, Frame, Margin, Pos2, Sense,
    Stroke, Ui, Vec2,
};
use lockin_core::*;

use crate::app::{mode_label, App, View};
use crate::theme::*;
use crate::views::{empty, field};
use crate::widgets;

/// Seconds the start dial must be held, per the saved hold mode.
fn hold_seconds(mode: &str) -> f32 {
    if mode == "room" {
        1.4
    } else {
        0.9
    }
}

/// Only sessions longer than 15 minutes invite a recall note.
fn recall_eligible(sec: i64) -> bool {
    sec > 900
}

fn stepper_row(ui: &mut Ui, label_txt: &str, value: i64, unit: &str, minus: bool, plus: bool) -> (bool, bool) {
    let mut m = false;
    let mut p = false;
    let _ = Frame::new()
        .fill(alpha(Color32::BLACK, 70))
        .stroke(Stroke::new(1.0, c_border()))
        .corner_radius(CornerRadius::same(R_SM))
        .inner_margin(Margin::symmetric(12, 8))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = 6.0;
                ui.label(label(label_txt, 12.0, c_muted()));
                widgets::right(ui, |ui| {
                    ui.spacing_mut().item_spacing.x = 6.0;
                    if widgets::step_button(ui, "-", minus).clicked() && minus {
                        m = true;
                    }
                    ui.label(strong(&format!("{value}"), 15.5, c_text()));
                    ui.label(label(unit, 11.0, c_muted()));
                    if widgets::step_button(ui, "+", plus).clicked() && plus {
                        p = true;
                    }
                });
            });
        });
    (m, p)
}

fn soft_panel(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    let _ = Frame::new()
        .fill(alpha(Color32::WHITE, 4))
        .stroke(Stroke::new(1.0, c_border()))
        .corner_radius(CornerRadius::same(R_MD))
        .inner_margin(Margin::same(14))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            add(ui);
        });
}

fn link_button(ui: &mut Ui, text: &str, color: Color32) -> bool {
    let galley = ui
        .painter()
        .layout_no_wrap(text.to_owned(), widgets::font_id(12.0, true), color);
    let sz = galley.size();
    let (rect, resp) = ui.allocate_exact_size(sz + Vec2::new(6.0, 8.0), Sense::click());
    let hov = widgets::anim_to(
        ui,
        resp.id.with("lh"),
        if resp.hovered() { 1.0 } else { 0.0 },
        0.12,
    );
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if resp.clicked() {
        crate::audio::tick(crate::audio::Tick::Tap);
    }
    let p = ui.painter();
    let col = mix(color, Color32::WHITE, 0.22 * hov);
    p.galley(
        Pos2::new(
            rect.center().x - sz.x * 0.5,
            rect.center().y - sz.y * 0.5,
        ),
        galley,
        col,
    );
    if hov > 0.01 {
        let y = rect.center().y + sz.y * 0.5 - 0.5;
        p.line_segment(
            [
                Pos2::new(rect.center().x - sz.x * 0.5, y),
                Pos2::new(rect.center().x + sz.x * 0.5, y),
            ],
            Stroke::new(1.0, alpha(col, (180.0 * hov) as u8)),
        );
    }
    resp.clicked()
}

fn round_step(ui: &mut Ui, icon: &str, enabled: bool, accent: Color32) -> bool {
    let (rect, resp) = ui.allocate_exact_size(
        Vec2::splat(38.0),
        if enabled { Sense::click() } else { Sense::hover() },
    );
    let hov = widgets::anim_to(
        ui,
        resp.id.with("rs"),
        if enabled && resp.hovered() { 1.0 } else { 0.0 },
        0.13,
    );
    let press = widgets::anim_to(
        ui,
        resp.id.with("rp"),
        if enabled && resp.is_pointer_button_down_on() { 1.0 } else { 0.0 },
        0.08,
    );
    if enabled && resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if enabled && resp.clicked() {
        crate::audio::tick(crate::audio::Tick::Tap);
    }
    let r = egui::Rect::from_center_size(rect.center(), rect.size() * (1.0 - 0.06 * press));
    let p = ui.painter();
    let radius = r.width() * 0.5;
    p.circle_filled(
        r.center(),
        radius,
        mix(c_card_hi(), Color32::from_rgb(32, 38, 50), hov),
    );
    p.circle_stroke(
        r.center(),
        radius - 0.5,
        Stroke::new(
            1.0,
            if !enabled {
                c_border()
            } else {
                mix(c_border(), mix(c_border_hi(), accent, 0.35), hov)
            },
        ),
    );
    let col = if !enabled {
        alpha(c_muted(), 110)
    } else {
        mix(c_text(), accent, hov * 0.35)
    };
    widgets::paint_icon(p, icon, r.center(), 15.0, col);
    resp.clicked()
}

fn section_head(ui: &mut Ui, icon: &str, accent: Color32, text: &str, hint: Option<&str>) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 8.0;
        widgets::tile(ui, icon, accent, 24.0);
        ui.label(kicker(text));
        if let Some(h) = hint {
            widgets::right(ui, |ui| {
                ui.label(label(h, 11.0, c_dim()));
            });
        }
    });
}

fn badge_width(ui: &Ui, text: &str) -> f32 {
    ui.painter()
        .layout_no_wrap(
            text.to_uppercase(),
            FontId::new(10.0, bold_family()),
            c_text(),
        )
        .size()
        .x
        + 14.0
}

fn list_divider(ui: &mut Ui) {
    ui.add_space(8.0);
    let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 1.0), Sense::hover());
    ui.painter()
        .rect_filled(rect, CornerRadius::same(0), alpha(c_border_hi(), 130));
    ui.add_space(8.0);
}

fn pick_row(ui: &mut Ui, text: &str, picked: bool) -> bool {
    let id = ui.next_auto_id();
    let frame = Frame::new()
        .fill(if picked {
            alpha(c_accent(), 14)
        } else {
            alpha(Color32::WHITE, 4)
        })
        .stroke(Stroke::new(
            1.0,
            if picked { alpha(c_accent(), 85) } else { c_border() },
        ))
        .corner_radius(CornerRadius::same(10))
        .inner_margin(Margin::symmetric(10, 8));
    let inner = frame.show(ui, |ui| {
        ui.set_width(ui.available_width());
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = 9.0;
            let (box_rect, _) = ui.allocate_exact_size(Vec2::splat(17.0), Sense::hover());
            let p = ui.painter();
            p.rect_filled(
                box_rect,
                CornerRadius::same(5),
                if picked {
                    c_accent()
                } else {
                    alpha(Color32::BLACK, 70)
                },
            );
            p.rect_stroke(
                box_rect,
                CornerRadius::same(5),
                Stroke::new(1.3, if picked { c_accent() } else { c_border_hi() }),
                egui::StrokeKind::Inside,
            );
            if picked {
                widgets::paint_icon(p, "check", box_rect.center(), 11.0, c_ink());
            }
            let col = if picked {
                c_text()
            } else {
                mix(c_text(), c_muted(), 0.30)
            };
            ui.add(egui::Label::new(label(text, 12.5, col)).wrap());
        });
    });
    let rect = inner.response.rect;
    let resp = ui.interact(rect, id.with("pick_row"), Sense::click());
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
        if !picked {
            ui.painter().rect_stroke(
                rect,
                CornerRadius::same(10),
                Stroke::new(1.0, c_border_hi()),
                egui::StrokeKind::Inside,
            );
        }
    }
    if resp.clicked() {
        crate::audio::tick(crate::audio::Tick::Tap);
    }
    resp.clicked()
}

fn deal_row(ui: &mut Ui, icon: &str, accent: Color32, text: &str, warn: bool) {
    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = 10.0;
        widgets::tile(ui, icon, accent, 26.0);
        ui.vertical(|ui| {
            ui.add_space(4.0);
            let col = if warn { AMBER } else { mix(c_text(), c_muted(), 0.25) };
            ui.add(egui::Label::new(label(text, 12.5, col)).wrap());
        });
    });
}

fn deal_row_action(
    ui: &mut Ui,
    icon: &str,
    accent: Color32,
    text: &str,
    action: &str,
) -> bool {
    let mut clicked = false;
    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = 10.0;
        widgets::tile(ui, icon, accent, 26.0);
        ui.vertical(|ui| {
            ui.spacing_mut().item_spacing.y = 1.0;
            ui.add_space(3.0);
            ui.add(egui::Label::new(label(text, 12.5, AMBER)).wrap());
            if link_button(ui, action, AMBER) {
                clicked = true;
            }
        });
    });
    clicked
}

fn deal_foot(ui: &mut Ui, text: &str) {
    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = 8.0;
        let (rect, _) = ui.allocate_exact_size(Vec2::new(18.0, 16.0), Sense::hover());
        widgets::paint_icon(
            ui.painter(),
            "lock",
            Pos2::new(rect.center().x, rect.top() + 8.0),
            13.0,
            c_dim(),
        );
        ui.add(egui::Label::new(label(text, 11.5, c_dim())).wrap());
    });
}

fn stage_task_pill(ui: &mut Ui, text: &str, done: bool, accent: Color32) {
    let _ = Frame::new()
        .fill(alpha(Color32::WHITE, if done { 3 } else { 6 }))
        .stroke(Stroke::new(
            1.0,
            if done { alpha(c_border(), 170) } else { c_border() },
        ))
        .corner_radius(CornerRadius::same(99))
        .inner_margin(Margin::symmetric(11, 5))
        .show(ui, |ui| {
            ui.spacing_mut().item_spacing.x = 6.0;
            ui.horizontal(|ui| {
                let (r, _) = ui.allocate_exact_size(Vec2::splat(6.0), Sense::hover());
                ui.painter()
                    .circle_filled(r.center(), 3.0, if done { c_dim() } else { accent });
                let mut rt = label(text, 12.0, if done { c_dim() } else { mix(c_text(), c_muted(), 0.15) });
                if done {
                    rt = rt.strikethrough();
                }
                ui.label(rt);
            });
        });
}

impl App {
    fn focus_fields(&mut self, ui: &mut Ui) {
        match self.focus_tab.as_str() {
            "pomo" => {
                section_head(ui, "spark", VIOLET, "Pomodoro rounds", Some("focus · break"));
                ui.add_space(8.0);
                ui.horizontal_wrapped(|ui| {
                    for m in [15_i64, 25, 30, 45, 50] {
                        if widgets::small_chip(ui, &format!("{m}m"), self.st.ui.last_pomo_min == m).clicked() {
                            self.st.ui.last_pomo_min = m;
                            self.save();
                        }
                    }
                });
                ui.add_space(10.0);
                let (m, p) = stepper_row(ui, "Minutes per round", self.st.ui.last_pomo_min, "min", true, true);
                if m {
                    self.st.ui.last_pomo_min = (self.st.ui.last_pomo_min - 5).clamp(5, 120);
                    self.save();
                }
                if p {
                    self.st.ui.last_pomo_min = (self.st.ui.last_pomo_min + 5).clamp(5, 120);
                    self.save();
                }
                ui.add_space(6.0);
                let (m, p) = stepper_row(ui, "Rounds", self.st.ui.last_rounds, "rounds", true, true);
                if m {
                    self.st.ui.last_rounds = (self.st.ui.last_rounds - 1).clamp(1, 10);
                    self.save();
                }
                if p {
                    self.st.ui.last_rounds = (self.st.ui.last_rounds + 1).clamp(1, 10);
                    self.save();
                }
                ui.add_space(6.0);
                let (m, p) = stepper_row(ui, "Break between rounds", self.st.ui.last_break_min, "min", true, true);
                if m {
                    self.st.ui.last_break_min = (self.st.ui.last_break_min - 1).clamp(1, 60);
                    self.save();
                }
                if p {
                    self.st.ui.last_break_min = (self.st.ui.last_break_min + 1).clamp(1, 60);
                    self.save();
                }
            }
            "stop" => {
                soft_panel(ui, |ui| {
                    ui.horizontal_top(|ui| {
                        ui.spacing_mut().item_spacing.x = 12.0;
                        widgets::tile(ui, "clock", TEAL, 36.0);
                        ui.vertical(|ui| {
                            ui.spacing_mut().item_spacing.y = 2.0;
                            ui.label(kicker_col("Stopwatch", TEAL));
                            ui.label(strong("No timer.", 14.5, c_text()));
                            ui.add(
                                egui::Label::new(label(
                                    "The stopwatch counts up and keeps blocking up until you end it. Great for open-ended deep work.",
                                    12.0,
                                    c_muted(),
                                ))
                                .wrap(),
                            );
                        });
                    });
                });
            }
            _ => {
                section_head(ui, "timer", c_accent(), "Session length", Some("minutes"));
                ui.add_space(8.0);
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 14.0;
                    if round_step(ui, "minus", self.st.ui.last_min > 5, c_accent()) {
                        self.st.ui.last_min = (self.st.ui.last_min - 5).clamp(5, 240);
                        self.save();
                    }
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = 6.0;
                        ui.label(strong(&format!("{}", self.st.ui.last_min), 42.0, c_text()));
                        ui.vertical(|ui| {
                            ui.add_space(24.0);
                            ui.label(label("min", 12.0, c_muted()));
                        });
                    });
                    if round_step(ui, "plus", self.st.ui.last_min < 240, c_accent()) {
                        self.st.ui.last_min = (self.st.ui.last_min + 5).clamp(5, 240);
                        self.save();
                    }
                });
                ui.add_space(6.0);
                ui.horizontal_wrapped(|ui| {
                    for m in [25_i64, 45, 60, 90, 120] {
                        if widgets::small_chip(ui, &format!("{m}m"), self.st.ui.last_min == m).clicked() {
                            self.st.ui.last_min = m;
                            self.save();
                        }
                    }
                });
                ui.add_space(8.0);
                let mut slider = self.st.ui.last_min as f32;
                if widgets::slider(ui, &mut slider, 5.0, 240.0, 5.0).changed() {
                    let v = slider.round() as i64;
                    if v != self.st.ui.last_min {
                        self.st.ui.last_min = v;
                        self.save();
                    }
                }
                ui.horizontal(|ui| {
                    ui.label(label("5 min", 10.5, c_dim()));
                    widgets::right(ui, |ui| {
                        ui.label(label("240 min", 10.5, c_dim()));
                    });
                });
            }
        }

        ui.add_space(12.0);
        widgets::hline(ui);
        ui.add_space(2.0);
        field(ui, "What is this session for? (optional)", |ui| {
            let _ = widgets::text_input(ui, &mut self.label_input, "e.g. Thermodynamics mock");
        });
        ui.add_space(10.0);

        // Tasks in the room
        let open_tasks: Vec<Task> = self.st.tasks.iter().filter(|t| !t.done).cloned().collect();
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = 8.0;
            widgets::tile(ui, "book", c_accent(), 24.0);
            ui.label(kicker("Tasks in the room"));
            widgets::right(ui, |ui| {
                widgets::badge(
                    ui,
                    &format!("{} picked", self.pick_tasks.len()),
                    if self.pick_tasks.is_empty() { c_dim() } else { c_accent() },
                );
            });
        });
        ui.add_space(6.0);
        if open_tasks.is_empty() {
            soft_panel(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 6.0;
                    ui.label(label("No open tasks.", 12.0, c_muted()));
                    if link_button(ui, "Add one on Today", c_accent()) {
                        self.go(View::Today);
                    }
                });
            });
        } else {
            soft_panel(ui, |ui| {
                ui.spacing_mut().item_spacing.y = 6.0;
                for t in &open_tasks {
                    let picked = self.pick_tasks.contains(&t.id);
                    if pick_row(ui, &t.text, picked) {
                        if picked {
                            self.pick_tasks.retain(|x| x != &t.id);
                        } else {
                            self.pick_tasks.push(t.id.clone());
                        }
                    }
                }
            });
        }
    }

    fn focus_hold_ring(&mut self, ui: &mut Ui, start_click: &mut Option<i64>) {
        let mode = self.focus_tab.clone();
        let accent = match mode.as_str() {
            "pomo" => VIOLET,
            "stop" => TEAL,
            _ => c_accent(),
        };
        let clock_txt = match mode.as_str() {
            "pomo" => format!("{:02}:00", self.st.ui.last_pomo_min),
            "stop" => "0:00".to_string(),
            _ => format!("{:02}:00", self.st.ui.last_min),
        };
        let cap = match mode.as_str() {
            "pomo" => format!("Round 1 of {}", self.st.ui.last_rounds),
            "stop" => "until you end it".to_string(),
            _ => format!("{} minutes of focus", self.st.ui.last_min),
        };
        let hold_room = self.st.settings.focus_hold == "room";
        let hold_secs = hold_seconds(&self.st.settings.focus_hold);

        let row_w = ui.available_width();
        let (row, _) = ui.allocate_exact_size(Vec2::new(row_w, 242.0), Sense::hover());
        let rect = egui::Rect::from_center_size(row.center(), Vec2::splat(236.0));
        let resp = ui.interact(rect, ui.scope_id().with("focus_hold_ring"), Sense::click_and_drag());
        let down = resp.is_pointer_button_down_on();
        let mut progress = 0.0_f32;
        if down {
            let start = *self.hold_start.get_or_insert_with(Instant::now);
            let e = start.elapsed();
            progress = (e.as_secs_f32() / hold_secs).clamp(0.0, 1.0);
            if progress >= 1.0 {
                *start_click = Some(1);
                self.hold_start = None;
            } else {
                ui.ctx().request_repaint_after(Duration::from_millis(16));
            }
        } else {
            self.hold_start = None;
        }

        let hov = widgets::anim_to(ui, resp.id.with("h"), if resp.hovered() { 1.0 } else { 0.0 }, 0.14);
        let press = widgets::anim_to(ui, resp.id.with("p"), if down { 1.0 } else { 0.0 }, 0.09);
        let hot = progress > 0.55;
        let c = rect.center();
        let painter = ui.painter_at(rect.expand(2.0));
        let radius = 94.0 - 1.5 * press;
        let disc_r = 86.0 - 2.0 * press;

        // Calm tick ring around the dial.
        let ticks = 72usize;
        for i in 0..ticks {
            let a = -std::f32::consts::FRAC_PI_2
                + i as f32 / ticks as f32 * std::f32::consts::TAU;
            let dir = Vec2::new(a.cos(), a.sin());
            let major = i % 6 == 0;
            let r0 = 102.0;
            let r1 = if major { 107.5 } else { 105.0 };
            painter.line_segment(
                [c + dir * r0, c + dir * r1],
                Stroke::new(1.0, alpha(c_border_hi(), if major { 130 } else { 55 })),
            );
        }

        painter.circle_filled(c, disc_r, Color32::from_rgb(11, 13, 18));
        painter.circle_stroke(
            c,
            disc_r,
            Stroke::new(1.0, mix(c_border(), accent, 0.35 * hov)),
        );
        let arc_col = if hot { mix(accent, Color32::WHITE, 0.22) } else { accent };
        widgets::ring_glow(&painter, c, radius, 10.0, progress, arc_col, 0.0);

        painter.text(
            Pos2::new(c.x, c.y - 24.0),
            Align2::CENTER_CENTER,
            &clock_txt,
            widgets::font_id(40.0, true),
            c_text(),
        );
        painter.text(
            Pos2::new(c.x, c.y + 8.0),
            Align2::CENTER_CENTER,
            cap.to_uppercase(),
            FontId::new(9.5, FontFamily::Monospace),
            c_muted(),
        );

        let cta_label = if progress > 0.02 {
            if progress > 0.6 {
                "Keep holding..."
            } else {
                "Holding..."
            }
        } else {
            "Hold to start"
        };
        let cta_fg = if hot { c_ink() } else { accent };
        let galley = painter.layout_no_wrap(cta_label.to_owned(), widgets::font_id(12.5, true), cta_fg);
        let content_w = 11.0 + 6.0 + galley.size().x;
        let pill_w = (content_w + 28.0).max(128.0);
        let pill = egui::Rect::from_center_size(Pos2::new(c.x, c.y + 44.0), Vec2::new(pill_w, 32.0));
        let pill_fill = if hot {
            arc_col
        } else {
            mix(alpha(accent, 24), alpha(accent, 36), hov)
        };
        let pill_stroke = if hot {
            arc_col
        } else {
            alpha(accent, (70.0 + 55.0 * hov) as u8)
        };
        painter.rect_filled(pill, CornerRadius::same(16), pill_fill);
        painter.rect_stroke(
            pill,
            CornerRadius::same(16),
            Stroke::new(1.0, pill_stroke),
            egui::StrokeKind::Inside,
        );
        let start_x = pill.center().x - content_w * 0.5;
        widgets::paint_icon(
            &painter,
            "play",
            Pos2::new(start_x + 5.5, pill.center().y),
            11.0,
            cta_fg,
        );
        let galley_y = pill.center().y - galley.size().y * 0.5;
        painter.galley(Pos2::new(start_x + 17.0, galley_y), galley, cta_fg);

        if resp.hovered() {
            ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
        }
        ui.add_space(2.0);
        ui.vertical_centered(|ui| {
            if hold_room {
                ui.label(label("Press and hold for 1.4s to enter the room.", 11.5, c_dim()));
            } else {
                ui.label(label("Press and hold for 0.9s to begin.", 11.5, c_dim()));
            }
            ui.label(label("Letting go early cancels.", 11.5, c_dim()));
        });
    }

    pub fn view_focus(&mut self, ui: &mut Ui) {
        let now = now_ms();
        if self.st.session.is_some() {
            self.focus_stage(ui, now);
            return;
        }

        widgets::scroll(ui, |ui| {
            let full_w = ui.available_width();
            let col_w = full_w.min(760.0);
            let side = ((full_w - col_w) * 0.5).max(0.0);
            ui.horizontal_top(|ui| {
                ui.spacing_mut().item_spacing.x = 0.0;
                ui.add_space(side);
                ui.vertical(|ui| {
                    ui.set_width(col_w);
                    self.focus_home(ui, now);
                });
            });
        });
    }

    /// Single-column phone-style Focus home, capped at 760px wide.
    fn focus_home(&mut self, ui: &mut Ui, now: i64) {
        widgets::page_header_full(
            ui,
            Some("Focus"),
            "Decide now. Then just start.",
            "Pick a mode, hold the ring, and the guard keeps the web out.",
        );
            let mut goto: Option<View> = None;
            let today_min = self.st.today_minutes(now);
            let goal_min = self.st.settings.goal_min.max(1);
            let frac = (today_min as f32 / goal_min as f32).clamp(0.0, 1.0);
            let streak = self.st.streak(now);

            // ---------- Daily target meter
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 8.0;
                    widgets::tile(ui, "target", c_accent(), 24.0);
                    ui.label(kicker("Daily target"));
                    widgets::right(ui, |ui| {
                        if link_button(ui, "Open plan", c_accent()) {
                            goto = Some(View::Plan);
                        }
                    });
                });
                ui.add_space(6.0);
                ui.label(strong(
                    &format!("{} of {}", fmt_hm(today_min), fmt_hm(goal_min)),
                    26.0,
                    c_text(),
                ));
                ui.add_space(8.0);
                widgets::thin_bar(ui, frac, c_accent(), 6.0);
                ui.add_space(8.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = 10.0;
                    let streak_col = if streak > 0 { AMBER } else { c_dim() };
                    ui.label(label(&format!("{streak} day streak"), 11.5, streak_col));
                    ui.label(label("·", 11.5, c_dim()));
                    let hint = if today_min >= goal_min {
                        "Goal cleared. Hold the ring to go further.".to_string()
                    } else {
                        format!(
                            "{} left. Hold the ring below to start.",
                            fmt_hm(goal_min - today_min)
                        )
                    };
                    ui.label(label(&hint, 11.5, c_muted()));
                });
            });
            ui.add_space(12.0);

            // ---------- Setup
            let mut start_click: Option<i64> = None;
            widgets::card(ui, |ui| {
                let modes = ["Timed", "Pomodoro", "Stopwatch"];
                let selected = match self.focus_tab.as_str() {
                    "pomo" => 1,
                    "stop" => 2,
                    _ => 0,
                };
                let accent = match selected {
                    1 => VIOLET,
                    2 => TEAL,
                    _ => c_accent(),
                };
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 8.0;
                    widgets::tile(ui, "focus", accent, 24.0);
                    ui.label(kicker("Choose a mode"));
                    widgets::right(ui, |ui| {
                        ui.label(label("Hold to start when ready", 11.0, c_dim()));
                    });
                });
                ui.add_space(6.0);
                if let Some(i) = widgets::segmented(ui, &modes, selected, accent) {
                    if i != selected {
                        let id = match i {
                            1 => "pomo",
                            2 => "stop",
                            _ => "timer",
                        };
                        self.focus_tab = id.to_string();
                        self.st.ui.last_mode = id.to_string();
                        self.save();
                    }
                }
                ui.add_space(14.0);
                self.focus_fields(ui);
                ui.add_space(14.0);
                ui.vertical_centered(|ui| {
                    ui.label(kicker("Ready when you are"));
                });
                ui.add_space(2.0);
                self.focus_hold_ring(ui, &mut start_click);
            });
            if start_click.is_some() {
                let mode = self.focus_tab.clone();
                let now2 = now_ms();
                let label_txt = self.label_input.trim().to_string();
                let picked: Vec<String> = self
                    .pick_tasks
                    .iter()
                    .filter(|id| self.st.tasks.iter().any(|t| &t.id == *id && !t.done))
                    .cloned()
                    .collect();
                let ok = match mode.as_str() {
                    "pomo" => self.st.start_session(
                        "pomo",
                        self.st.ui.last_pomo_min,
                        self.st.ui.last_break_min,
                        self.st.ui.last_rounds,
                        &label_txt,
                        picked,
                        now2,
                    ),
                    "stop" => self.st.start_session("stop", 25, 5, 1, &label_txt, picked, now2),
                    _ => self.st.start_session("timer", self.st.ui.last_min, 5, 1, &label_txt, picked, now2),
                };
                if ok {
                    self.st.ui.last_mode = mode;
                    self.hold_start = None;
                    self.save();
                    crate::audio::session(crate::audio::Session::Start);
                    self.toast("Focus started. The guard is up.");
                }
            }
            ui.add_space(12.0);

            // ---------- Room: hold mode and soundscape
            widgets::card(ui, |ui| {
                section_head(ui, "moon", VIOLET, "Room", Some("hold & sound"));
                ui.add_space(10.0);
                let hold_room = self.st.settings.focus_hold == "room";
                ui.horizontal(|ui| {
                    ui.label(strong("Hold mode", 12.5, c_text()));
                    widgets::right(ui, |ui| {
                        ui.label(label(
                            if hold_room { "a longer 1.4s hold" } else { "a 0.9s hold" },
                            11.0,
                            c_dim(),
                        ));
                    });
                });
                ui.add_space(6.0);
                if let Some(i) = widgets::segmented(
                    ui,
                    &["Gentle", "Room"],
                    if hold_room { 1 } else { 0 },
                    c_accent(),
                ) {
                    let next = if i == 1 { "room" } else { "gentle" };
                    if self.st.settings.focus_hold != next {
                        self.st.settings.focus_hold = next.to_string();
                        self.save();
                    }
                }
                ui.add_space(14.0);
                let sound = self.st.settings.soundscape.clone();
                let sound_idx = match sound.as_str() {
                    "brown" => 1,
                    "rain" => 2,
                    _ => 0,
                };
                ui.horizontal(|ui| {
                    ui.label(strong("Soundscape", 12.5, c_text()));
                    widgets::right(ui, |ui| {
                        ui.label(label(
                            match sound_idx {
                                1 => "brown noise",
                                2 => "rain",
                                _ => "silent",
                            },
                            11.0,
                            c_dim(),
                        ));
                    });
                });
                ui.add_space(6.0);
                if let Some(i) =
                    widgets::segmented(ui, &["Off", "Brown", "Rain"], sound_idx, c_accent())
                {
                    let next = match i {
                        1 => "brown",
                        2 => "rain",
                        _ => "off",
                    };
                    if self.st.settings.soundscape != next {
                        self.st.settings.soundscape = next.to_string();
                        self.save();
                    }
                }
                ui.add_space(8.0);
                ui.label(label(
                    "Sound plays during focus when sound is on.",
                    11.0,
                    c_dim(),
                ));
            });
            ui.add_space(12.0);

            // ---------- The deal
            {
                let st = &self.st;
                widgets::card(ui, |ui| {
                        let active_sites = st.sites.values().filter(|s| s.on).count();
                        let guard_ok = st.settings.guard_on;
                        let status_col = if !guard_ok || st.settings.blackout || active_sites == 0 {
                            AMBER
                        } else {
                            c_accent()
                        };
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 8.0;
                            widgets::tile(
                                ui,
                                if guard_ok { "shield-check" } else { "shield" },
                                status_col,
                                24.0,
                            );
                            ui.label(kicker("The deal"));
                            widgets::right(ui, |ui| {
                                if !guard_ok {
                                    widgets::badge(ui, "Guard off", AMBER);
                                } else if st.settings.blackout {
                                    widgets::badge(ui, "Blackout", AMBER);
                                } else if active_sites == 0 {
                                    widgets::badge(ui, "No sites", AMBER);
                                } else {
                                    widgets::badge(ui, "Guard on", c_accent());
                                }
                            });
                        });
                        ui.add_space(4.0);
                        ui.label(strong("When you start", 18.0, c_text()));
                        ui.add_space(2.0);
                        ui.label(label(
                            "Here is what closes the moment the session begins.",
                            11.5,
                            c_dim(),
                        ));
                        ui.add_space(4.0);

                        let listed = st.sites.len();
                        let mut rows: Vec<(
                            &'static str,
                            Color32,
                            String,
                            bool,
                            Option<(&'static str, View)>,
                        )> = Vec::new();
                        if !st.settings.guard_on {
                            rows.push((
                                "shield",
                                AMBER,
                                "The guard is switched off - nothing blocks in the browser.".into(),
                                true,
                                Some(("Turn it on", View::Settings)),
                            ));
                        } else if active_sites == 0 {
                            rows.push((
                                "globe",
                                AMBER,
                                "No sites on your list yet - nothing will block yet.".into(),
                                true,
                                Some(("Add some in Blocking", View::Blocking)),
                            ));
                        } else if st.settings.blackout {
                            rows.push((
                                "lock",
                                c_accent(),
                                format!(
                                    "Total blackout - every non-local site blocked, plus {} apps closed on start.",
                                    st.apps.len()
                                ),
                                false,
                                None,
                            ));
                        } else {
                            rows.push((
                                "globe",
                                c_accent(),
                                format!("{active_sites} of {listed} listed sites close while you focus."),
                                false,
                                None,
                            ));
                        }
                        if st.settings.block_apps && !st.apps.is_empty() {
                            rows.push((
                                "app",
                                VIOLET,
                                format!("Watchdog closes {} app(s) during focus.", st.apps.len()),
                                false,
                                None,
                            ));
                        }
                        if st.manual_until > now {
                            rows.push((
                                "clock",
                                AMBER,
                                "Manual site lock is up until it runs out.".into(),
                                false,
                                None,
                            ));
                        }
                        if guard_ok {
                            if let Some(name) = crate::views::active_block_name(st, now) {
                                rows.push((
                                    "plan",
                                    BLUE,
                                    format!("{name} is active right now - blocking is already up."),
                                    false,
                                    None,
                                ));
                            }
                        }
                        for (i, (icon, col, text, warn, action)) in rows.iter().enumerate() {
                            if i > 0 {
                                list_divider(ui);
                            }
                            if let Some((action_label, view)) = action {
                                if deal_row_action(ui, *icon, *col, text, *action_label) {
                                    goto = Some(*view);
                                }
                            } else {
                                deal_row(ui, *icon, *col, text, *warn);
                            }
                        }
                        list_divider(ui);
                        deal_foot(
                            ui,
                            "Runs through the local proxy on 127.0.0.1, system-wide - your record stays on this machine.",
                        );
                    });
                    ui.add_space(12.0);

                    let today_key = key_of_ms(now);
                    let mut recs: Vec<FocusRecord> = st
                        .sessions
                        .iter()
                        .filter(|r| r.day == today_key)
                        .cloned()
                        .collect();
                    recs.reverse();
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.spacing_mut().item_spacing.y = 2.0;
                                ui.label(kicker("Today so far"));
                                ui.label(strong(&format!("{} focused", fmt_hm(today_min)), 22.0, c_text()));
                            });
                            widgets::right(ui, |ui| {
                                if link_button(ui, "All ->", c_accent()) {
                                    goto = Some(View::Progress);
                                }
                            });
                        });
                        ui.add_space(2.0);
                        ui.label(kicker("Recent sessions"));
                        ui.add_space(4.0);
                        if recs.is_empty() {
                            ui.vertical_centered(|ui| {
                                ui.add_space(2.0);
                                widgets::tile(ui, "timer", c_dim(), 36.0);
                            });
                            empty(ui, "No sessions yet", "Your first hold-to-start begins the record.");
                        } else {
                            for (i, r) in recs.iter().take(6).enumerate() {
                                if i > 0 {
                                    list_divider(ui);
                                }
                                let mode_accent = match r.mode.as_str() {
                                    "pomo" => VIOLET,
                                    "stop" => TEAL,
                                    _ => c_accent(),
                                };
                                let accent = if r.ended_early { AMBER } else { mode_accent };
                                let icon = match r.mode.as_str() {
                                    "pomo" => "spark",
                                    "stop" => "clock",
                                    _ => "timer",
                                };
                                ui.horizontal(|ui| {
                                    ui.spacing_mut().item_spacing.x = 10.0;
                                    widgets::tile(ui, icon, accent, 28.0);
                                    ui.vertical(|ui| {
                                        ui.set_max_width((ui.available_width() - 74.0).max(80.0));
                                        ui.spacing_mut().item_spacing.y = 3.0;
                                        let title = if r.label.trim().is_empty() {
                                            mode_label(&r.mode).to_string()
                                        } else {
                                            r.label.clone()
                                        };
                                        ui.add(egui::Label::new(strong(&title, 12.5, c_text())).wrap());
                                        ui.horizontal(|ui| {
                                            ui.spacing_mut().item_spacing.x = 6.0;
                                            let t = chrono::DateTime::from_timestamp_millis(r.ended_at)
                                                .map(|d| d.with_timezone(&chrono::Local).format("%H:%M").to_string())
                                                .unwrap_or_default();
                                            ui.label(label(&t, 11.0, c_muted()));
                                            ui.label(label("·", 11.0, c_dim()));
                                            ui.label(label(mode_label(&r.mode), 11.0, c_muted()));
                                            if r.ended_early {
                                                widgets::badge(ui, "Early", AMBER);
                                            }
                                        });
                                    });
                                    widgets::right(ui, |ui| {
                                        ui.label(strong(&fmt_hm(r.sec / 60), 12.5, accent));
                                    });
                                });
                                let show_recall = self.recall_for.as_deref() == Some(r.id.as_str())
                                    || !r.recall.trim().is_empty()
                                    || recall_eligible(r.sec);
                                if show_recall {
                                    ui.add_space(2.0);
                                    ui.indent(("focus_recall", &r.id), |ui| {
                                        self.focus_recall_block(ui, r);
                                    });
                                }
                            }
                        }
                    });
            }
        if let Some(v) = goto {
            self.go(v);
        }
        ui.add_space(8.0);
    }

    fn focus_recall_block(&mut self, ui: &mut Ui, r: &FocusRecord) {
        let eligible = recall_eligible(r.sec);
        let editing = self.recall_for.as_deref() == Some(r.id.as_str());
        let existing = r.recall.trim().to_string();
        if editing {
            ui.add_space(4.0);
            ui.label(kicker("1-minute recall"));
            ui.add_space(3.0);
            let resp = widgets::text_input(
                ui,
                &mut self.recall_text,
                "Everything you remember, in your own words...",
            );
            let enter = resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
            ui.add_space(4.0);
            let mut save_clicked = false;
            let mut cancel_clicked = false;
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = 8.0;
                if widgets::primary(ui, "Save", true).clicked() {
                    save_clicked = true;
                }
                if widgets::ghost(ui, "Cancel").clicked() {
                    cancel_clicked = true;
                }
            });
            if enter || save_clicked {
                let text: String = self.recall_text.trim().chars().take(600).collect();
                if let Some(rec) = self.st.sessions.iter_mut().find(|rec| rec.id == r.id) {
                    rec.recall = text;
                }
                self.save();
                self.recall_for = None;
                self.recall_text.clear();
            } else if cancel_clicked {
                self.recall_for = None;
                self.recall_text.clear();
            }
        } else if !existing.is_empty() {
            ui.add_space(2.0);
            ui.add(
                egui::Label::new(label(&format!("\"{}\"", existing), 11.5, c_muted()).italics())
                    .wrap(),
            );
            if eligible && link_button(ui, "Edit recap", c_accent()) {
                self.recall_for = Some(r.id.clone());
                self.recall_text = r.recall.clone();
            }
        } else if eligible && link_button(ui, "Add recap", c_accent()) {
            self.recall_for = Some(r.id.clone());
            self.recall_text = r.recall.clone();
        }
    }

    fn focus_stage(&mut self, ui: &mut Ui, now: i64) {
        let Some(sess) = self.st.session.clone() else { return };
        let phase_break = sess.phase == "break";
        let paused = sess.paused_at > 0;
        let remaining = remaining_seconds(&sess, now);
        let live = live_seconds(&sess, now);
        let total = if sess.mode == "stop" {
            0
        } else {
            ((sess.planned_end - sess.started_at) / 1000).max(1)
        };
        let frac = if phase_break {
            let br = (sess.break_min * 60).max(1);
            1.0 - remaining as f32 / br as f32
        } else if sess.mode == "stop" {
            0.0
        } else {
            (live as f32 / total as f32).clamp(0.0, 1.0)
        };
        let accent = if phase_break { VIOLET } else { c_accent() };
        let ring_col = if paused {
            Color32::from_rgb(139, 149, 163)
        } else {
            accent
        };
        let clock_txt = if sess.mode == "stop" && !phase_break {
            fmt_clock_secs(live)
        } else {
            fmt_clock_secs(remaining)
        };
        let center_kicker = if phase_break {
            "Break".to_string()
        } else if paused {
            "Paused".to_string()
        } else if sess.mode == "pomo" {
            format!("Round {} / {}", sess.round, sess.rounds)
        } else if sess.mode == "stop" {
            "Elapsed".to_string()
        } else {
            "Remaining".to_string()
        };
        let sub_txt = if phase_break {
            "stand up · breathe · look far away".to_string()
        } else if paused {
            format!("{} banked · paused", fmt_duration(live))
        } else if sess.mode == "stop" {
            "counting up".to_string()
        } else {
            format!("{} elapsed of {}", fmt_duration(live), fmt_duration(total))
        };
        let guard_on = self.st.settings.guard_on;
        let sess_tasks: Vec<(String, bool)> = sess
            .task_ids
            .iter()
            .filter_map(|id| {
                self.st
                    .tasks
                    .iter()
                    .find(|t| &t.id == id)
                    .map(|t| (t.text.clone(), t.done))
            })
            .collect();
        // Read-only policy summary for the stage footer chips.
        let active_sites = self.st.sites.values().filter(|s| s.on).count();
        let blocked_txt = if !guard_on {
            "Guard off".to_string()
        } else if self.st.settings.blackout {
            "All sites".to_string()
        } else if active_sites > 0 {
            format!("{active_sites} site{}", if active_sites == 1 { "" } else { "s" })
        } else {
            "No sites listed".to_string()
        };
        let mut chips: Vec<(String, Color32)> = vec![(
            blocked_txt,
            if guard_on { c_accent() } else { AMBER },
        )];
        if guard_on && self.st.settings.blackout {
            chips.push(("Blackout".into(), AMBER));
        }
        if self.st.settings.block_apps && !self.st.apps.is_empty() {
            chips.push((format!("{} apps", self.st.apps.len()), VIOLET));
        }

        ui.vertical_centered(|ui| {
            ui.add_space(4.0);
            ui.label(kicker(if phase_break { "Step away" } else if paused { "Session held" } else { "Focus room" }));
            ui.add_space(2.0);
            ui.label(strong(
                if phase_break {
                    "Breathe. The guard stays up."
                } else if paused {
                    "Take your time."
                } else if sess.mode == "stop" {
                    "Deep work in progress."
                } else {
                    "Stay with it."
                },
                26.0,
                c_text(),
            ));
            ui.add_space(14.0);

            widgets::card_frame()
                .fill(c_card())
                .inner_margin(Margin::same(26))
                .show(ui, |ui| {
                    ui.set_width(ui.available_width().min(720.0));
                    ui.vertical_centered(|ui| {
                        // Header row inside the stage card
                        ui.horizontal(|ui| {
                            widgets::tile(
                                ui,
                                if phase_break {
                                    "moon"
                                } else if paused {
                                    "pause"
                                } else {
                                    "focus"
                                },
                                accent,
                                30.0,
                            );
                            ui.vertical(|ui| {
                                ui.spacing_mut().item_spacing.y = 1.0;
                                ui.label(kicker(if phase_break {
                                    "On break"
                                } else if paused {
                                    "Session held"
                                } else {
                                    "Session live"
                                }));
                                let mode_title = if phase_break {
                                    "Break".to_string()
                                } else if sess.mode == "pomo" {
                                    format!("Pomodoro · round {} of {}", sess.round, sess.rounds)
                                } else {
                                    mode_label(&sess.mode).to_string()
                                };
                                ui.label(strong(&mode_title, 13.5, c_text()));
                            });
                            widgets::right(ui, |ui| {
                                if guard_on {
                                    widgets::badge(ui, "Guard up", c_accent());
                                } else {
                                    widgets::badge(ui, "Guard off", AMBER);
                                }
                                if paused {
                                    widgets::badge(ui, "Paused", AMBER);
                                }
                            });
                        });
                        ui.add_space(8.0);

                        let (area, area_resp) = ui.allocate_exact_size(Vec2::splat(360.0), Sense::hover());
                        let painter = ui.painter_at(area);
                        let c = area.center();
                        let breath = widgets::pulse(ui, 0.18);
                        let shown = widgets::anim_to(ui, area_resp.id.with("frac"), frac, 0.6);

                        // Outer tick ring: calm, hairline ticks around the dial.
                        let ticks = 72usize;
                        for i in 0..ticks {
                            let a = -std::f32::consts::FRAC_PI_2
                                + i as f32 / ticks as f32 * std::f32::consts::TAU;
                            let dir = Vec2::new(a.cos(), a.sin());
                            let major = i % 6 == 0;
                            let r0 = 168.0;
                            let r1 = if major { 175.0 } else { 172.0 };
                            painter.line_segment(
                                [c + dir * r0, c + dir * r1],
                                Stroke::new(1.0, alpha(c_border_hi(), if major { 120 } else { 55 })),
                            );
                        }

                        // Quiet pulse ring: a thin hairline instead of a glow.
                        let pulse_r = 155.0 + 2.5 * breath;
                        let pulse_a = if paused || phase_break {
                            18.0
                        } else {
                            16.0 + 14.0 * breath
                        };
                        painter.circle_stroke(
                            c,
                            pulse_r,
                            Stroke::new(1.0, alpha(ring_col, pulse_a as u8)),
                        );
                        painter.circle_filled(c, 114.0, Color32::from_rgb(11, 13, 18));
                        painter.circle_stroke(
                            c,
                            114.0,
                            Stroke::new(1.0, alpha(c_border(), 190)),
                        );
                        widgets::ring_glow(&painter, c, 146.0, 9.0, shown, ring_col, 0.0);

                        painter.text(
                            Pos2::new(c.x, c.y - 56.0),
                            Align2::CENTER_CENTER,
                            center_kicker.to_uppercase(),
                            FontId::new(10.5, FontFamily::Monospace),
                            if paused { mix(c_muted(), accent, 0.3) } else { accent },
                        );
                        let clock_size = if clock_txt.len() >= 7 {
                            46.0
                        } else if clock_txt.len() >= 6 {
                            52.0
                        } else {
                            60.0
                        };
                        painter.text(
                            Pos2::new(c.x, c.y - 4.0),
                            Align2::CENTER_CENTER,
                            &clock_txt,
                            widgets::font_id(clock_size, true),
                            if paused { mix(c_text(), c_muted(), 0.35) } else { c_text() },
                        );
                        painter.text(
                            Pos2::new(c.x, c.y + 48.0),
                            Align2::CENTER_CENTER,
                            &sub_txt,
                            FontId::proportional(12.0),
                            c_muted(),
                        );

                        ui.add_space(4.0);
                        if !sess.label.trim().is_empty() {
                            ui.label(strong(&sess.label, 17.0, c_text()));
                        }
                        if sess.mode == "pomo" {
                            let n = sess.rounds.max(1);
                            let pip_w = 20.0;
                            let pip_gap = 6.0;
                            let total_w = n as f32 * pip_w + (n.saturating_sub(1)) as f32 * pip_gap;
                            ui.horizontal(|ui| {
                                ui.add_space(((ui.available_width() - total_w) / 2.0).max(0.0));
                                ui.spacing_mut().item_spacing.x = pip_gap;
                                for r in 1..=n {
                                    let done = r < sess.round || (r == sess.round && phase_break);
                                    let current = r == sess.round && !phase_break;
                                    let (rect, _) = ui.allocate_exact_size(Vec2::new(pip_w, 5.0), Sense::hover());
                                    ui.painter().rect_filled(
                                        rect,
                                        CornerRadius::same(3),
                                        if current {
                                            accent
                                        } else if done {
                                            alpha(accent, 130)
                                        } else {
                                            Color32::from_rgb(42, 49, 64)
                                        },
                                    );
                                }
                            });
                            ui.label(label(
                                &format!("Round {} of {}", sess.round, sess.rounds),
                                12.0,
                                c_muted(),
                            ));
                        }
                        ui.add_space(10.0);
                        if sess_tasks.is_empty() {
                            ui.add(
                                egui::Label::new(
                                    label(
                                        "\"The quality of your day is decided in the first hour you defend.\"",
                                        13.5,
                                        c_muted(),
                                    )
                                    .italics(),
                                )
                                .halign(Align::Center)
                                .wrap(),
                            );
                        } else {
                            ui.label(kicker(if phase_break { "Next up" } else { "In this room" }));
                            ui.add_space(4.0);
                            let gap = 8.0;
                            let widths: Vec<f32> = sess_tasks
                                .iter()
                                .map(|(t, _)| {
                                    ui.painter()
                                        .layout_no_wrap(
                                            t.clone(),
                                            FontId::proportional(12.0),
                                            c_text(),
                                        )
                                        .size()
                                        .x
                                        + 34.5
                                })
                                .collect();
                            let total_w: f32 = widths.iter().sum::<f32>()
                                + gap * (sess_tasks.len().saturating_sub(1)) as f32;
                            if total_w <= ui.available_width() - 16.0 {
                                ui.horizontal(|ui| {
                                    ui.add_space(((ui.available_width() - total_w) / 2.0).max(0.0));
                                    ui.spacing_mut().item_spacing.x = gap;
                                    for (text, done) in &sess_tasks {
                                        stage_task_pill(ui, text, *done, accent);
                                    }
                                });
                            } else {
                                ui.horizontal_wrapped(|ui| {
                                    ui.spacing_mut().item_spacing = Vec2::new(8.0, 8.0);
                                    for (text, done) in &sess_tasks {
                                        stage_task_pill(ui, text, *done, accent);
                                    }
                                });
                            }
                        }

                        ui.add_space(14.0);
                        widgets::hline(ui);
                        ui.add_space(6.0);

                        let main_txt = if phase_break {
                            "Skip break"
                        } else if paused {
                            "Resume"
                        } else {
                            "Pause"
                        };
                        let main_bold = phase_break || paused;
                        let main_pad = if main_bold { 36.0 } else { 30.0 };
                        let main_w = ui
                            .painter()
                            .layout_no_wrap(main_txt.to_owned(), widgets::font_id(13.0, main_bold), c_text())
                            .size()
                            .x
                            + main_pad;
                        let end_w = ui
                            .painter()
                            .layout_no_wrap("End session".to_owned(), widgets::font_id(13.0, false), c_text())
                            .size()
                            .x
                            + 30.0;
                        let btn_gap = 10.0;
                        let total_w = (main_w + end_w + btn_gap).min(ui.available_width());
                        let mut action: Option<&str> = None;
                        ui.horizontal(|ui| {
                            ui.add_space(((ui.available_width() - total_w) / 2.0).max(0.0));
                            ui.spacing_mut().item_spacing.x = btn_gap;
                            if phase_break {
                                if widgets::primary(ui, "Skip break", true).clicked() {
                                    action = Some("skip");
                                }
                            } else if paused {
                                if widgets::primary(ui, "Resume", true).clicked() {
                                    action = Some("resume");
                                }
                            } else if widgets::ghost(ui, "Pause").clicked() {
                                action = Some("pause");
                            }
                            if widgets::danger(ui, "End session").clicked() {
                                action = Some("end");
                            }
                        });

                        ui.add_space(8.0);
                        let chip_gap = 6.0;
                        let total_chip: f32 = chips.iter().map(|(t, _)| badge_width(ui, t)).sum::<f32>()
                            + chip_gap * (chips.len().saturating_sub(1)) as f32;
                        ui.horizontal(|ui| {
                            ui.add_space(((ui.available_width() - total_chip) / 2.0).max(0.0));
                            ui.spacing_mut().item_spacing.x = chip_gap;
                            for (text, col) in &chips {
                                widgets::badge(ui, text, *col);
                            }
                        });
                        if phase_break {
                            ui.add_space(6.0);
                            ui.label(label(
                                &format!(
                                    "Break {} min · auto-starts round {}",
                                    sess.break_min,
                                    (sess.round + 1).min(sess.rounds)
                                ),
                                11.0,
                                c_dim(),
                            ));
                        }

                        match action {
                            Some("pause") => {
                                if self.st.pause_session(now_ms()) {
                                    self.save();
                                }
                            }
                            Some("resume") => {
                                if self.st.resume_session(now_ms()) {
                                    self.save();
                                }
                            }
                            Some("skip") => {
                                if self.st.skip_break(now_ms()) {
                                    self.save();
                                    self.toast("Back to focus.");
                                }
                            }
                            Some("end") => {
                                let now_end = now_ms();
                                if let Some(out) = self.st.end_session(now_end) {
                                    self.save();
                                    if out.discarded {
                                        self.toast("Session discarded - under 20 seconds.");
                                    } else if let Some(rec) = out.record {
                                        self.toast(format!("Session logged - {}.", fmt_hm(rec.sec / 60)));
                                    }
                                }
                            }
                            _ => {}
                        }
                    });
                });
            ui.add_space(12.0);
            ui.label(label("The countdown follows the wall clock, so it stays right even if the window sleeps.", 11.5, c_dim()));
        });
    }
}

//! Focus room: pick a mode, hold to start, and the live session stage.

use std::time::{Duration, Instant};

use eframe::egui::{self, Align2, Color32, CornerRadius, FontId, Margin, Pos2, Sense, Ui, Vec2};
use lockin_core::*;

use crate::app::{mode_label, App, View};
use crate::theme::*;
use crate::views::{column, dot, empty, field};
use crate::widgets;

fn stepper_row(ui: &mut Ui, label_txt: &str, value: i64, unit: &str, minus: bool, plus: bool) -> (bool, bool) {
    let mut m = false;
    let mut p = false;
    ui.horizontal(|ui| {
        ui.label(label(label_txt, 12.0, MUTED));
        widgets::right(ui, |ui| {
            if widgets::step_button(ui, "−", minus).clicked() && minus {
                m = true;
            }
            ui.label(strong(&format!("{value}"), 17.0, LIME));
            ui.label(label(unit, 11.5, MUTED));
            if widgets::step_button(ui, "+", plus).clicked() && plus {
                p = true;
            }
        });
    });
    (m, p)
}

impl App {
    pub fn view_focus(&mut self, ui: &mut Ui) {
        let now = now_ms();
        if self.st.session.is_some() {
            self.focus_stage(ui, now);
            return;
        }

        widgets::scroll(ui, |ui| {
            widgets::page_header(
                ui,
                "Decide now. Then just start.",
                "Pick a mode, hold the ring, and let the guard keep the web out of the way.",
            );
            let avail = ui.available_width();
            let gap = 16.0;
            let left_w = ((avail - gap) * 0.56).max(380.0);
            let right_w = (avail - gap - left_w).max(280.0);

            ui.horizontal_top(|ui| {
                ui.spacing_mut().item_spacing.x = gap;
                // ---------- Setup
                column(ui, left_w, |ui| {
                    let tab = self.focus_tab.clone();
                    let mut start_click: Option<i64> = None;
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            for (id, title) in [("timer", "Timer"), ("pomo", "Pomodoro"), ("stop", "Stopwatch")] {
                                if widgets::toggle_chip(ui, title, tab == id, LIME).clicked() && tab != id {
                                    self.focus_tab = id.to_string();
                                    self.st.ui.last_mode = id.to_string();
                                    self.save();
                                }
                            }
                        });
                        ui.add_space(10.0);

                        match self.focus_tab.as_str() {
                            "pomo" => {
                                ui.label(kicker("Focus length"));
                                ui.horizontal(|ui| {
                                    for m in [25_i64, 50, 45, 30, 15] {
                                        if widgets::small_chip(ui, &format!("{m}m"), self.st.ui.last_pomo_min == m).clicked() {
                                            self.st.ui.last_pomo_min = m;
                                            self.save();
                                        }
                                    }
                                });
                                ui.add_space(6.0);
                                let (m, p) = stepper_row(ui, "Minutes per round", self.st.ui.last_pomo_min, "min", true, true);
                                if m {
                                    self.st.ui.last_pomo_min = (self.st.ui.last_pomo_min - 5).clamp(5, 120);
                                    self.save();
                                }
                                if p {
                                    self.st.ui.last_pomo_min = (self.st.ui.last_pomo_min + 5).clamp(5, 120);
                                    self.save();
                                }
                                ui.add_space(2.0);
                                let (m, p) = stepper_row(ui, "Rounds", self.st.ui.last_rounds, "rounds", true, true);
                                if m {
                                    self.st.ui.last_rounds = (self.st.ui.last_rounds - 1).clamp(1, 10);
                                    self.save();
                                }
                                if p {
                                    self.st.ui.last_rounds = (self.st.ui.last_rounds + 1).clamp(1, 10);
                                    self.save();
                                }
                                ui.add_space(2.0);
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
                                widgets::panel(ui, R_MD, Margin::same(14), CARD_HI, |ui| {
                                    ui.label(strong("No timer.", 14.0, TEXT));
                                    ui.label(label(
                                        "The stopwatch counts up and keeps blocking up until you end it. Great for open-ended deep work.",
                                        12.5,
                                        MUTED,
                                    ));
                                });
                            }
                            _ => {
                                ui.label(kicker("Length"));
                                ui.horizontal(|ui| {
                                    for m in [25_i64, 45, 60, 90, 120] {
                                        if widgets::small_chip(ui, &format!("{m}m"), self.st.ui.last_min == m).clicked() {
                                            self.st.ui.last_min = m;
                                            self.save();
                                        }
                                    }
                                });
                                ui.add_space(6.0);
                                ui.horizontal(|ui| {
                                    let (area, _) = ui.allocate_exact_size(Vec2::new(160.0, 62.0), Sense::hover());
                                    let p = ui.painter_at(area);
                                    p.text(
                                        Pos2::new(area.left(), area.top() + 2.0),
                                        Align2::LEFT_TOP,
                                        format!("{}", self.st.ui.last_min),
                                        FontId::proportional(46.0),
                                        LIME,
                                    );
                                    p.text(
                                        Pos2::new(area.left() + 2.0, area.bottom() - 4.0),
                                        Align2::LEFT_BOTTOM,
                                        "minutes",
                                        FontId::proportional(12.0),
                                        MUTED,
                                    );
                                    ui.vertical(|ui| {
                                        ui.add_space(4.0);
                                        if widgets::small_chip(ui, "+ 5 min", false).clicked() {
                                            self.st.ui.last_min = (self.st.ui.last_min + 5).clamp(5, 240);
                                            self.save();
                                        }
                                        if widgets::small_chip(ui, "− 5 min", false).clicked() {
                                            self.st.ui.last_min = (self.st.ui.last_min - 5).clamp(5, 240);
                                            self.save();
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
                                });
                            }
                        }

                        ui.add_space(10.0);
                        widgets::hline(ui);
                        field(ui, "What is this session for? (optional)", |ui| {
                            let _ = widgets::text_input(ui, &mut self.label_input, "e.g. Thermodynamics mock");
                        });
                        ui.add_space(6.0);

                        // Tasks in the room
                        let open_tasks: Vec<Task> = self.st.tasks.iter().filter(|t| !t.done).cloned().collect();
                        ui.horizontal(|ui| {
                            ui.label(label("Tasks in the room", 11.5, MUTED));
                            ui.label(label(&format!("{} picked", self.pick_tasks.len()), 11.5, DIM));
                        });
                        if open_tasks.is_empty() {
                            ui.horizontal(|ui| {
                                ui.label(label("No open tasks.", 12.0, MUTED));
                                if ui
                                    .add(egui::Button::new(egui::RichText::new("Add one on Today").size(12.0).color(LIME)).frame(false))
                                    .clicked()
                                {
                                    self.go(View::Today);
                                }
                            });
                        } else {
                            ui.horizontal_wrapped(|ui| {
                                for t in &open_tasks {
                                    let picked = self.pick_tasks.contains(&t.id);
                                    if widgets::small_chip(ui, &t.text, picked).clicked() {
                                        if picked {
                                            self.pick_tasks.retain(|x| x != &t.id);
                                        } else {
                                            self.pick_tasks.push(t.id.clone());
                                        }
                                    }
                                }
                            });
                        }

                        ui.add_space(14.0);
                        // Hold-to-start button
                        let enabled = true;
                        let (rect, resp) = ui.allocate_exact_size(
                            Vec2::new(ui.available_width().min(360.0), 54.0),
                            Sense::click_and_drag(),
                        );
                        let down = enabled && resp.is_pointer_button_down_on();
                        let mut progress = 0.0_f32;
                        if down {
                            let start = *self.hold_start.get_or_insert_with(Instant::now);
                            let e = start.elapsed();
                            progress = (e.as_secs_f32() / 0.7).clamp(0.0, 1.0);
                            if progress >= 1.0 {
                                start_click = Some(1);
                                self.hold_start = None;
                            } else {
                                ui.ctx().request_repaint_after(Duration::from_millis(16));
                            }
                        } else {
                            self.hold_start = None;
                        }
                        let hov = widgets::anim_to(ui, resp.id.with("h"), if resp.hovered() { 1.0 } else { 0.0 }, 0.14);
                        let press = widgets::anim_to(ui, resp.id.with("p"), if down { 1.0 } else { 0.0 }, 0.09);
                        let breath = widgets::pulse(ui, 0.35);
                        let r = egui::Rect::from_center_size(rect.center(), rect.size() * (1.0 - 0.022 * press));
                        let p = ui.painter_at(rect);
                        // Soft lime halo under the pill, blooming on hover and hold.
                        widgets::radial_glow(
                            &p,
                            r.center(),
                            r.width() * 0.55,
                            r.height() * 1.15,
                            LIME,
                            0.13 + 0.12 * hov + 0.20 * progress + 0.04 * breath,
                        );
                        p.add(widgets::blurred_rect(
                            r.expand(1.0).translate(Vec2::new(0.0, 4.0)),
                            14,
                            alpha(LIME, (72.0 + 50.0 * hov + 60.0 * progress) as u8),
                            18.0,
                        ));
                        if progress > 0.0 {
                            p.rect_filled(r, CornerRadius::same(14), alpha(LIME, 60));
                            let mut fill = r;
                            fill.set_width(r.width() * progress);
                            p.rect_filled(fill, CornerRadius::same(14), alpha(LIME, 150));
                        } else {
                            p.rect_filled(r, CornerRadius::same(14), mix(LIME, LIME2, hov));
                        }
                        let text_col = if down { LIME2 } else { INK };
                        p.text(
                            r.center(),
                            Align2::CENTER_CENTER,
                            if progress > 0.02 { "Keep holding…" } else { "Hold to start" },
                            widgets::font_id(14.5, true),
                            text_col,
                        );
                        if resp.hovered() {
                            ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                        }
                        ui.label(label("Press and hold for a beat. Letting go early cancels.", 11.5, DIM));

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
                    });
                });

                // ---------- Right column
                column(ui, right_w, |ui| {
                    let st = &self.st;
                    widgets::card(ui, |ui| {
                        ui.label(kicker("The deal"));
                        ui.label(strong("When you start", 17.0, TEXT));
                        ui.add_space(6.0);
                        let mut row = |icon_col: Color32, text: String, warn: bool| {
                            ui.horizontal(|ui| {
                                dot(ui, icon_col, 12.0);
                                ui.label(label(&text, 12.5, if warn { AMBER } else { MUTED }));
                            });
                        };
                        let listed = st.sites.len();
                        let active_sites = st.sites.values().filter(|s| s.on).count();
                        if !st.settings.guard_on {
                            row(AMBER, "The guard is switched off — nothing blocks in the browser. Turn it on in Settings.".into(), true);
                        } else if active_sites == 0 {
                            row(AMBER, "No sites on your list yet — add some in Blocking.".into(), true);
                        } else if st.settings.blackout {
                            row(LIME, format!("Total blackout — every non-local site blocked, plus {} apps closed on start.", st.apps.len()), false);
                        } else {
                            row(LIME, format!("{active_sites} of {listed} listed sites close while you focus."), false);
                        }
                        if st.settings.block_apps && !st.apps.is_empty() {
                            row(VIOLET, format!("Watchdog closes {} app(s) during focus.", st.apps.len()), false);
                        }
                        if st.manual_until > now {
                            row(AMBER, "Manual site lock is up until it runs out.".into(), false);
                        }
                        ui.add_space(4.0);
                        ui.label(label(
                            "Your record stays on this machine. The guard, tray and shortcuts are all live in this build.",
                            11.5,
                            DIM,
                        ));
                    });
                    ui.add_space(12.0);

                    let today_min = self.st.today_minutes(now);
                    let today_key = key_of_ms(now);
                    let mut recs: Vec<FocusRecord> = self
                        .st
                        .sessions
                        .iter()
                        .filter(|r| r.day == today_key)
                        .cloned()
                        .collect();
                    recs.reverse();
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(kicker("Today so far"));
                            widgets::right(ui, |ui| {
                                ui.label(strong(&format!("{} focused", fmt_hm(today_min)), 13.0, LIME));
                            });
                        });
                        ui.label(strong("Recent sessions", 17.0, TEXT));
                        ui.add_space(4.0);
                        if recs.is_empty() {
                            empty(ui, "No sessions yet", "Your first hold-to-start begins the record.");
                        } else {
                            for r in recs.iter().take(6) {
                                ui.horizontal(|ui| {
                                    dot(ui, if r.ended_early { AMBER } else { LIME }, 10.0);
                                    ui.label(strong(&fmt_hm(r.sec / 60), 12.5, TEXT));
                                    let title = if r.label.trim().is_empty() {
                                        mode_label(&r.mode).to_string()
                                    } else {
                                        r.label.clone()
                                    };
                                    ui.label(label(&title, 12.0, MUTED));
                                    widgets::right(ui, |ui| {
                                        let t = chrono::DateTime::from_timestamp_millis(r.ended_at)
                                            .map(|d| d.with_timezone(&chrono::Local).format("%H:%M").to_string())
                                            .unwrap_or_default();
                                        ui.label(label(&t, 11.0, DIM));
                                    });
                                });
                            }
                        }
                    });
                });
            });
            ui.add_space(8.0);
        });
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
        let accent = if phase_break { VIOLET } else { LIME };
        let headline = if phase_break {
            "Break".to_string()
        } else if paused {
            "Paused".to_string()
        } else if sess.mode == "stop" {
            fmt_clock_secs(live)
        } else {
            fmt_clock_secs(remaining)
        };

        let avail_w = ui.available_width();
        ui.vertical_centered(|ui| {
            let _ = avail_w;
            ui.add_space(4.0);
            ui.label(kicker(if phase_break { "Step away" } else if paused { "Session held" } else { "Focus room" }));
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
                TEXT,
            ));
            ui.add_space(14.0);

            widgets::card_frame()
                .fill(CARD)
                .inner_margin(Margin::same(28))
                .show(ui, |ui| {
                    ui.set_width(ui.available_width().min(620.0));
                    ui.vertical_centered(|ui| {
                        let (area, area_resp) = ui.allocate_exact_size(Vec2::splat(290.0), Sense::hover());
                        let painter = ui.painter_at(area);
                        let c = area.center();
                        let breath = widgets::pulse(ui, 0.18);
                        let shown = widgets::anim_to(ui, area_resp.id.with("frac"), frac, 0.6);
                        let halo = if paused { 0.25 } else { 0.55 + 0.35 * breath };
                        widgets::radial_glow(
                            &painter,
                            c,
                            165.0 + 8.0 * breath,
                            165.0 + 8.0 * breath,
                            accent,
                            0.10 + 0.05 * breath + if phase_break { 0.0 } else { 0.06 },
                        );
                        widgets::ring_glow(&painter, c, 122.0, 14.0, shown, accent, halo);
                        // Inner disc with a soft top sheen.
                        painter.circle_filled(c, 86.0, Color32::from_rgb(12, 14, 19));
                        painter.add(widgets::blurred_rect(
                            area,
                            128,
                            alpha(accent, (0.06 * (0.6 + 0.4 * breath) * 255.0) as u8),
                            60.0,
                        ));
                        painter.text(
                            Pos2::new(c.x, c.y - 16.0),
                            Align2::CENTER_CENTER,
                            &headline,
                            widgets::font_id(if sess.mode == "stop" || phase_break || paused { 44.0 } else { 50.0 }, true),
                            TEXT,
                        );
                        let sub_txt = if phase_break {
                            format!("{} until focus resumes", fmt_clock_secs(remaining))
                        } else if paused {
                            format!("{} banked · paused", fmt_duration(live))
                        } else if sess.mode == "stop" {
                            "counting up".to_string()
                        } else {
                            format!("{} elapsed of {}", fmt_duration(live), fmt_duration(total))
                        };
                        painter.text(
                            Pos2::new(c.x, c.y + 30.0),
                            Align2::CENTER_CENTER,
                            sub_txt,
                            FontId::proportional(12.5),
                            MUTED,
                        );
                        painter.text(
                            Pos2::new(c.x, c.y + 58.0),
                            Align2::CENTER_CENTER,
                            if phase_break { "break" } else { mode_label(&sess.mode) },
                            FontId::proportional(11.5),
                            accent,
                        );

                        ui.add_space(8.0);
                        if !sess.label.trim().is_empty() {
                            ui.label(strong(&sess.label, 16.0, TEXT));
                        }
                        if sess.mode == "pomo" {
                            ui.horizontal(|ui| {
                                ui.add_space((ui.available_width() / 2.0 - 60.0).max(0.0));
                                for r in 1..=sess.rounds.max(1) {
                                    let done = r < sess.round || (r == sess.round && phase_break);
                                    let current = r == sess.round && !phase_break;
                                    let (rect, _) = ui.allocate_exact_size(Vec2::splat(10.0), Sense::hover());
                                    ui.painter().circle_filled(
                                        rect.center(),
                                        5.0,
                                        if current {
                                            accent
                                        } else if done {
                                            alpha(accent, 120)
                                        } else {
                                            Color32::from_rgb(42, 49, 64)
                                        },
                                    );
                                }
                            });
                            ui.label(label(
                                &format!("Round {} of {}", sess.round, sess.rounds),
                                12.0,
                                MUTED,
                            ));
                        }
                        if !sess.task_ids.is_empty() {
                            ui.add_space(4.0);
                            ui.horizontal_wrapped(|ui| {
                                for id in &sess.task_ids {
                                    if let Some(t) = self.st.tasks.iter().find(|t| &t.id == id) {
                                        ui.label(label(&format!("· {}", t.text), 12.0, MUTED));
                                    }
                                }
                            });
                        }
                        ui.add_space(14.0);
                        let mut action: Option<&str> = None;
                        ui.horizontal(|ui| {
                            let total_w = 400.0_f32.min(ui.available_width());
                            ui.add_space(((ui.available_width() - total_w) / 2.0).max(0.0));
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
                                        self.toast("Session discarded — under 20 seconds.");
                                    } else if let Some(rec) = out.record {
                                        self.toast(format!("Session logged — {}.", fmt_hm(rec.sec / 60)));
                                    }
                                }
                            }
                            _ => {}
                        }
                    });
                });
            ui.add_space(12.0);
            ui.label(label("The countdown follows the wall clock, so it stays right even if the window sleeps.", 11.5, DIM));
        });
    }
}

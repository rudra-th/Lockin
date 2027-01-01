//! Today: the focus ring, what's on the plan, tasks and momentum.

use eframe::egui::{self, Color32, CornerRadius, Pos2, Sense, Ui, Vec2};
use chrono::{Datelike, Timelike};
use lockin_core::*;

use crate::app::{App, View};
use crate::theme::*;
use crate::views::{column, dot, empty, pill};
use crate::widgets;

fn greeting(now_ms: i64, name: &str) -> String {
    let hour = chrono::DateTime::from_timestamp_millis(now_ms)
        .map(|dt| dt.with_timezone(&chrono::Local).hour())
        .unwrap_or(9);
    let part = if hour < 5 {
        "Still up"
    } else if hour < 12 {
        "Good morning"
    } else if hour < 17 {
        "Good afternoon"
    } else {
        "Good evening"
    };
    if name.trim().is_empty() {
        format!("{part}. Ready when you are.")
    } else {
        format!("{part}, {}.", name.trim())
    }
}

impl App {
    pub fn view_today(&mut self, ui: &mut Ui) {
        let now = now_ms();
        let today = today_date();
        let st = &self.st;

        widgets::scroll(ui, |ui| {
            let title = greeting(now, &self.st.profile.name);
            let mut sub = long_date(today);
            if let Some(days) = days_until(&self.st.profile.exam_date) {
                let exam = if self.st.profile.exam.trim().is_empty() {
                    "Exam".to_string()
                } else {
                    self.st.profile.exam.clone()
                };
                if days > 1 {
                    sub = format!("{sub} · {days} days until {exam}");
                } else if days == 1 {
                    sub = format!("{sub} · {exam} is tomorrow");
                } else if days == 0 {
                    sub = format!("{sub} · {exam} is today");
                }
            }
            widgets::page_header(ui, &title, &sub);

            let avail = ui.available_width();
            let gap = 16.0;
            let left_w = ((avail - gap) * 0.52).max(360.0);
            let right_w = (avail - gap - left_w).max(280.0);

            let mut hero_focus = false;
            let mut hero_plan = false;
            ui.horizontal_top(|ui| {
                ui.spacing_mut().item_spacing.x = gap;
                // ----- Hero: focus ring
                column(ui, left_w, |ui| {
                    let st = &self.st;
                    let goal_min = st.settings.goal_min.max(1);
                    let today_min = st.today_minutes(now);
                    let frac = (today_min as f32 / goal_min as f32).clamp(0.0, 1.0);
                    let streak = st.streak(now);
                    let session = st.session.as_ref();

                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(kicker("Focus today"));
                            if session.is_some() {
                                widgets::right(ui, |ui| {
                                    widgets::live_dot(ui, LIME, true);
                                    pill(ui, "SESSION LIVE", LIME);
                                });
                            }
                        });
                        ui.add_space(6.0);
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 22.0;
                            let (area, area_resp) = ui.allocate_exact_size(Vec2::splat(168.0), Sense::hover());
                            let painter = ui.painter_at(area);
                            let center = area.center();
                            let shown = widgets::anim_to(ui, area_resp.id.with("fill"), frac, 0.7);
                            let breath = widgets::pulse(ui, 0.22);
                            widgets::radial_glow(
                                &painter,
                                center,
                                96.0,
                                96.0,
                                LIME,
                                0.10 + 0.05 * breath + 0.10 * shown,
                            );
                            widgets::ring_glow(
                                &painter,
                                center,
                                68.0,
                                12.0,
                                shown,
                                LIME,
                                0.55 + 0.35 * breath,
                            );
                            let pct = (frac * 100.0).round() as i64;
                            painter.text(
                                Pos2::new(center.x, center.y - 8.0),
                                egui::Align2::CENTER_CENTER,
                                format!("{pct}%"),
                                widgets::font_id(32.0, true),
                                TEXT,
                            );
                            painter.text(
                                Pos2::new(center.x, center.y + 20.0),
                                egui::Align2::CENTER_CENTER,
                                "of daily goal",
                                egui::FontId::proportional(11.0),
                                MUTED,
                            );
                            ui.vertical(|ui| {
                                ui.add_space(14.0);
                                ui.label(kicker("Focused"));
                                ui.label(strong(&fmt_hm(today_min), 32.0, TEXT));
                                ui.label(label(
                                    &format!("of {} goal", fmt_hm(goal_min)),
                                    12.5,
                                    MUTED,
                                ));
                                ui.add_space(10.0);
                                ui.horizontal(|ui| {
                                    if widgets::primary(ui, "Start focus", true).clicked() {
                                        hero_focus = true;
                                    }
                                    if widgets::ghost(ui, "Open plan").clicked() {
                                        hero_plan = true;
                                    }
                                });
                            });
                        });
                        ui.add_space(6.0);
                        widgets::hline(ui);
                        ui.horizontal(|ui| {
                            let left = goal_min - today_min;
                            let msg = if left <= 0 {
                                "Target cleared for today. Anything else is a bonus.".to_string()
                            } else {
                                format!("{} left to clear today's target.", fmt_hm(left))
                            };
                            ui.label(label(&msg, 12.5, MUTED));
                            widgets::right(ui, |ui| {
                                ui.label(strong(
                                    &format!("{} day streak", streak),
                                    12.0,
                                    if streak > 0 { LIME } else { DIM },
                                ));
                            });
                        });
                    });
                });

                // ----- Right: guard, next up, momentum
                column(ui, right_w, |ui| {
                    // Guard mini card
                    let st = &self.st;
                    let active = crate::views::guard_active(st, now);
                    let block = crate::views::active_block_name(st, now);
                    let (state_text, state_color) = if !st.settings.guard_on {
                        ("Switched off", MUTED)
                    } else if let Some(sess) = st.session.as_ref().filter(|s| s.phase == "focus" && s.paused_at == 0) {
                        let _ = sess;
                        ("Sites are locked — focus running", LIME)
                    } else if st.manual_until > now {
                        ("Manual lock is up", LIME)
                    } else if let Some(name) = block {
                        let _ = name;
                        ("A plan block is running", LIME)
                    } else if st.sites.is_empty() {
                        ("Standing by — no sites listed", MUTED)
                    } else {
                        ("Standing by", MUTED)
                    };
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(kicker("Guard"));
                            widgets::right(ui, |ui| {
                                let (rect, _) = ui.allocate_exact_size(Vec2::new(10.0, 10.0), Sense::hover());
                                ui.painter().circle_filled(
                                    rect.center(),
                                    4.0,
                                    if active { LIME } else { DIM },
                                );
                            });
                        });
                        ui.label(strong(state_text, 14.5, state_color));
                        ui.add_space(2.0);
                        let sites = st.sites.len();
                        let apps = st.apps.len();
                        ui.label(label(
                            &format!("{sites} sites · {apps} apps watched"),
                            12.0,
                            MUTED,
                        ));
                    });
                    ui.add_space(10.0);

                    // Next up
                    let now_dt = chrono::DateTime::from_timestamp_millis(now)
                        .map(|d| d.with_timezone(&chrono::Local).naive_local())
                        .unwrap_or_else(|| today.and_hms_opt(0, 0, 0).unwrap());
                    let next = occurrences_between(&st.schedules, now_dt, now_dt + chrono::Duration::days(8))
                        .into_iter()
                        .next();
                    widgets::card(ui, |ui| {
                        ui.label(kicker("Next up"));
                        match next {
                            Some(occ) => {
                                ui.label(strong(&occ.name, 15.0, TEXT));
                                let secs = (occ.start - now_dt).num_seconds().max(0);
                                let when = if secs < 3600 {
                                    format!("in {}", fmt_clock_secs(secs))
                                } else {
                                    format!("in {}", fmt_hm((secs + 30) / 60))
                                };
                                let same_day = occ.start.date() == today;
                                let day_txt = if same_day {
                                    String::new()
                                } else {
                                    format!("{} · ", weekday_short_sun0(occ.start.date().weekday().num_days_from_sunday() as u8))
                                };
                                ui.label(label(
                                    &format!(
                                        "{day_txt}{}–{} · {when}",
                                        occ.start.format("%H:%M"),
                                        occ.end.format("%H:%M")
                                    ),
                                    12.0,
                                    MUTED,
                                ));
                            }
                            None => {
                                ui.label(strong("Nothing scheduled", 14.5, TEXT));
                                ui.label(label("The week is open — lay it out in Plan.", 12.0, MUTED));
                            }
                        }
                    });
                    ui.add_space(10.0);

                    // Momentum bars
                    let days = st.last_days(now, 7);
                    let goal_sec = st.goal_seconds();
                    let max_sec = days
                        .iter()
                        .map(|(_, s)| *s)
                        .chain(std::iter::once(goal_sec))
                        .max()
                        .unwrap_or(1)
                        .max(1);
                    let today_key = key_of_ms(now);
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(kicker("Momentum"));
                            widgets::right(ui, |ui| {
                                ui.label(strong(&format!("{}d streak", st.streak(now)), 12.0, LIME));
                            });
                        });
                        ui.add_space(4.0);
                        let (rect, bars_resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 54.0), Sense::hover());
                        let painter = ui.painter_at(rect);
                        let n = days.len().max(1) as f32;
                        let slot = rect.width() / n;
                        let hover_pos = ui.ctx().pointer_hover_pos().filter(|p| rect.contains(*p));
                        for (i, (key, sec)) in days.iter().enumerate() {
                            let grow = widgets::anim_to(
                                ui,
                                bars_resp.id.with(i),
                                (*sec as f32 / max_sec as f32).clamp(0.0, 1.0),
                                0.55,
                            );
                            let h = (grow * 38.0).max(3.0);
                            let x = rect.left() + slot * i as f32 + slot * 0.5;
                            let met = *sec >= goal_sec;
                            let is_today = *key == today_key;
                            let color = if met {
                                LIME
                            } else if is_today {
                                AMBER
                            } else {
                                Color32::from_rgb(52, 60, 78)
                            };
                            let hot = hover_pos
                                .map(|p| (p.x - x).abs() < slot * 0.4)
                                .unwrap_or(false);
                            if met || hot {
                                widgets::radial_glow(
                                    &painter,
                                    Pos2::new(x, rect.bottom() - 16.0 - h / 2.0),
                                    18.0,
                                    h.max(10.0),
                                    color,
                                    if met { 0.20 } else { 0.12 },
                                );
                            }
                            let bar = egui::Rect::from_center_size(
                                Pos2::new(x, rect.bottom() - 16.0 - h / 2.0),
                                Vec2::new((slot * 0.46).min(18.0), h),
                            );
                            painter.rect_filled(bar, CornerRadius::same(4), if hot && !met { mix(color, TEXT, 0.25) } else { color });
                            let d = parse_date(key).map(|d| d.weekday().num_days_from_sunday() as u8).unwrap_or(0);
                            painter.text(
                                Pos2::new(x, rect.bottom() - 4.0),
                                egui::Align2::CENTER_CENTER,
                                weekday_min_sun0(d),
                                egui::FontId::proportional(9.5),
                                if is_today { TEXT } else { DIM },
                            );
                        }
                    });
                });
            });

            if hero_focus {
                self.go(View::Focus);
            }
            if hero_plan {
                self.go(View::Plan);
            }

            ui.add_space(16.0);

            // ----- Today's plan
            let today_key = key_of_ms(now);
            let _ = today_key;
            let occs = occurrences_on(&self.st.schedules, today);
            let mut go_plan = false;
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(kicker("Today's rhythm"));
                        ui.label(strong("The plan", 17.0, TEXT));
                    });
                    widgets::right(ui, |ui| {
                        if widgets::ghost(ui, "Open week").clicked() {
                            go_plan = true;
                        }
                    });
                });
                ui.add_space(6.0);
                if occs.is_empty() {
                    empty(ui, "No blocks today", "Paint your week once and it shows up here.");
                } else {
                    for occ in &occs {
                        let start_ms = occ
                            .start
                            .and_local_timezone(chrono::Local)
                            .single()
                            .map(|d| d.timestamp_millis())
                            .unwrap_or(now);
                        let end_ms = occ
                            .end
                            .and_local_timezone(chrono::Local)
                            .single()
                            .map(|d| d.timestamp_millis())
                            .unwrap_or(now);
                        let live = start_ms <= now && now < end_ms;
                        let past = now >= end_ms;
                        ui.horizontal(|ui| {
                            dot(ui, crate::theme::kind_color(&occ.kind), 12.0);
                            ui.add_space(2.0);
                            ui.label(strong(
                                &format!("{}–{}", occ.start.format("%H:%M"), occ.end.format("%H:%M")),
                                12.5,
                                if live { LIME } else if past { DIM } else { MUTED },
                            ));
                            ui.label(strong(&occ.name, 13.5, if past { MUTED } else { TEXT }));
                            ui.label(label(kind_label(&occ.kind), 11.0, DIM));
                            widgets::right(ui, |ui| {
                                if live {
                                    pill(ui, "LIVE", LIME);
                                } else if past {
                                    pill(ui, "DONE", DIM);
                                } else {
                                    let secs = ((start_ms - now) / 1000).max(0);
                                    ui.label(label(&format!("in {}", fmt_duration(secs)), 11.5, MUTED));
                                }
                            });
                        });
                    }
                }
            });
            if go_plan {
                self.go(View::Plan);
            }

            ui.add_space(16.0);

            // ----- Tasks
            let mut toggle_id: Option<String> = None;
            let mut remove_id: Option<String> = None;
            let mut clear_done = false;
            let open_count = self.st.tasks.iter().filter(|t| !t.done).count();
            let done_count = self.st.tasks.iter().filter(|t| t.done).count();
            let tasks: Vec<Task> = self
                .st
                .tasks
                .iter()
                .filter(|t| !t.done)
                .chain(self.st.tasks.iter().filter(|t| t.done))
                .cloned()
                .collect();
            let mut add_task = false;
            let mut new_task_input = String::new();
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(kicker("One at a time"));
                        let count_txt = if open_count > 0 {
                            format!("Tasks · {open_count} open")
                        } else {
                            "Tasks · clear".to_string()
                        };
                        ui.label(strong(&count_txt, 17.0, TEXT));
                    });
                    widgets::right(ui, |ui| {
                        if done_count > 0 && widgets::ghost(ui, "Clear done").clicked() {
                            clear_done = true;
                        }
                    });
                });
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    let resp = widgets::text_input_sized(
                        ui,
                        &mut self.task_input,
                        "Add a task and press Enter…",
                        (ui.available_width() - 96.0).max(180.0),
                    );
                    let enter = resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                    if widgets::primary(ui, "Add", true).clicked() || enter {
                        add_task = true;
                    }
                });
                ui.add_space(4.0);
                if tasks.is_empty() {
                    empty(ui, "Nothing on the list", "Name the next thing — focus follows it.");
                } else {
                    for task in &tasks {
                        ui.horizontal(|ui| {
                            if widgets::check_circle(ui, task.done).clicked() {
                                toggle_id = Some(task.id.clone());
                            }
                            let mut txt = egui::RichText::new(&task.text).size(13.5);
                            txt = if task.done {
                                txt.color(DIM).strikethrough()
                            } else {
                                txt.color(TEXT)
                            };
                            ui.label(txt);
                            widgets::right(ui, |ui| {
                                if ui
                                    .add(
                                        egui::Button::new(egui::RichText::new("×").size(16.0).color(DIM))
                                            .frame(false)
                                            .min_size(Vec2::splat(24.0)),
                                    )
                                    .on_hover_text("Remove task")
                                    .clicked()
                                {
                                    remove_id = Some(task.id.clone());
                                }
                            });
                        });
                    }
                }
                new_task_input = self.task_input.clone();
            });
            if add_task {
                let raw = std::mem::take(&mut self.task_input);
                let _ = new_task_input;
                if self.st.add_task(&raw, now_ms()).is_some() {
                    self.save();
                }
            }
            if let Some(id) = toggle_id {
                self.st.toggle_task(&id);
                self.save();
            }
            if let Some(id) = remove_id {
                self.st.remove_task(&id);
                self.save();
            }
            if clear_done {
                self.st.clear_done_tasks();
                self.save();
            }
            let _ = st;
            ui.add_space(8.0);
        });
    }
}

//! Progress: the numbers behind the minutes — today, this week, heatmap, log.

use chrono::{Datelike, Duration};
use eframe::egui::{self, Align2, Color32, CornerRadius, FontId, Pos2, Rect, Sense, Stroke, Ui, Vec2};
use lockin_core::*;

use crate::app::{mode_label, App};
use crate::theme::*;
use crate::views::{column, dot, empty, pill};
use crate::widgets;

fn level_color(sec: i64, goal: i64) -> Color32 {
    if sec <= 0 {
        return Color32::from_rgb(22, 26, 35);
    }
    let f = sec as f32 / goal.max(1) as f32;
    if f >= 1.0 {
        LIME
    } else if f >= 0.75 {
        Color32::from_rgb(160, 200, 68)
    } else if f >= 0.5 {
        Color32::from_rgb(104, 136, 54)
    } else if f >= 0.25 {
        Color32::from_rgb(62, 82, 44)
    } else {
        Color32::from_rgb(38, 50, 36)
    }
}

impl App {
    pub fn view_progress(&mut self, ui: &mut Ui) {
        let now = now_ms();
        let today = today_date();
        widgets::scroll(ui, |ui| {
            let st = &self.st;
            let goal_sec = st.goal_seconds();
            let goal_min = st.settings.goal_min.max(1);
            let total_sec = st.total_seconds();
            let days_met = st
                .last_days(now, 365)
                .iter()
                .filter(|(_, s)| *s >= goal_sec && *s > 0)
                .count();
            widgets::page_header(
                ui,
                "Proof that the minutes added up.",
                &format!(
                    "Measured in seconds, kept on this machine. {days_met} day{} over goal so far.",
                    if days_met == 1 { "" } else { "s" }
                ),
            );

            let last365 = st.last_days(now, 365);
            let (best_key, best_sec) = last365
                .iter()
                .max_by_key(|(_, s)| *s)
                .cloned()
                .unwrap_or_else(|| (String::new(), 0));
            let total_sessions = st.sessions.len();
            let streak = st.streak(now);
            let week_sec = st.week_seconds(now);

            // ----- Headline stats
            let avail = ui.available_width();
            let gap = 12.0;
            let w = ((avail - gap * 3.0) / 4.0).max(140.0);
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = gap;
                column(ui, w, |ui| {
                    widgets::stat_card(
                        ui,
                        "Focused all-time",
                        &format!("{}h", fmt_decimal_hours(total_sec)),
                        &format!("{total_sessions} session{}", if total_sessions == 1 { "" } else { "s" }),
                        LIME,
                    );
                });
                column(ui, w, |ui| {
                    widgets::stat_card(
                        ui,
                        "Current streak",
                        &format!("{streak}d"),
                        "days at or over goal",
                        if streak > 0 { LIME } else { MUTED },
                    );
                });
                column(ui, w, |ui| {
                    let best_sub = if best_sec > 0 && best_key.len() >= 10 {
                        format!("on {}", &best_key[5..])
                    } else {
                        "no sessions yet".to_string()
                    };
                    widgets::stat_card(
                        ui,
                        "Best day",
                        &format!("{}h", fmt_decimal_hours(best_sec)),
                        &best_sub,
                        VIOLET,
                    );
                });
                column(ui, w, |ui| {
                    widgets::stat_card(
                        ui,
                        "This week",
                        &fmt_hm(week_sec / 60),
                        "since week start",
                        TEAL,
                    );
                });
            });
            ui.add_space(14.0);

            // ----- Today + this week
            let left_w = ((avail - gap) * 0.40).max(300.0);
            let right_w = (avail - gap - left_w).max(320.0);
            let today_sec = st.today_seconds(now);
            let week_days = {
                let ws = week_start_date(today, st.settings.week_start);
                (0..7)
                    .map(|i| {
                        let d = ws + Duration::days(i);
                        let key = date_key(d);
                        (key.clone(), d, st.day_seconds(&key, now))
                    })
                    .collect::<Vec<_>>()
            };
            let today_key = key_of_ms(now);

            ui.horizontal_top(|ui| {
                ui.spacing_mut().item_spacing.x = gap;
                column(ui, left_w, |ui| {
                    let met_today = today_sec >= goal_sec;
                    let glow = if met_today {
                        0.55 + 0.25 * widgets::pulse(ui, 0.35)
                    } else {
                        0.28
                    };
                    widgets::glow_card(ui, LIME, glow, |ui| {
                        ui.label(kicker("Today"));
                        let headline = if today_sec >= goal_sec {
                            "Target cleared.".to_string()
                        } else {
                            format!("{} left to clear the target.", fmt_hm(((goal_sec - today_sec) / 60).max(0)))
                        };
                        ui.label(strong(&headline, 18.0, if met_today { LIME } else { TEXT }));
                        ui.add_space(8.0);
                        let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 128.0), Sense::hover());
                        let painter = ui.painter_at(rect);
                        let c = Pos2::new(rect.left() + 64.0, rect.center().y);
                        widgets::ring_glow(
                            &painter,
                            c,
                            50.0,
                            10.0,
                            (today_sec as f32 / goal_sec as f32).clamp(0.0, 1.0),
                            LIME,
                            0.75 + 0.25 * widgets::pulse(ui, 0.4),
                        );
                        painter.text(
                            c,
                            Align2::CENTER_CENTER,
                            format!("{}%", (today_sec as f32 / goal_sec as f32 * 100.0).round() as i64),
                            FontId::proportional(22.0),
                            TEXT,
                        );
                        let tx = rect.left() + 138.0;
                        let rows = [
                            (LIME, "Focused", fmt_hm(today_sec / 60)),
                            (MUTED, "Daily target", fmt_hm(goal_min)),
                            (VIOLET, "Streak", format!("{streak} day{}", if streak == 1 { "" } else { "s" })),
                        ];
                        for (i, (col, lbl, val)) in rows.iter().enumerate() {
                            let y = rect.top() + 14.0 + i as f32 * 34.0;
                            painter.circle_filled(Pos2::new(tx, y + 8.0), 4.0, *col);
                            painter.text(
                                Pos2::new(tx + 14.0, y + 8.0),
                                Align2::LEFT_CENTER,
                                *lbl,
                                FontId::proportional(12.0),
                                MUTED,
                            );
                            painter.text(
                                Pos2::new(rect.right(), y + 8.0),
                                Align2::RIGHT_CENTER,
                                val,
                                FontId::proportional(13.0),
                                TEXT,
                            );
                        }
                        ui.add_space(4.0);
                        widgets::thin_bar(ui, (today_sec as f32 / goal_sec as f32).clamp(0.0, 1.0), LIME, 8.0);
                        ui.label(label(
                            &format!("{} of {} goal", fmt_hm(today_sec / 60), fmt_hm(goal_min)),
                            11.5,
                            MUTED,
                        ));
                    });
                });

                column(ui, right_w, |ui| {
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.label(kicker("This week"));
                                ui.label(strong(&format!("{} focused", fmt_hm(week_sec / 60)), 18.0, TEXT));
                            });
                            widgets::right(ui, |ui| {
                                ui.label(label("Daily target line", 11.0, DIM));
                            });
                        });
                        ui.add_space(10.0);
                        let h = 168.0;
                        let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), h), Sense::hover());
                        let painter = ui.painter_at(rect);
                        let max_v = week_days
                            .iter()
                            .map(|(_, _, s)| *s)
                            .chain(std::iter::once(goal_sec))
                            .max()
                            .unwrap_or(1)
                            .max(1);
                        let n = 7.0_f32;
                        let slot = rect.width() / n;
                        let baseline = rect.bottom() - 22.0;
                        let top = rect.top() + 10.0;
                        let usable = (baseline - top - 14.0).max(10.0);
                        // Goal line.
                        let gy = baseline - (goal_sec as f32 / max_v as f32) * usable;
                        painter.line_segment(
                            [Pos2::new(rect.left(), gy), Pos2::new(rect.right(), gy)],
                            Stroke::new(1.0, alpha(LIME, 110)),
                        );
                        painter.text(
                            Pos2::new(rect.right(), gy - 2.0),
                            Align2::RIGHT_BOTTOM,
                            format!("goal {}", fmt_hm(goal_min)),
                            FontId::proportional(9.5),
                            alpha(LIME, 180),
                        );
                        for (i, (key, d, sec)) in week_days.iter().enumerate() {
                            let cx = rect.left() + slot * (i as f32 + 0.5);
                            let is_today = *key == today_key;
                            let met = *sec >= goal_sec;
                            let target = if *sec > 0 {
                                (*sec as f32 / max_v as f32).clamp(0.0, 1.0)
                            } else {
                                0.0
                            };
                            let grown = widgets::ease_out(widgets::anim_to(
                                ui,
                                egui::Id::unique(("lockin-wkbar", i)),
                                target,
                                0.5,
                            ));
                            let bh = ((grown * usable).max(if *sec > 0 { 3.0 } else { 0.0 })).min(usable);
                            let color = if met {
                                LIME
                            } else if is_today {
                                AMBER
                            } else {
                                Color32::from_rgb(52, 60, 78)
                            };
                            if bh > 0.0 {
                                let bar = Rect::from_min_max(
                                    Pos2::new(cx - 14.0, baseline - bh),
                                    Pos2::new(cx + 14.0, baseline),
                                );
                                if met || is_today {
                                    painter.add(widgets::blurred_rect(
                                        bar.translate(Vec2::new(0.0, 2.0)),
                                        5,
                                        alpha(color, if met { 90 } else { 50 }),
                                        12.0,
                                    ));
                                }
                                painter.rect_filled(bar, CornerRadius::same(5), color);
                                if met {
                                    widgets::radial_glow(
                                        &painter,
                                        Pos2::new(cx, baseline - bh),
                                        26.0,
                                        20.0,
                                        LIME,
                                        0.22,
                                    );
                                }
                            }
                            if *sec > 0 {
                                painter.text(
                                    Pos2::new(cx, baseline - bh - 4.0),
                                    Align2::CENTER_BOTTOM,
                                    fmt_hm(sec / 60),
                                    FontId::proportional(9.5),
                                    if met { LIME } else { MUTED },
                                );
                            } else if d <= &today {
                                painter.text(
                                    Pos2::new(cx, baseline - 6.0),
                                    Align2::CENTER_BOTTOM,
                                    "—",
                                    FontId::proportional(10.0),
                                    DIM,
                                );
                            }
                            let mut lbl = weekday_min_sun0(d.weekday().num_days_from_sunday() as u8).to_string();
                            if is_today {
                                lbl.push_str(" •");
                            }
                            painter.text(
                                Pos2::new(cx, baseline + 12.0),
                                Align2::CENTER_CENTER,
                                lbl,
                                FontId::proportional(10.5),
                                if is_today { LIME } else { MUTED },
                            );
                        }
                        painter.line_segment(
                            [Pos2::new(rect.left(), baseline), Pos2::new(rect.right(), baseline)],
                            Stroke::new(1.0, BORDER),
                        );
                    });
                });
            });
            ui.add_space(14.0);

            // ----- Consistency heatmap (last 12 weeks)
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(kicker("Last 12 weeks"));
                        ui.label(strong("Consistency, not heroics", 18.0, TEXT));
                    });
                    widgets::right(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(label("less", 11.0, DIM));
                            for sec in [0, goal_sec / 5, goal_sec / 2, goal_sec * 4 / 5, goal_sec] {
                                let (r, _) = ui.allocate_exact_size(Vec2::splat(12.0), Sense::hover());
                                ui.painter().rect_filled(r, CornerRadius::same(3), level_color(sec, goal_sec));
                            }
                            ui.label(label("more", 11.0, DIM));
                        });
                    });
                });
                ui.add_space(8.0);
                let first_week = week_start_date(today, self.st.settings.week_start) - Duration::weeks(11);
                let cell = 20.0_f32;
                let cgap = 5.0_f32;
                let grid_w = 12.0 * (cell + cgap) - cgap;
                let grid_h = 7.0 * (cell + cgap) - cgap + 18.0;
                let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), grid_h), Sense::hover());
                let painter = ui.painter_at(rect);
                let gx = rect.left();
                let gy = rect.top() + 16.0;
                // Day-of-week labels on the first column offset.
                for row in 0..7 {
                    let d = first_week + Duration::days(row as i64);
                    let lbl = weekday_min_sun0(d.weekday().num_days_from_sunday() as u8);
                    painter.text(
                        Pos2::new(gx, gy + row as f32 * (cell + cgap) + cell * 0.5),
                        Align2::LEFT_CENTER,
                        lbl,
                        FontId::proportional(8.5),
                        if row % 2 == 1 { DIM } else { Color32::TRANSPARENT },
                    );
                }
                for wk in 0..12 {
                    let wd = first_week + Duration::weeks(wk);
                    let x = gx + 26.0 + wk as f32 * (cell + cgap);
                    if wk == 0 || wk % 3 == 0 {
                        painter.text(
                            Pos2::new(x, rect.top() + 5.0),
                            Align2::LEFT_TOP,
                            format!("{} {}", month_short(wd.month()), wd.day()),
                            FontId::proportional(8.5),
                            DIM,
                        );
                    }
                    for row in 0..7 {
                        let d = wd + Duration::days(row as i64);
                        if d > today {
                            continue;
                        }
                        let key = date_key(d);
                        let sec = self.st.day_seconds(&key, now);
                        let r = Rect::from_min_size(
                            Pos2::new(x, gy + row as f32 * (cell + cgap)),
                            Vec2::splat(cell),
                        );
                        let stroke = if key == today_key {
                            Stroke::new(1.2, LIME)
                        } else {
                            Stroke::NONE
                        };
                        painter.rect(
                            r,
                            CornerRadius::same(4),
                            level_color(sec, goal_sec),
                            stroke,
                            egui::StrokeKind::Inside,
                        );
                        let resp = ui.interact(
                            r,
                            egui::Id::unique(("lockin-hm", wk, row)),
                            Sense::hover(),
                        );
                        resp.on_hover_text(format!("{} — {}", key, fmt_duration(sec)));
                    }
                }
                let _ = grid_w;
            });
            ui.add_space(14.0);

            // ----- Recent sessions log
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(kicker("Log"));
                        ui.label(strong("Recent sessions", 18.0, TEXT));
                    });
                    widgets::right(ui, |ui| {
                        ui.label(label(
                            &format!("{} total", self.st.sessions.len()),
                            11.5,
                            MUTED,
                        ));
                    });
                });
                ui.add_space(6.0);
                if self.st.sessions.is_empty() {
                    empty(ui, "The log is empty", "Start a focus session and it lands here.");
                } else {
                    let mut recs: Vec<FocusRecord> = self.st.sessions.iter().rev().take(30).cloned().collect();
                    recs.sort_by(|a, b| b.started_at.cmp(&a.started_at));
                    for r in &recs {
                        ui.horizontal(|ui| {
                            dot(ui, if r.ended_early { AMBER } else { LIME }, 10.0);
                            ui.label(strong(&fmt_hm(r.sec / 60), 12.5, TEXT));
                            ui.label(label(
                                &format!("· {}", mode_label(&r.mode)),
                                11.5,
                                DIM,
                            ));
                            let title = if r.label.trim().is_empty() {
                                "Focus".to_string()
                            } else {
                                r.label.clone()
                            };
                            ui.label(label(&title, 12.5, MUTED));
                            if r.ended_early {
                                pill(ui, "EARLY", AMBER);
                            }
                            widgets::right(ui, |ui| {
                                let t = chrono::DateTime::from_timestamp_millis(r.ended_at)
                                    .map(|d| d.with_timezone(&chrono::Local).format("%H:%M").to_string())
                                    .unwrap_or_default();
                                let day = if r.day.len() >= 10 { &r.day[5..] } else { r.day.as_str() };
                                ui.label(label(&format!("{day} · {t}"), 11.0, DIM));
                            });
                        });
                    }
                    if self.st.sessions.len() > 30 {
                        ui.label(label(
                            &format!("Showing the latest 30 of {} sessions.", self.st.sessions.len()),
                            11.0,
                            DIM,
                        ));
                    }
                }
            });
            ui.add_space(8.0);
        });
    }
}

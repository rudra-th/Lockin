//! Progress: the numbers behind the minutes — today, this week, heatmap, log.

use chrono::{Datelike, Duration};
use eframe::egui::{
    self, Align2, Color32, CornerRadius, FontFamily, FontId, Pos2, Rect, Sense, Stroke, Ui, Vec2,
};
use lockin_core::*;

use crate::app::{mode_label, App, View};
use crate::theme::*;
use crate::widgets;

fn level_color(sec: i64, goal: i64) -> Color32 {
    if sec <= 0 {
        return Color32::from_rgb(22, 26, 35);
    }
    let f = sec as f32 / goal.max(1) as f32;
    if f >= 1.0 {
        c_accent()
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

fn mode_accent(mode: &str) -> Color32 {
    match mode {
        "pomo" => VIOLET,
        "stop" => TEAL,
        _ => c_accent(),
    }
}

fn row_divider(ui: &mut Ui) {
    let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 1.0), Sense::hover());
    ui.painter()
        .rect_filled(rect, CornerRadius::same(0), alpha(c_border_hi(), 130));
}

fn goal_chip(ui: &mut Ui, text: &str) {
    let galley = ui
        .painter()
        .layout_no_wrap(text.to_owned(), FontId::proportional(11.0), c_muted());
    let size = Vec2::new(galley.size().x + 36.0, 26.0);
    let (rect, _) = ui.allocate_exact_size(size, Sense::hover());
    let p = ui.painter();
    p.rect_filled(rect, CornerRadius::same(99), alpha(Color32::WHITE, 9));
    p.rect_stroke(
        rect,
        CornerRadius::same(99),
        Stroke::new(1.0, c_border()),
        egui::StrokeKind::Inside,
    );
    widgets::paint_icon(
        p,
        "target",
        Pos2::new(rect.left() + 15.0, rect.center().y),
        12.0,
        c_accent(),
    );
    p.text(
        Pos2::new(rect.left() + 26.0, rect.center().y),
        Align2::LEFT_CENTER,
        text,
        FontId::proportional(11.0),
        c_muted(),
    );
}

fn legend_item(ui: &mut Ui, color: Color32, text: &str, dashed: bool) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 5.0;
        let (r, _) = ui.allocate_exact_size(Vec2::new(14.0, 10.0), Sense::hover());
        if dashed {
            let y = r.center().y;
            let p = ui.painter();
            p.line_segment(
                [Pos2::new(r.left(), y), Pos2::new(r.left() + 5.0, y)],
                Stroke::new(1.5, color),
            );
            p.line_segment(
                [Pos2::new(r.left() + 9.0, y), Pos2::new(r.right(), y)],
                Stroke::new(1.5, color),
            );
        } else {
            let sw = Rect::from_center_size(r.center(), Vec2::splat(9.0));
            ui.painter().rect_filled(sw, CornerRadius::same(3), color);
        }
        ui.label(label(text, 10.0, c_dim()));
    });
}

impl App {
    pub fn view_progress(&mut self, ui: &mut Ui) {
        let now = now_ms();
        let today = today_date();
        let mut add_to_today = false;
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
            widgets::page_header_full(
                ui,
                Some("Progress"),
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
            let best_sub = if best_sec > 0 && best_key.len() >= 10 {
                format!("on {}", &best_key[5..])
            } else {
                "no sessions yet".to_string()
            };
            let stats: [(&str, String, String, Color32, &str); 4] = [
                (
                    "Focused all-time",
                    format!("{}h", fmt_decimal_hours(total_sec)),
                    format!(
                        "{total_sessions} session{}",
                        if total_sessions == 1 { "" } else { "s" }
                    ),
                    c_accent(),
                    "clock",
                ),
                (
                    "Current streak",
                    format!("{streak}d"),
                    "days at or over goal".to_string(),
                    if streak > 0 { AMBER } else { c_muted() },
                    "flame",
                ),
                (
                    "Best day",
                    format!("{}h", fmt_decimal_hours(best_sec)),
                    best_sub,
                    VIOLET,
                    "chart",
                ),
                (
                    "This week",
                    fmt_hm(week_sec / 60),
                    "since week start".to_string(),
                    TEAL,
                    "calendar",
                ),
            ];
            widgets::card(ui, |ui| {
                ui.label(kicker("At a glance"));
                ui.add_space(4.0);
                for (i, (lbl, val, sub, accent, icon)) in stats.iter().enumerate() {
                    if i > 0 {
                        ui.add_space(6.0);
                        widgets::hline(ui);
                        ui.add_space(6.0);
                    }
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = 12.0;
                        widgets::tile(ui, icon, *accent, 34.0);
                        ui.vertical(|ui| {
                            ui.spacing_mut().item_spacing.y = 1.0;
                            ui.label(kicker(lbl));
                            ui.label(num(val, 21.0, c_text()));
                            ui.label(label(sub, 11.5, c_muted()));
                        });
                    });
                }
            });
            ui.add_space(14.0);

            // ----- Today + this week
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

            {
                    let met_today = today_sec >= goal_sec;
                    let frac = (today_sec as f32 / goal_sec.max(1) as f32).clamp(0.0, 1.0);
                    let intensity = if met_today { 0.85 } else { 0.25 };
                    widgets::glow_card(ui, c_accent(), intensity, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(kicker_col("Today", if met_today { c_accent() } else { c_muted() }));
                            widgets::right(ui, |ui| {
                                if met_today {
                                    widgets::badge(ui, "Goal cleared", c_accent());
                                } else {
                                    widgets::tile(ui, "target", c_accent(), 26.0);
                                }
                            });
                        });
                        ui.add_space(4.0);
                        let headline = if met_today {
                            "Target cleared.".to_string()
                        } else {
                            format!(
                                "{} left to clear the target.",
                                fmt_hm(((goal_sec - today_sec) / 60).max(0))
                            )
                        };
                        ui.label(strong(&headline, 18.0, if met_today { c_accent() } else { c_text() }));
                        ui.add_space(10.0);

                        let (rect, _) =
                            ui.allocate_exact_size(Vec2::new(ui.available_width(), 132.0), Sense::hover());
                        let painter = ui.painter_at(rect);

                        // Crisp goal ring.
                        let c = Pos2::new(rect.left() + 60.0, rect.center().y);
                        widgets::ring(&painter, c, 46.0, 9.0, frac, c_accent());
                        let pct = (frac * 100.0).round() as i64;
                        painter.text(
                            Pos2::new(c.x, c.y - 8.0),
                            Align2::CENTER_CENTER,
                            format!("{pct}%"),
                            widgets::font_id(21.0, true),
                            c_text(),
                        );
                        painter.text(
                            Pos2::new(c.x, c.y + 13.0),
                            Align2::CENTER_CENTER,
                            if met_today { "CLEARED" } else { "OF GOAL" },
                            FontId::new(8.0, FontFamily::Monospace),
                            if met_today { c_accent() } else { c_dim() },
                        );

                        // Today rows beside the ring.
                        let tx = rect.left() + 126.0;
                        let streak_txt = format!(
                            "{streak} day{}",
                            if streak == 1 { "" } else { "s" }
                        );
                        let rows: [(Color32, &str, &str, String); 3] = [
                            (c_accent(), "focus", "Focused", fmt_hm(today_sec / 60)),
                            (c_muted(), "target", "Daily target", fmt_hm(goal_min)),
                            (VIOLET, "flame", "Streak", streak_txt),
                        ];
                        let row_h = 36.0;
                        let rows_top = rect.center().y - row_h * 1.5;
                        for (i, (accent, icon, lbl, val)) in rows.iter().enumerate() {
                            let y = rows_top + i as f32 * row_h;
                            if i > 0 {
                                painter.line_segment(
                                    [Pos2::new(tx, y), Pos2::new(rect.right(), y)],
                                    Stroke::new(1.0, alpha(c_border_hi(), 110)),
                                );
                            }
                            let tile_c = Pos2::new(tx + 11.0, y + row_h * 0.5);
                            let tile_r = Rect::from_center_size(tile_c, Vec2::splat(22.0));
                            painter.rect_filled(tile_r, CornerRadius::same(6), alpha(*accent, 22));
                            painter.rect_stroke(
                                tile_r,
                                CornerRadius::same(6),
                                Stroke::new(1.0, alpha(*accent, 55)),
                                egui::StrokeKind::Inside,
                            );
                            widgets::paint_icon(&painter, *icon, tile_c, 12.0, *accent);
                            painter.text(
                                Pos2::new(tx + 30.0, y + row_h * 0.5),
                                Align2::LEFT_CENTER,
                                *lbl,
                                FontId::proportional(12.0),
                                c_muted(),
                            );
                            painter.text(
                                Pos2::new(rect.right(), y + row_h * 0.5),
                                Align2::RIGHT_CENTER,
                                val.as_str(),
                                widgets::font_id(12.5, true),
                                c_text(),
                            );
                        }

                        ui.add_space(6.0);
                        widgets::thin_bar(ui, frac, c_accent(), 8.0);
                        ui.add_space(2.0);
                        ui.horizontal(|ui| {
                            ui.label(label(
                                &format!(
                                    "{} of {} goal",
                                    fmt_hm(today_sec / 60),
                                    fmt_hm(goal_min)
                                ),
                                11.5,
                                c_muted(),
                            ));
                            widgets::right(ui, |ui| {
                                if widgets::primary(ui, "Add to today", true).clicked() {
                                    add_to_today = true;
                                }
                            });
                        });
                    });
            }
            ui.add_space(12.0);

            widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.label(kicker("This week"));
                                ui.label(strong(
                                    &format!("{} focused", fmt_hm(week_sec / 60)),
                                    18.0,
                                    c_text(),
                                ));
                            });
                            widgets::right(ui, |ui| {
                                goal_chip(ui, &format!("goal {}/day", fmt_hm(goal_min)));
                            });
                        });
                        ui.add_space(10.0);

                        let chart_h = 198.0;
                        let (rect, _) =
                            ui.allocate_exact_size(Vec2::new(ui.available_width(), chart_h), Sense::hover());
                        let painter = ui.painter_at(rect);
                        let max_v = week_days
                            .iter()
                            .map(|(_, _, s)| *s)
                            .max()
                            .unwrap_or(0)
                            .max((goal_sec as f32 * 1.4) as i64)
                            .max(3600)
                            .max(1);
                        let slot = rect.width() / 7.0;
                        let track_top = rect.top() + 6.0;
                        let baseline = rect.bottom() - 36.0;
                        let usable = (baseline - track_top).max(20.0);
                        let track_w = (slot * 0.6).clamp(18.0, 34.0);
                        let gy = baseline
                            - (goal_sec as f32 / max_v as f32).clamp(0.0, 1.0) * usable;

                        for (i, (key, d, sec)) in week_days.iter().enumerate() {
                            let cx = rect.left() + slot * (i as f32 + 0.5);
                            let is_today = *key == today_key;
                            let future = *d > today;
                            let met = *sec >= goal_sec && *sec > 0;

                            // Track.
                            let track = Rect::from_min_max(
                                Pos2::new(cx - track_w * 0.5, track_top),
                                Pos2::new(cx + track_w * 0.5, baseline),
                            );
                            let track_fill = if is_today {
                                alpha(c_accent(), 14)
                            } else if future {
                                alpha(Color32::WHITE, 7)
                            } else {
                                alpha(Color32::WHITE, 9)
                            };
                            painter.rect_filled(track, CornerRadius::same(9), track_fill);
                            if is_today {
                                painter.rect_stroke(
                                    track,
                                    CornerRadius::same(9),
                                    Stroke::new(1.0, alpha(c_accent(), 46)),
                                    egui::StrokeKind::Inside,
                                );
                            }

                            // Crisp bar.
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
                            let bh = ((grown * usable).min(usable))
                                .max(if *sec > 0 { 3.0 } else { 0.0 });
                            if *sec > 0 && bh > 0.0 {
                                let bar = Rect::from_min_max(
                                    Pos2::new(cx - track_w * 0.5, baseline - bh),
                                    Pos2::new(cx + track_w * 0.5, baseline),
                                );
                                let color = if met {
                                    c_accent()
                                } else if is_today {
                                    AMBER
                                } else {
                                    alpha(c_accent(), 92)
                                };
                                painter.rect_filled(
                                    bar,
                                    CornerRadius {
                                        nw: 8,
                                        ne: 8,
                                        sw: 7,
                                        se: 7,
                                    },
                                    color,
                                );
                            }

                            // Minimal value label.
                            if met {
                                painter.text(
                                    Pos2::new(cx, baseline + 11.0),
                                    Align2::CENTER_CENTER,
                                    fmt_hm(sec / 60),
                                    FontId::new(10.0, FontFamily::Monospace),
                                    c_accent(),
                                );
                            } else if *sec > 0 {
                                painter.text(
                                    Pos2::new(cx, baseline + 11.0),
                                    Align2::CENTER_CENTER,
                                    fmt_hm(sec / 60),
                                    FontId::new(10.0, FontFamily::Monospace),
                                    if is_today { AMBER } else { c_muted() },
                                );
                            } else if !future {
                                painter.text(
                                    Pos2::new(cx, baseline + 11.0),
                                    Align2::CENTER_CENTER,
                                    "—",
                                    FontId::proportional(10.0),
                                    c_dim(),
                                );
                            }

                            // Weekday label.
                            let lbl = weekday_short_sun0(d.weekday().num_days_from_sunday() as u8)
                                .to_uppercase();
                            painter.text(
                                Pos2::new(cx, baseline + 27.0),
                                Align2::CENTER_CENTER,
                                lbl,
                                FontId::new(9.0, FontFamily::Monospace),
                                if is_today {
                                    c_accent()
                                } else if future {
                                    c_dim()
                                } else {
                                    c_muted()
                                },
                            );

                            let hit = Rect::from_min_max(
                                Pos2::new(cx - slot * 0.5, track_top),
                                Pos2::new(cx + slot * 0.5, rect.bottom()),
                            );
                            let resp = ui.interact(
                                hit,
                                egui::Id::unique(("lockin-wk-hover", i)),
                                Sense::hover(),
                            );
                            let _ = resp.on_hover_text(format!("{} — {}", key, fmt_duration(*sec)));
                        }

                        // Dashed daily target line.
                        let mut x = rect.left() + 2.0;
                        let line_end = rect.right() - 2.0;
                        while x < line_end {
                            let x2 = (x + 5.0).min(line_end);
                            painter.line_segment(
                                [Pos2::new(x, gy), Pos2::new(x2, gy)],
                                Stroke::new(1.0, alpha(c_accent(), 120)),
                            );
                            x += 9.0;
                        }
                        painter.circle_filled(Pos2::new(line_end, gy), 2.2, alpha(c_accent(), 180));

                        // Check flags on days that met the goal.
                        for (i, (_, _, sec)) in week_days.iter().enumerate() {
                            if *sec >= goal_sec && *sec > 0 {
                                let cx = rect.left() + slot * (i as f32 + 0.5);
                                let fc = Pos2::new(cx, track_top + 11.0);
                                painter.circle_filled(
                                    fc,
                                    9.0,
                                    Color32::from_rgba_unmultiplied(7, 8, 10, 215),
                                );
                                painter.circle_stroke(
                                    fc,
                                    9.0,
                                    Stroke::new(1.0, alpha(c_accent(), 70)),
                                );
                                widgets::paint_icon(&painter, "check", fc, 10.0, c_accent());
                            }
                        }

                        ui.add_space(6.0);
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 10.0;
                            legend_item(ui, c_accent(), "Goal met", false);
                            legend_item(ui, AMBER, "Today", false);
                            legend_item(ui, alpha(c_accent(), 92), "Under goal", false);
                            legend_item(ui, alpha(c_accent(), 130), "Target", true);
                        });
            });
            ui.add_space(14.0);

            // ----- Consistency heatmap (last 12 weeks)
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(kicker("Last 12 weeks"));
                        ui.label(strong("Consistency, not heroics", 18.0, c_text()));
                    });
                    widgets::right(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 4.0;
                            ui.label(label("Less", 10.5, c_dim()));
                            for sec in [
                                0,
                                goal_sec / 4 + 1,
                                goal_sec / 2,
                                goal_sec * 3 / 4 + 1,
                                goal_sec,
                            ] {
                                let (r, _) =
                                    ui.allocate_exact_size(Vec2::splat(11.0), Sense::hover());
                                ui.painter().rect_filled(
                                    r,
                                    CornerRadius::same(3),
                                    level_color(sec, goal_sec),
                                );
                            }
                            ui.label(label("More", 10.5, c_dim()));
                        });
                    });
                });
                ui.add_space(8.0);
                let first_week =
                    week_start_date(today, st.settings.week_start) - Duration::weeks(11);
                let cell = 20.0_f32;
                let cgap = 5.0_f32;
                let grid_h = 7.0 * (cell + cgap) - cgap + 18.0;
                let (rect, _) =
                    ui.allocate_exact_size(Vec2::new(ui.available_width(), grid_h), Sense::hover());
                let painter = ui.painter_at(rect);
                let gx = rect.left();
                let gy = rect.top() + 16.0;
                // Day-of-week labels on the left.
                for row in 0..7 {
                    let d = first_week + Duration::days(row as i64);
                    let lbl = weekday_min_sun0(d.weekday().num_days_from_sunday() as u8);
                    painter.text(
                        Pos2::new(gx, gy + row as f32 * (cell + cgap) + cell * 0.5),
                        Align2::LEFT_CENTER,
                        lbl,
                        FontId::proportional(8.5),
                        if row % 2 == 1 { c_dim() } else { Color32::TRANSPARENT },
                    );
                }
                let mut heat_met = 0usize;
                for wk in 0..12 {
                    let wd = first_week + Duration::weeks(wk);
                    let x = gx + 26.0 + wk as f32 * (cell + cgap);
                    if wk == 0 || wk % 3 == 0 {
                        painter.text(
                            Pos2::new(x, rect.top() + 5.0),
                            Align2::LEFT_TOP,
                            format!("{} {}", month_short(wd.month()), wd.day()),
                            FontId::proportional(8.5),
                            c_dim(),
                        );
                    }
                    for row in 0..7 {
                        let d = wd + Duration::days(row as i64);
                        if d > today {
                            continue;
                        }
                        let key = date_key(d);
                        let sec = st.day_seconds(&key, now);
                        if sec >= goal_sec && sec > 0 {
                            heat_met += 1;
                        }
                        let r = Rect::from_min_size(
                            Pos2::new(x, gy + row as f32 * (cell + cgap)),
                            Vec2::splat(cell),
                        );
                        let stroke = if key == today_key {
                            Stroke::new(1.2, c_accent())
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
                        let _ = resp.on_hover_text(format!("{} — {}", key, fmt_duration(sec)));
                    }
                }
                ui.add_space(8.0);
                widgets::hline(ui);
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 5.0;
                    let (r, _) =
                        ui.allocate_exact_size(Vec2::new(15.0, 15.0), Sense::hover());
                    widgets::paint_icon(ui.painter(), "flame", r.center(), 14.0, AMBER);
                    ui.label(strong(&heat_met.to_string(), 12.0, c_text()));
                    ui.label(label(
                        &format!(
                            "day{} hit the {} goal in the last 12 weeks.",
                            if heat_met == 1 { "" } else { "s" },
                            fmt_hm(goal_min)
                        ),
                        12.0,
                        c_dim(),
                    ));
                });
            });
            ui.add_space(14.0);

            // ----- Recent sessions log
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.label(kicker("Log"));
                        ui.label(strong("Recent sessions", 18.0, c_text()));
                    });
                    widgets::right(ui, |ui| {
                        ui.label(label(
                            &format!("{} total", st.sessions.len()),
                            11.5,
                            c_muted(),
                        ));
                    });
                });
                ui.add_space(6.0);
                if st.sessions.is_empty() {
                    ui.vertical_centered(|ui| {
                        ui.add_space(8.0);
                        widgets::tile(ui, "timer", c_accent(), 38.0);
                        ui.add_space(2.0);
                        ui.label(strong("The log is empty", 14.0, c_text()));
                        ui.label(label(
                            "Start a focus session and it lands here.",
                            12.0,
                            c_muted(),
                        ));
                        ui.add_space(10.0);
                    });
                } else {
                    let mut recs: Vec<FocusRecord> =
                        st.sessions.iter().rev().take(30).cloned().collect();
                    recs.sort_by(|a, b| b.started_at.cmp(&a.started_at));
                    ui.add_space(2.0);
                    ui.scope(|ui| {
                        ui.spacing_mut().item_spacing.y = 0.0;
                        for (idx, r) in recs.iter().enumerate() {
                            if idx > 0 {
                                ui.add_space(6.0);
                                row_divider(ui);
                                ui.add_space(6.0);
                            }
                            let title = if r.label.trim().is_empty() {
                                "Focus".to_string()
                            } else {
                                r.label.clone()
                            };
                            let accent = if r.ended_early {
                                AMBER
                            } else {
                                mode_accent(&r.mode)
                            };
                            let t = chrono::DateTime::from_timestamp_millis(r.ended_at)
                                .map(|d| d.with_timezone(&chrono::Local).format("%H:%M").to_string())
                                .unwrap_or_default();
                            let day = if r.day.len() >= 10 {
                                &r.day[5..]
                            } else {
                                r.day.as_str()
                            };
                            ui.horizontal(|ui| {
                                ui.spacing_mut().item_spacing.x = 10.0;
                                widgets::letter_mark(ui, &title, accent, 28.0);
                                ui.vertical(|ui| {
                                    ui.spacing_mut().item_spacing.y = 1.0;
                                    ui.label(strong(&title, 12.5, c_text()));
                                    ui.horizontal(|ui| {
                                        ui.spacing_mut().item_spacing.x = 5.0;
                                        ui.label(label(
                                            &format!(
                                                "{day} · {t} · {}",
                                                mode_label(&r.mode)
                                            ),
                                            11.0,
                                            c_muted(),
                                        ));
                                        if r.ended_early {
                                            widgets::badge(ui, "Early", AMBER);
                                        }
                                    });
                                    if !r.recall.trim().is_empty() {
                                        ui.add_space(3.0);
                                        ui.label(label(&r.recall, 11.5, c_muted()));
                                    }
                                });
                                widgets::right(ui, |ui| {
                                    ui.label(num(&fmt_hm(r.sec / 60), 12.5, c_accent()));
                                });
                            });
                        }
                    });
                    if st.sessions.len() > 30 {
                        ui.add_space(8.0);
                        ui.label(label(
                            &format!(
                                "Showing the latest 30 of {} sessions.",
                                st.sessions.len()
                            ),
                            11.0,
                            c_dim(),
                        ));
                    }
                }
            });
            ui.add_space(8.0);
        });
        if add_to_today {
            self.go(View::Focus);
        }
    }
}

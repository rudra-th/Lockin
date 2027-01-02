//! Today: the focus ring, what's on the plan, tasks and momentum.

use chrono::{Datelike, Timelike};
use eframe::egui::{
    self, Align2, Color32, CornerRadius, FontFamily, FontId, Frame, Margin, Pos2, Rect, RichText,
    Sense, Stroke, TextEdit, Ui, Vec2,
};
use lockin_core::*;

use crate::app::{App, View};
use crate::theme::*;
use crate::views::{empty, pill};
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

/// Trim a single-line label to roughly fit `max_w` at `font_size`, with an ellipsis.
fn ellipsize(text: &str, max_w: f32, font_size: f32) -> String {
    let approx = (max_w / (font_size * 0.58)).max(3.0) as usize;
    if text.chars().count() <= approx {
        text.to_string()
    } else {
        let mut out: String = text.chars().take(approx.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

/// Tinted status tag matching `widgets::badge`, painted at an absolute rect and
/// returning its left edge so text beside it can be clipped.
fn paint_tag(p: &egui::Painter, right_x: f32, center_y: f32, text: &str, color: Color32) -> f32 {
    let galley = p.layout_no_wrap(
        text.to_uppercase(),
        FontId::new(10.0, bold_family()),
        color,
    );
    let size = Vec2::new(galley.size().x + 14.0, 20.0);
    let pill_rect = Rect::from_min_size(
        Pos2::new(right_x - size.x, center_y - size.y * 0.5),
        size,
    );
    p.rect_filled(pill_rect, CornerRadius::same(99), alpha(color, 24));
    p.rect_stroke(
        pill_rect,
        CornerRadius::same(99),
        Stroke::new(1.0, alpha(color, 80)),
        egui::StrokeKind::Inside,
    );
    p.galley(
        Pos2::new(
            pill_rect.center().x - galley.size().x * 0.5,
            pill_rect.center().y - galley.size().y * 0.5,
        ),
        galley,
        color,
    );
    pill_rect.left()
}

impl App {
    pub fn view_today(&mut self, ui: &mut Ui) {
        let now = now_ms();
        let today = today_date();
        let day_key = date_key(today);

        let mut goto: Option<View> = None;
        let mut hero_focus = false;
        let mut hero_plan = false;
        let saved_debrief = self.st.debriefs.get(&day_key).cloned();
        let active_recall: Option<FocusRecord> = self
            .recall_for
            .as_ref()
            .and_then(|id| self.st.sessions.iter().find(|r| &r.id == id))
            .cloned()
            .filter(|r| r.sec > 15 * 60 && r.recall.trim().is_empty());

        widgets::scroll(ui, |ui| {
            let title = greeting(now, &self.st.profile.name);
            let mut sub = "One block at a time. The day adds up.".to_string();
            if let Some(days) = days_until(&self.st.profile.exam_date) {
                let exam = if self.st.profile.exam.trim().is_empty() {
                    "Exam".to_string()
                } else {
                    self.st.profile.exam.clone()
                };
                if days > 1 {
                    sub = format!("{exam} in {days} days. One block at a time.");
                } else if days == 1 {
                    sub = format!("{exam} is tomorrow. One block at a time.");
                } else if days == 0 {
                    sub = format!("{exam} is today. One block at a time.");
                }
            }
            let eyebrow = long_date(today);
            widgets::page_header_full(ui, Some(&eyebrow), &title, &sub);

            // ----- Hero: focus today
            {
                let st = &self.st;
                let goal_min = st.settings.goal_min.max(1);
                let today_min = st.today_minutes(now);
                let frac = (today_min as f32 / goal_min as f32).clamp(0.0, 1.0);
                let streak = st.streak(now);
                let has_session = st.session.is_some();
                let remaining = goal_min - today_min;
                let pct = (frac * 100.0).round() as i64;
                let sessions_today = st
                    .sessions
                    .iter()
                    .filter(|r| r.day == day_key && r.sec > 0)
                    .count();

                widgets::panel(ui, R_LG, Margin::symmetric(22, 20), c_card(), |ui| {
                    ui.horizontal(|ui| {
                        ui.label(kicker("Focus today"));
                        if has_session {
                            widgets::right(ui, |ui| {
                                widgets::live_dot(ui, c_accent(), true);
                                pill(ui, "SESSION LIVE", c_accent());
                            });
                        }
                    });
                    ui.add_space(8.0);
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = 10.0;
                        ui.label(num(&fmt_hm(today_min), 42.0, c_text()));
                        ui.vertical(|ui| {
                            ui.spacing_mut().item_spacing.y = 1.0;
                            ui.label(label(
                                &format!("of {} goal", fmt_hm(goal_min)),
                                13.0,
                                c_muted(),
                            ));
                            if remaining > 0 {
                                ui.label(label(
                                    &format!("{} to go", fmt_hm(remaining)),
                                    12.0,
                                    c_dim(),
                                ));
                            } else {
                                ui.label(label("Goal met", 12.0, c_accent()));
                            }
                        });
                    });
                    ui.add_space(10.0);
                    widgets::thin_bar(ui, frac, if remaining > 0 { c_accent() } else { GOOD }, 8.0);
                    ui.add_space(10.0);
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = 8.0;
                        ui.label(num(&format!("{pct}%"), 12.5, c_text()));
                        ui.label(label(
                            &format!(
                                "· {sessions_today} {}",
                                if sessions_today == 1 { "session" } else { "sessions" }
                            ),
                            12.0,
                            c_muted(),
                        ));
                        widgets::right(ui, |ui| {
                            widgets::badge(
                                ui,
                                &format!("{streak} day streak"),
                                if streak > 0 { c_accent() } else { c_dim() },
                            );
                        });
                    });
                    ui.add_space(14.0);
                    if widgets::primary_block(
                        ui,
                        if has_session {
                            "Resume session"
                        } else {
                            "Start focus"
                        },
                        true,
                    )
                    .clicked()
                    {
                        hero_focus = true;
                    }
                    ui.add_space(4.0);
                    ui.horizontal(|ui| {
                        widgets::right(ui, |ui| {
                            if widgets::ghost(ui, "Open plan").clicked() {
                                hero_plan = true;
                            }
                        });
                    });
                });
            }

            ui.add_space(14.0);

            // ----- Next up + guard + momentum, stacked one per row
            {
                let st = &self.st;
                let now_dt = chrono::DateTime::from_timestamp_millis(now)
                    .map(|d| d.with_timezone(&chrono::Local).naive_local())
                    .unwrap_or_else(|| today.and_hms_opt(0, 0, 0).unwrap());
                let next = occurrences_between(
                    &st.schedules,
                    now_dt,
                    now_dt + chrono::Duration::days(8),
                )
                .into_iter()
                .next();
                widgets::card(ui, |ui| match next {
                    Some(occ) => {
                        let accent = crate::theme::kind_color(&occ.kind);
                        let ongoing = occ.start <= now_dt && now_dt < occ.end;
                        let secs = (occ.start - now_dt).num_seconds().max(0);
                        let when = if secs < 3600 {
                            format!("in {}", fmt_clock_secs(secs))
                        } else {
                            format!("in {}", fmt_hm((secs + 30) / 60))
                        };
                        let progress = if ongoing {
                            let total = (occ.end - occ.start).num_seconds().max(1) as f32;
                            ((now_dt - occ.start).num_seconds().max(0) as f32 / total)
                                .clamp(0.0, 1.0)
                        } else {
                            let day_start = today.and_hms_opt(0, 0, 0).unwrap();
                            let span = (occ.start - day_start).num_seconds().max(1) as f32;
                            let done = (now_dt - day_start).num_seconds().max(0) as f32;
                            (done / span).clamp(0.0, 1.0)
                        };
                        ui.horizontal_top(|ui| {
                            ui.spacing_mut().item_spacing.x = 12.0;
                            widgets::accent_rule(ui, accent, 96.0);
                            ui.vertical(|ui| {
                                ui.spacing_mut().item_spacing.y = 2.0;
                                ui.label(kicker(if ongoing {
                                    "Happening now"
                                } else {
                                    "Next up"
                                }));
                                ui.label(strong(&occ.name, 19.0, c_text()));
                                ui.label(num(
                                    &format!(
                                        "{} – {}",
                                        occ.start.format("%H:%M"),
                                        occ.end.format("%H:%M")
                                    ),
                                    12.5,
                                    c_dim(),
                                ));
                                ui.add_space(6.0);
                                widgets::thin_bar(ui, progress, accent, 4.0);
                                ui.add_space(4.0);
                                ui.horizontal(|ui| {
                                    if ongoing {
                                        ui.label(label(
                                            &format!(
                                                "ends in {}",
                                                fmt_clock_secs(
                                                    (occ.end - now_dt).num_seconds().max(0)
                                                )
                                            ),
                                            12.0,
                                            c_muted(),
                                        ));
                                        widgets::right(ui, |ui| {
                                            widgets::badge(ui, "LIVE", accent);
                                        });
                                    } else {
                                        let lead = if occ.start.date() == today {
                                            kind_label(&occ.kind).to_string()
                                        } else {
                                            format!(
                                                "{} · {}",
                                                weekday_short_sun0(
                                                    occ.start
                                                        .date()
                                                        .weekday()
                                                        .num_days_from_sunday()
                                                        as u8
                                                ),
                                                kind_label(&occ.kind)
                                            )
                                        };
                                        ui.label(label(&lead, 12.0, c_muted()));
                                        widgets::right(ui, |ui| {
                                            widgets::badge(ui, &when, accent);
                                        });
                                    }
                                });
                            });
                        });
                    }
                    None => {
                        ui.horizontal_top(|ui| {
                            ui.spacing_mut().item_spacing.x = 12.0;
                            widgets::accent_rule(ui, c_border_hi(), 74.0);
                            ui.vertical(|ui| {
                                ui.spacing_mut().item_spacing.y = 2.0;
                                ui.label(kicker("Next up"));
                                ui.label(strong("Nothing scheduled", 16.0, c_text()));
                                ui.label(label(
                                    "The week is open — lay it out in Plan.",
                                    12.0,
                                    c_muted(),
                                ));
                            });
                        });
                    }
                });
                ui.add_space(12.0);

                // Guard mini card
                let active = crate::views::guard_active(st, now);
                let block = crate::views::active_block_name(st, now);
                let session_locked = st
                    .session
                    .as_ref()
                    .map(|s| s.phase == "focus" && s.paused_at == 0)
                    .unwrap_or(false);
                let (state_text, state_color) = if !st.settings.guard_on {
                    ("Switched off", c_muted())
                } else if session_locked {
                    ("Sites are locked — focus running", c_accent())
                } else if st.manual_until > now {
                    ("Manual lock is up", c_accent())
                } else if block.is_some() {
                    ("A plan block is running", c_accent())
                } else if st.sites.is_empty() {
                    ("Standing by — no sites listed", c_muted())
                } else {
                    ("Standing by", c_muted())
                };
                let draw_guard = |ui: &mut Ui| {
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = 10.0;
                        if active {
                            widgets::tile(ui, "lock", c_accent(), 36.0);
                        } else {
                            widgets::tile(
                                ui,
                                "shield",
                                if st.settings.guard_on { c_muted() } else { c_dim() },
                                36.0,
                            );
                        }
                        ui.vertical(|ui| {
                            ui.spacing_mut().item_spacing.y = 1.0;
                            ui.label(kicker("Guard"));
                            ui.label(strong(state_text, 14.0, state_color));
                        });
                    });
                    ui.add_space(6.0);
                    ui.horizontal(|ui| {
                        let sites = st.sites.len();
                        let apps = st.apps.len();
                        ui.label(label(
                            &format!("{sites} sites · {apps} apps watched"),
                            12.0,
                            c_muted(),
                        ));
                        widgets::right(ui, |ui| {
                            if active {
                                widgets::badge(ui, "active", c_accent());
                            } else if !st.settings.guard_on {
                                widgets::badge(ui, "off", c_dim());
                            } else {
                                widgets::badge(ui, "ready", c_muted());
                            }
                        });
                    });
                };
                if active {
                    widgets::glow_card(ui, c_accent(), 0.55, draw_guard);
                } else {
                    widgets::card(ui, draw_guard);
                }
                ui.add_space(12.0);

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
                let streak_days = st.streak(now);
                let week_sec: i64 = days.iter().map(|(_, s)| *s).sum();
                widgets::card(ui, |ui| {
                    ui.horizontal(|ui| {
                        ui.vertical(|ui| {
                            ui.spacing_mut().item_spacing.y = 2.0;
                            ui.label(kicker("Momentum"));
                            ui.horizontal(|ui| {
                                ui.spacing_mut().item_spacing.x = 6.0;
                                ui.label(num(&streak_days.to_string(), 30.0, c_text()));
                                ui.label(label("day streak", 12.0, c_dim()));
                            });
                        });
                        widgets::right(ui, |ui| {
                            widgets::tile(
                                ui,
                                "flame",
                                if streak_days > 0 { AMBER } else { c_dim() },
                                36.0,
                            );
                        });
                    });
                    ui.add_space(6.0);
                    let (rect, bars_resp) = ui.allocate_exact_size(
                        Vec2::new(ui.available_width(), 68.0),
                        Sense::hover(),
                    );
                    let painter = ui.painter_at(rect);
                    let n = days.len().max(1) as f32;
                    let slot = rect.width() / n;
                    let base_y = rect.bottom() - 16.0;
                    let bar_area = 42.0;
                    let top_y = base_y - bar_area;
                    let hover_pos = ui.ctx().pointer_hover_pos().filter(|p| rect.contains(*p));

                    painter.line_segment(
                        [
                            Pos2::new(rect.left(), base_y + 0.5),
                            Pos2::new(rect.right(), base_y + 0.5),
                        ],
                        Stroke::new(1.0, alpha(Color32::WHITE, 22)),
                    );
                    let goal_frac = (goal_sec as f32 / max_sec as f32).clamp(0.0, 1.0);
                    let goal_y = base_y - bar_area * goal_frac;
                    let mut gx = rect.left();
                    while gx < rect.right() {
                        let x2 = (gx + 5.0).min(rect.right());
                        painter.line_segment(
                            [Pos2::new(gx, goal_y), Pos2::new(x2, goal_y)],
                            Stroke::new(1.0, alpha(c_accent(), 46)),
                        );
                        gx += 9.0;
                    }

                    let mut hover_txt: Option<String> = None;
                    for (i, (key, sec)) in days.iter().enumerate() {
                        let grow = widgets::anim_to(
                            ui,
                            bars_resp.id.with(i),
                            (*sec as f32 / max_sec as f32).clamp(0.0, 1.0),
                            0.55,
                        );
                        let cx = rect.left() + slot * i as f32 + slot * 0.5;
                        let is_today = *key == today_key;
                        let met = *sec >= goal_sec;
                        let col_w = (slot * 0.5).min(18.0);
                        let track = Rect::from_min_max(
                            Pos2::new(cx - col_w * 0.5, top_y),
                            Pos2::new(cx + col_w * 0.5, base_y),
                        );
                        painter.rect_filled(
                            track,
                            CornerRadius::same(5),
                            alpha(Color32::WHITE, if is_today { 12 } else { 7 }),
                        );
                        let h = (grow * bar_area).max(3.0);
                        let bar = Rect::from_min_max(
                            Pos2::new(cx - col_w * 0.5, base_y - h),
                            Pos2::new(cx + col_w * 0.5, base_y),
                        );
                        let hot = hover_pos
                            .map(|p| (p.x - cx).abs() < slot * 0.4)
                            .unwrap_or(false);
                        let color = if met {
                            if hot {
                                c_accent2()
                            } else {
                                c_accent()
                            }
                        } else if is_today {
                            AMBER
                        } else {
                            c_border_hi()
                        };
                        let fill = if hot && !met {
                            mix(color, c_text(), 0.25)
                        } else {
                            color
                        };
                        painter.rect_filled(bar, CornerRadius::same(5), fill);
                        let foot = Rect::from_min_max(
                            Pos2::new(bar.left(), bar.bottom() - 3.0),
                            bar.max,
                        );
                        painter.rect_filled(foot, CornerRadius::same(0), fill);
                        if met && h > 8.0 {
                            let glint = Rect::from_min_size(
                                bar.min + Vec2::new(1.5, 1.5),
                                Vec2::new(
                                    (bar.width() - 3.0).max(1.0),
                                    (h * 0.22).min(5.0),
                                ),
                            );
                            painter.rect_filled(
                                glint,
                                CornerRadius::same(3),
                                alpha(c_accent2(), 150),
                            );
                        }
                        let d = parse_date(key)
                            .map(|d| d.weekday().num_days_from_sunday() as u8)
                            .unwrap_or(0);
                        if hot {
                            hover_txt = Some(if is_today {
                                format!(
                                    "Today · {} focused{}",
                                    fmt_hm(*sec / 60),
                                    if met { " · goal met" } else { "" }
                                )
                            } else {
                                format!(
                                    "{} · {}{}",
                                    weekday_short_sun0(d),
                                    fmt_hm(*sec / 60),
                                    if met { " · goal met" } else { "" }
                                )
                            });
                        }
                        painter.text(
                            Pos2::new(cx, rect.bottom() - 6.0),
                            Align2::CENTER_CENTER,
                            weekday_min_sun0(d),
                            FontId::new(9.5, FontFamily::Proportional),
                            if is_today {
                                c_accent()
                            } else if met {
                                c_muted()
                            } else {
                                c_dim()
                            },
                        );
                    }
                    if let Some(txt) = hover_txt {
                        let _ = bars_resp.on_hover_text(txt);
                    }

                    ui.add_space(4.0);
                    widgets::hline(ui);
                    ui.horizontal_wrapped(|ui| {
                        ui.spacing_mut().item_spacing.x = 5.0;
                        ui.label(strong(&fmt_hm(week_sec / 60), 12.0, c_text()));
                        ui.label(label(
                            &format!("this week · goal {} / day", fmt_hm(goal_sec / 60)),
                            12.0,
                            c_muted(),
                        ));
                    });
                });
            }

            ui.add_space(14.0);

            // ----- Today's plan (timeline)
            let occs = occurrences_on(&self.st.schedules, today);
            let mut go_plan = false;
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 1.0;
                        ui.label(kicker("Today's rhythm"));
                        ui.label(strong("The plan", 17.0, c_text()));
                    });
                    widgets::right(ui, |ui| {
                        if widgets::ghost(ui, "Open week").clicked() {
                            go_plan = true;
                        }
                    });
                });
                ui.add_space(8.0);
                if occs.is_empty() {
                    empty(ui, "No blocks today", "Paint your week once and it shows up here.");
                } else {
                    ui.spacing_mut().item_spacing.y = 0.0;
                    for (idx, occ) in occs.iter().enumerate() {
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
                        let accent = crate::theme::kind_color(&occ.kind);
                        let row_w = ui.available_width();
                        let (row, _) =
                            ui.allocate_exact_size(Vec2::new(row_w, 46.0), Sense::hover());
                        let p = ui.painter_at(row);

                        if live {
                            p.rect_filled(row, CornerRadius::same(12), alpha(c_accent(), 9));
                            p.rect_stroke(
                                row,
                                CornerRadius::same(12),
                                Stroke::new(1.0, alpha(c_accent(), 40)),
                                egui::StrokeKind::Inside,
                            );
                            p.rect_filled(
                                Rect::from_min_size(
                                    Pos2::new(row.left(), row.top() + 12.0),
                                    Vec2::new(3.0, row.height() - 24.0),
                                ),
                                CornerRadius::same(2),
                                c_accent(),
                            );
                        }

                        p.text(
                            Pos2::new(row.left() + 10.0, row.top() + 16.0),
                            Align2::LEFT_CENTER,
                            occ.start.format("%H:%M"),
                            FontId::new(11.5, FontFamily::Monospace),
                            if live {
                                c_accent()
                            } else if past {
                                c_dim()
                            } else {
                                c_muted()
                            },
                        );

                        let rail_x = row.left() + 60.0;
                        let dot_y = row.top() + 16.0;
                        let rail_col = alpha(Color32::WHITE, 18);
                        if idx > 0 {
                            p.line_segment(
                                [
                                    Pos2::new(rail_x, row.top()),
                                    Pos2::new(rail_x, dot_y - 7.0),
                                ],
                                Stroke::new(1.0, rail_col),
                            );
                        }
                        if idx + 1 < occs.len() {
                            p.line_segment(
                                [
                                    Pos2::new(rail_x, dot_y + 7.0),
                                    Pos2::new(rail_x, row.bottom()),
                                ],
                                Stroke::new(1.0, rail_col),
                            );
                        }
                        p.circle_filled(Pos2::new(rail_x, dot_y), 8.0, c_panel());
                        if live {
                            p.circle_stroke(
                                Pos2::new(rail_x, dot_y),
                                6.2,
                                Stroke::new(1.2, alpha(accent, 85)),
                            );
                        }
                        p.circle_filled(
                            Pos2::new(rail_x, dot_y),
                            4.2,
                            if past { alpha(accent, 120) } else { accent },
                        );

                        let (tag_text, tag_col) = if live {
                            ("LIVE".to_string(), c_accent())
                        } else if past {
                            ("DONE".to_string(), c_dim())
                        } else {
                            let secs = ((start_ms - now) / 1000).max(0);
                            (
                                format!("in {}", fmt_duration(secs)),
                                mix(accent, c_text(), 0.15),
                            )
                        };
                        let tag_left = paint_tag(
                            &p,
                            row.right() - 10.0,
                            row.top() + 23.0,
                            &tag_text,
                            tag_col,
                        );

                        let name_x = rail_x + 20.0;
                        let text_w = (tag_left - 10.0 - name_x).max(20.0);
                        p.text(
                            Pos2::new(name_x, row.top() + 15.0),
                            Align2::LEFT_CENTER,
                            ellipsize(&occ.name, text_w, 13.5),
                            FontId::new(13.5, bold_family()),
                            if live {
                                c_accent()
                            } else if past {
                                c_muted()
                            } else {
                                c_text()
                            },
                        );
                        let dur_min = (occ.end - occ.start).num_minutes().max(0);
                        let meta = format!(
                            "{} – {} · {} · {}",
                            occ.start.format("%H:%M"),
                            occ.end.format("%H:%M"),
                            fmt_hm(dur_min),
                            kind_label(&occ.kind)
                        );
                        p.text(
                            Pos2::new(name_x, row.top() + 32.0),
                            Align2::LEFT_CENTER,
                            ellipsize(&meta, text_w, 11.5),
                            FontId::new(11.5, FontFamily::Proportional),
                            if past { c_dim() } else { c_muted() },
                        );
                    }
                }
            });
            if go_plan {
                goto = Some(View::Plan);
            }

            ui.add_space(14.0);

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
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 1.0;
                        ui.label(kicker("One at a time"));
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 8.0;
                            ui.label(strong("Tasks", 17.0, c_text()));
                            let count_txt = if open_count > 0 {
                                format!("{open_count} open")
                            } else {
                                "clear".to_string()
                            };
                            widgets::badge(
                                ui,
                                &count_txt,
                                if open_count > 0 { c_accent() } else { c_dim() },
                            );
                        });
                    });
                    widgets::right(ui, |ui| {
                        if done_count > 0 && widgets::ghost(ui, "Clear done").clicked() {
                            clear_done = true;
                        }
                    });
                });
                ui.add_space(6.0);
                ui.horizontal(|ui| {
                    ui.spacing_mut().item_spacing.x = 8.0;
                    let (ico, _) =
                        ui.allocate_exact_size(Vec2::new(20.0, 38.0), Sense::hover());
                    widgets::paint_icon(ui.painter(), "plus", ico.center(), 16.0, c_muted());
                    let input_w = (ui.available_width() - 78.0).max(140.0);
                    let resp = widgets::text_input_sized(
                        ui,
                        &mut self.task_input,
                        "Add a task and press Enter…",
                        input_w,
                    );
                    let enter =
                        resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                    if widgets::primary(ui, "Add", true).clicked() || enter {
                        add_task = true;
                    }
                });
                ui.add_space(6.0);
                if tasks.is_empty() {
                    empty(ui, "Nothing on the list", "Name the next thing — focus follows it.");
                } else {
                    ui.spacing_mut().item_spacing.y = 2.0;
                    for task in &tasks {
                        let row_w = ui.available_width();
                        let (row_rect, _) =
                            ui.allocate_exact_size(Vec2::new(row_w, 34.0), Sense::hover());
                        let hovered = ui
                            .ctx()
                            .pointer_hover_pos()
                            .map(|p| row_rect.contains(p))
                            .unwrap_or(false);
                        if hovered {
                            ui.painter().rect_filled(
                                row_rect,
                                CornerRadius::same(10),
                                alpha(Color32::WHITE, 6),
                            );
                        }
                        let mut child = ui.new_child(
                            egui::UiBuilder::new()
                                .id_salt(("task_row", task.id.as_str()))
                                .max_rect(row_rect.shrink2(Vec2::new(8.0, 0.0)))
                                .layout(egui::Layout::left_to_right(egui::Align::Center)),
                        );
                        child.spacing_mut().item_spacing.x = 10.0;
                        if widgets::check_circle(&mut child, task.done).clicked() {
                            toggle_id = Some(task.id.clone());
                        }
                        let text_w =
                            (row_rect.width() - 16.0 - 22.0 - 10.0 - 34.0 - 10.0).max(40.0);
                        let txt_str = ellipsize(&task.text, text_w, 13.5);
                        let mut txt = egui::RichText::new(txt_str).size(13.5);
                        txt = if task.done {
                            txt.color(c_dim()).strikethrough()
                        } else {
                            txt.color(c_text())
                        };
                        child.label(txt);
                        if hovered {
                            child.with_layout(
                                egui::Layout::right_to_left(egui::Align::Center),
                                |ui| {
                                    if widgets::icon_button(ui, "×")
                                        .on_hover_text("Remove task")
                                        .clicked()
                                    {
                                        remove_id = Some(task.id.clone());
                                    }
                                },
                            );
                        }
                    }
                }
            });
            if add_task {
                let raw = std::mem::take(&mut self.task_input);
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

            // ----- Session recall note (sessions over 15 minutes)
            if let Some(rec) = &active_recall {
                ui.add_space(14.0);
                let mut save_recall = false;
                let mut dismiss_recall = false;
                widgets::card(ui, |ui| {
                    ui.label(kicker("Session note"));
                    ui.add_space(2.0);
                    ui.label(strong("How did that session go?", 17.0, c_text()));
                    let label_txt = if rec.label.trim().is_empty() {
                        "Focus session".to_string()
                    } else {
                        rec.label.clone()
                    };
                    ui.label(label(
                        &format!("{} · {} · {label_txt}", fmt_hm(rec.sec / 60), "recall"),
                        12.0,
                        c_muted(),
                    ));
                    ui.add_space(8.0);
                    Frame::new()
                        .fill(c_card_hi())
                        .stroke(Stroke::new(1.0, c_border()))
                        .corner_radius(CornerRadius::same(12))
                        .inner_margin(Margin::symmetric(12, 10))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.add(
                                TextEdit::multiline(&mut self.recall_text)
                                    .hint_text(
                                        RichText::new(
                                            "What stuck? What would you change next time?",
                                        )
                                        .color(c_dim()),
                                    )
                                    .frame(Frame::NONE)
                                    .desired_width(f32::INFINITY)
                                    .desired_rows(3)
                                    .text_color(c_text()),
                            );
                        });
                    if self.recall_text.chars().count() > 600 {
                        let cut: String = self.recall_text.chars().take(600).collect();
                        self.recall_text = cut;
                    }
                    ui.add_space(8.0);
                    ui.horizontal(|ui| {
                        if widgets::primary(ui, "Save note", true).clicked() {
                            save_recall = true;
                        }
                        if widgets::ghost(ui, "Not now").clicked() {
                            dismiss_recall = true;
                        }
                    });
                });
                if save_recall {
                    let txt = self.recall_text.trim().chars().take(600).collect::<String>();
                    if let Some(id) = self.recall_for.clone() {
                        if let Some(r) = self.st.sessions.iter_mut().find(|r| r.id == id) {
                            r.recall = txt;
                        }
                        self.save();
                    }
                    self.recall_for = None;
                    self.recall_text.clear();
                } else if dismiss_recall {
                    self.recall_for = None;
                    self.recall_text.clear();
                }
            }

            // ----- End-of-day debrief
            let hour = chrono::DateTime::from_timestamp_millis(now)
                .map(|dt| dt.with_timezone(&chrono::Local).hour())
                .unwrap_or(12);
            let today_actual = self.st.today_minutes(now);
            let show_debrief = saved_debrief.is_some()
                || today_actual > 0
                || hour >= 17
                || self.debrief_day == day_key
                || self.debrief_edit;
            if show_debrief {
                ui.add_space(14.0);
                let mut save_debrief: Option<bool> = None;
                let mut edit_debrief = false;
                let saved = if self.debrief_edit {
                    None
                } else {
                    saved_debrief.as_ref()
                };
                widgets::card(ui, |ui| {
                    if let Some(d) = saved {
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.spacing_mut().item_spacing.y = 1.0;
                                ui.label(kicker("Debrief"));
                                ui.label(strong("Day debriefed", 17.0, c_text()));
                            });
                            widgets::right(ui, |ui| {
                                widgets::badge(ui, "DONE", GOOD);
                            });
                        });
                        ui.add_space(8.0);
                        let mood_label = match d.mood.as_str() {
                            "good" => "Went well",
                            "mixed" => "Mixed",
                            "hard" => "Hard day",
                            _ => "Closed out",
                        };
                        ui.label(strong(mood_label, 14.0, c_text()));
                        if !d.note.trim().is_empty() {
                            ui.add_space(4.0);
                            ui.label(label(&d.note, 13.0, c_muted()));
                        }
                        ui.add_space(8.0);
                        ui.horizontal(|ui| {
                            if widgets::ghost(ui, "Edit").clicked() {
                                edit_debrief = true;
                            }
                            if widgets::ghost(ui, "Plan tomorrow").clicked() {
                                goto = Some(View::Plan);
                            }
                        });
                    } else {
                        ui.label(kicker("Debrief"));
                        ui.add_space(2.0);
                        ui.label(strong("Close the day", 17.0, c_text()));
                        ui.label(label(
                            "A moment to notice what worked, then set up tomorrow.",
                            12.5,
                            c_muted(),
                        ));
                        ui.add_space(10.0);
                        ui.label(strong("How did it go?", 12.5, c_muted()));
                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 8.0;
                            for (id, name) in [
                                ("good", "Went well"),
                                ("mixed", "Mixed"),
                                ("hard", "Hard day"),
                            ] {
                                if widgets::chip(
                                    ui,
                                    name,
                                    self.debrief_mood == id,
                                    c_accent(),
                                )
                                .clicked()
                                {
                                    self.debrief_mood = id.to_string();
                                }
                            }
                        });
                        ui.add_space(10.0);
                        Frame::new()
                            .fill(c_card_hi())
                            .stroke(Stroke::new(1.0, c_border()))
                            .corner_radius(CornerRadius::same(12))
                            .inner_margin(Margin::symmetric(12, 10))
                            .show(ui, |ui| {
                                ui.set_width(ui.available_width());
                                ui.add(
                                    TextEdit::multiline(&mut self.debrief_note)
                                        .hint_text(
                                            RichText::new("Anything worth remembering?")
                                                .color(c_dim()),
                                        )
                                        .frame(Frame::NONE)
                                        .desired_width(f32::INFINITY)
                                        .desired_rows(3)
                                        .text_color(c_text()),
                                );
                            });
                        if self.debrief_note.chars().count() > 600 {
                            let cut: String = self.debrief_note.chars().take(600).collect();
                            self.debrief_note = cut;
                        }
                        ui.add_space(8.0);
                        ui.horizontal(|ui| {
                            ui.label(label("Replan tomorrow", 12.5, c_muted()));
                            widgets::right(ui, |ui| {
                                if widgets::switch(ui, self.debrief_replan, c_accent()).clicked()
                                {
                                    self.debrief_replan = !self.debrief_replan;
                                }
                            });
                        });
                        ui.add_space(10.0);
                        if widgets::primary_block(ui, "Save debrief", true).clicked() {
                            save_debrief = Some(false);
                        }
                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            widgets::right(ui, |ui| {
                                if widgets::ghost(ui, "Save & plan tomorrow").clicked() {
                                    save_debrief = Some(true);
                                }
                            });
                        });
                    }
                });
                if edit_debrief {
                    if let Some(d) = &saved_debrief {
                        self.debrief_mood = d.mood.clone();
                        self.debrief_note = d.note.clone();
                        self.debrief_replan = d.replan;
                    }
                    self.debrief_day = day_key.clone();
                    self.debrief_edit = true;
                }
                if let Some(go_tomorrow) = save_debrief {
                    let note: String = self
                        .debrief_note
                        .trim()
                        .chars()
                        .take(600)
                        .collect();
                    let d = Debrief {
                        mood: if self.debrief_mood.is_empty() {
                            "mixed".to_string()
                        } else {
                            self.debrief_mood.clone()
                        },
                        note,
                        replan: self.debrief_replan,
                        done_at: now_ms(),
                    };
                    self.st.debriefs.insert(day_key.clone(), d);
                    self.debrief_day.clear();
                    self.debrief_edit = false;
                    self.debrief_note.clear();
                    self.save();
                    if go_tomorrow {
                        goto = Some(View::Plan);
                    }
                }
            }

            ui.add_space(12.0);
        });

        if hero_focus {
            goto = Some(View::Focus);
        }
        if hero_plan {
            goto = Some(View::Plan);
        }
        if let Some(v) = goto {
            self.go(v);
        }
    }
}

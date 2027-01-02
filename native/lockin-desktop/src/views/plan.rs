//! Plan: the 7-day timetable, painted with activity brushes and edited in
//! place. Ported from the web grid's paint / erase / move behaviour.

use chrono::{Datelike, Duration, Local, NaiveDate, NaiveDateTime};
use eframe::egui::{
    self, Align2, Color32, CornerRadius, FontId, Frame, Margin, Pos2, Rect, Sense, Stroke,
    StrokeKind, Ui, Vec2,
};
use lockin_core::*;

use crate::app::{App, BlockDrag, BlockDragMode, DragMode, EditBlock, PlanDrag, View};
use crate::theme::*;
use crate::views::empty;
use crate::widgets;

const HOUR_H: f32 = 46.0;
const GUTTER: f32 = 48.0;
const HEAD_H: f32 = 40.0;
const SNAP: i64 = 15;

fn min_h() -> f32 {
    HOUR_H / 60.0
}

#[derive(Clone)]
struct Drawn {
    schedule_id: String,
    name: String,
    kind: String,
    start_label: String,
    end_label: String,
    col: usize,
    top_min: i64,
    rect: Rect,
    live: bool,
    enabled: bool,
}

fn naive_ms(dt: NaiveDateTime) -> i64 {
    dt.and_local_timezone(Local)
        .single()
        .map(|d| d.timestamp_millis())
        .unwrap_or(0)
}

fn hm_label(min: i64) -> String {
    to_hm(min.rem_euclid(1440))
}

fn week_range_label(start: NaiveDate, end: NaiveDate) -> String {
    if start.year() == end.year() && start.month() == end.month() {
        format!(
            "{} {} – {}, {}",
            month_short(start.month()),
            start.day(),
            end.day(),
            end.year()
        )
    } else if start.year() == end.year() {
        format!(
            "{} {} – {} {}, {}",
            month_short(start.month()),
            start.day(),
            month_short(end.month()),
            end.day(),
            end.year()
        )
    } else {
        format!(
            "{} {}, {} – {} {}, {}",
            month_short(start.month()),
            start.day(),
            start.year(),
            month_short(end.month()),
            end.day(),
            end.year()
        )
    }
}

fn legend_item(ui: &mut Ui, color: Color32, text: &str) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 5.0;
        let (rect, _) = ui.allocate_exact_size(Vec2::splat(8.0), Sense::hover());
        ui.painter().rect_filled(
            Rect::from_center_size(rect.center(), Vec2::splat(7.0)),
            CornerRadius::same(2),
            color,
        );
        ui.label(label(text, 11.0, c_muted()));
    });
}

/// A calm palette chip with a kind-colored dot, matching the webview brush pills.
fn brush_chip(ui: &mut Ui, text: &str, color: Color32, selected: bool, erase: bool) -> egui::Response {
    let galley = ui.painter().layout_no_wrap(
        text.to_owned(),
        widgets::font_id(12.0, selected),
        c_muted(),
    );
    let pad = 12.0;
    let dot = 9.0;
    let gap = 7.0;
    let (rect, resp) = ui.allocate_exact_size(
        Vec2::new(pad * 2.0 + dot + gap + galley.size().x, 30.0),
        Sense::click(),
    );
    let hov = widgets::anim_to(
        ui,
        resp.id.with("brush"),
        if resp.hovered() { 1.0 } else { 0.0 },
        0.13,
    );
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    let p = ui.painter();
    let rr = CornerRadius::same(99);
    let fill = if selected {
        alpha(color, 22)
    } else {
        mix(alpha(Color32::WHITE, 8), alpha(Color32::WHITE, 15), hov)
    };
    let stroke = if selected {
        alpha(color, 140)
    } else {
        mix(c_border(), c_border_hi(), hov)
    };
    p.rect_filled(rect, rr, fill);
    p.rect_stroke(rect, rr, Stroke::new(1.0, stroke), StrokeKind::Inside);
    let dot_center = Pos2::new(rect.left() + pad + dot * 0.5, rect.center().y);
    if erase {
        p.rect_stroke(
            Rect::from_center_size(dot_center, Vec2::splat(dot)),
            CornerRadius::same(2),
            Stroke::new(
                1.2,
                alpha(color, if selected { 235 } else { 160 }),
            ),
            StrokeKind::Inside,
        );
    } else {
        p.rect_filled(
            Rect::from_center_size(dot_center, Vec2::splat(dot - 1.0)),
            CornerRadius::same(2),
            color,
        );
    }
    let text_col = if selected {
        if erase {
            mix(c_text(), RED, 0.25)
        } else {
            c_text()
        }
    } else {
        mix(c_muted(), c_text(), hov)
    };
    p.text(
        Pos2::new(rect.left() + pad + dot + gap, rect.center().y),
        Align2::LEFT_CENTER,
        text,
        widgets::font_id(12.0, selected),
        text_col,
    );
    resp
}

fn add_chip(ui: &mut Ui, text: &str) -> egui::Response {
    let galley = ui
        .painter()
        .layout_no_wrap(text.to_owned(), widgets::font_id(12.0, false), c_muted());
    let pad = 12.0;
    let plus = 11.0;
    let gap = 6.0;
    let (rect, resp) = ui.allocate_exact_size(
        Vec2::new(pad * 2.0 + plus + gap + galley.size().x, 30.0),
        Sense::click(),
    );
    let hov = widgets::anim_to(
        ui,
        resp.id.with("add"),
        if resp.hovered() { 1.0 } else { 0.0 },
        0.13,
    );
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    let p = ui.painter();
    let rr = CornerRadius::same(99);
    p.rect_filled(
        rect,
        rr,
        mix(alpha(Color32::WHITE, 4), alpha(Color32::WHITE, 12), hov),
    );
    p.rect_stroke(
        rect,
        rr,
        Stroke::new(1.0, mix(c_border(), c_border_hi(), hov)),
        StrokeKind::Inside,
    );
    widgets::paint_icon(
        p,
        "plus",
        Pos2::new(rect.left() + pad + plus * 0.5, rect.center().y),
        plus,
        c_accent(),
    );
    p.text(
        Pos2::new(rect.left() + pad + plus + gap, rect.center().y),
        Align2::LEFT_CENTER,
        text,
        widgets::font_id(12.0, false),
        mix(c_muted(), c_text(), hov),
    );
    resp
}

fn hint_footer(ui: &mut Ui, text: &str) {
    let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 34.0), Sense::hover());
    let p = ui.painter();
    let rr = CornerRadius::same(R_SM);
    p.rect_filled(rect, rr, c_panel());
    p.rect_stroke(rect, rr, Stroke::new(1.0, c_border()), StrokeKind::Inside);
    widgets::paint_icon(
        p,
        "spark",
        Pos2::new(rect.left() + 16.0, rect.center().y),
        13.0,
        alpha(c_accent(), 190),
    );
    let clip = Rect::from_min_max(
        Pos2::new(rect.left() + 28.0, rect.top()),
        Pos2::new(rect.right() - 10.0, rect.bottom()),
    );
    p.with_clip_rect(clip).text(
        Pos2::new(rect.left() + 30.0, rect.center().y),
        Align2::LEFT_CENTER,
        text,
        FontId::proportional(11.5),
        c_muted(),
    );
}

/// Human-readable week plan for sharing (copy to clipboard).
fn plan_summary_text(schedules: &[Schedule], dates: &[NaiveDate]) -> String {
    let mut out = format!(
        "Lockin plan · {}\n",
        week_range_label(dates[0], dates[6])
    );
    for d in dates {
        let occs = occurrences_on(schedules, *d);
        let mins = planned_minutes(&occs);
        out.push_str(&format!(
            "\n{} · {}\n",
            long_date(*d),
            if occs.is_empty() {
                "rest".to_string()
            } else {
                format!("{} blocks · {}", occs.len(), fmt_hm(mins))
            }
        ));
        for o in occs {
            out.push_str(&format!(
                "  {} - {}  {} ({})\n",
                o.start.format("%H:%M"),
                o.end.format("%H:%M"),
                o.name,
                kind_label(&o.kind)
            ));
        }
    }
    out
}

impl App {
    pub fn view_plan(&mut self, ui: &mut Ui) {
        let now = now_ms();
        let today = today_date();

        // Resolve the active brush so one is always selected.
        let brushes = palette_brushes(
            &self.st.schedules,
            &self.st.activities,
            self.st.settings.remind_before,
        );
        if self
            .brush_id
            .as_ref()
            .map(|id| !brushes.iter().any(|b| &b.id == id))
            .unwrap_or(true)
        {
            self.brush_id = brushes.first().map(|b| b.id.clone());
        }
        let active_brush = self
            .brush_id
            .as_ref()
            .and_then(|id| brushes.iter().find(|b| &b.id == id))
            .cloned();

        let ws = week_start_date(today, self.st.settings.week_start);
        let week0 = ws + Duration::days(self.plan_week * 7);
        let dates: Vec<NaiveDate> = (0..7).map(|i| week0 + Duration::days(i)).collect();
        let this_week = self.plan_week == 0;
        let preview_range = week_range_label(dates[0], dates[6]);
        let range_label = preview_range.clone();

        // Day tools target: today when this week is on screen, else the first day.
        let default_anchor = if dates.contains(&today) { today } else { dates[0] };
        let anchor_key = ui.data_mut(|d| {
            let v = d.get_temp_mut_or_default::<String>(egui::Id::new("plan_anchor"));
            if parse_date(v).map(|d| !dates.contains(&d)).unwrap_or(true) {
                *v = date_key(default_anchor);
            }
            v.clone()
        });
        let anchor = parse_date(&anchor_key).unwrap_or(default_anchor);
        let mut copy_mask: u8 =
            ui.data_mut(|d| *d.get_temp_mut_or_default::<u8>(egui::Id::new("plan_copy_mask")));

        let grid_start = dates[0].and_hms_opt(0, 0, 0).unwrap();
        let grid_end = grid_start + Duration::days(7);
        let week_occs = occurrences_between(&self.st.schedules, grid_start, grid_end);
        let planned_min = planned_minutes(&week_occs);
        let study_min = kind_minutes(&week_occs, KIND_STUDY);
        let mut rotation: Vec<String> = Vec::new();
        for occ in &week_occs {
            if !rotation.contains(&occ.schedule_id) {
                rotation.push(occ.schedule_id.clone());
            }
        }
        let active_count = rotation.len();
        let planned_h = fmt_hm(planned_min);
        let study_h = fmt_hm(study_min);
        let anchor_occs = occurrences_on(&self.st.schedules, anchor);
        let anchor_mins = planned_minutes(&anchor_occs);
        let sleep_mins = kind_minutes(&anchor_occs, KIND_SLEEP);
        let study_anchor_mins = kind_minutes(&anchor_occs, KIND_STUDY);
        let minimums_on = self.st.settings.minimums.on;
        let minimums_sleep = self.st.settings.minimums.sleep;
        let minimums_study = self.st.settings.minimums.study;

        let mut do_new = false;
        let mut do_ai_plan = false;
        let mut go_settings = false;
        let mut apply_copy: Option<Vec<NaiveDate>> = None;
        let mut apply_weekly = false;
        let mut apply_all = false;
        let mut apply_undo = false;
        let mut do_share = false;
        let mut do_export = false;

        widgets::scroll(ui, |ui| {
            widgets::page_header_full(
                ui,
                Some("Plan"),
                "The shape of your week.",
                "Blocks become guard rails: while a block runs, your listed sites stay shut.",
            );
            ui.add_space(12.0);
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing = Vec2::new(8.0, 8.0);
                if widgets::primary(ui, "+ New block", true).clicked() {
                    do_new = true;
                }
                if widgets::ghost(ui, "Plan with AI").clicked() {
                    do_ai_plan = true;
                }
                Frame::new()
                    .fill(c_panel())
                    .stroke(Stroke::new(1.0, c_border()))
                    .corner_radius(CornerRadius::same(13))
                    .inner_margin(Margin::symmetric(6, 4))
                    .show(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 4.0;
                            if widgets::step_button(ui, "‹", true)
                                .on_hover_text("Previous week")
                                .clicked()
                            {
                                self.plan_week -= 1;
                            }
                            if widgets::toggle_chip(ui, "Today", this_week, c_accent())
                                .on_hover_text("Jump to this week")
                                .clicked()
                            {
                                self.plan_week = 0;
                            }
                            if widgets::step_button(ui, "›", true)
                                .on_hover_text("Next week")
                                .clicked()
                            {
                                self.plan_week += 1;
                            }
                            ui.add_space(3.0);
                            let (ir, _) =
                                ui.allocate_exact_size(Vec2::splat(13.0), Sense::hover());
                            widgets::paint_icon(
                                ui.painter(),
                                "calendar",
                                ir.center(),
                                13.0,
                                alpha(c_muted(), 190),
                            );
                            ui.label(label(&preview_range, 12.0, c_muted()));
                        });
                    });
            });
            ui.add_space(12.0);

            // ----- Week at a glance
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 1.0;
                        ui.label(kicker("Week at a glance"));
                        ui.label(strong(&range_label, 17.0, c_text()));
                    });
                    widgets::right(ui, |ui| {
                        widgets::badge(ui, &format!("{active_count} in rotation"), c_accent());
                    });
                });
                ui.add_space(10.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing.x = 10.0;
                    ui.label(num(&planned_h, 28.0, c_text()));
                    ui.label(label("planned", 12.5, c_muted()));
                    ui.label(label("·", 12.5, c_dim()));
                    ui.label(num(&study_h, 28.0, c_text()));
                    ui.label(label("study", 12.5, c_muted()));
                });
                ui.add_space(6.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(10.0, 4.0);
                    for (k, lbl, _) in kind_list() {
                        legend_item(ui, crate::theme::kind_color(k), lbl);
                    }
                });
            });
            ui.add_space(12.0);

            // ----- Daily minimums line for the anchor day
            if minimums_on {
                widgets::card(ui, |ui| {
                    ui.horizontal(|ui| {
                        ui.label(kicker(&format!(
                            "Minimums · {}",
                            weekday_full(anchor.weekday().num_days_from_sunday() as u8)
                        )));
                        widgets::right(ui, |ui| {
                            if widgets::ghost(ui, "Adjust").clicked() {
                                go_settings = true;
                            }
                        });
                    });
                    ui.add_space(6.0);
                    ui.horizontal_wrapped(|ui| {
                        ui.spacing_mut().item_spacing.x = 8.0;
                        for (name, minutes, floor) in [
                            ("Sleep", sleep_mins, minimums_sleep),
                            ("Study", study_anchor_mins, minimums_study),
                        ] {
                            let met = minutes >= floor;
                            ui.label(label(name, 12.5, c_muted()));
                            ui.label(strong(
                                &fmt_hm(minutes),
                                13.0,
                                if met { GOOD } else { c_text() },
                            ));
                            ui.label(label(&format!("of {}", fmt_hm(floor)), 12.0, c_dim()));
                            if met {
                                ui.label(strong("met", 11.5, GOOD));
                            }
                        }
                    });
                    ui.add_space(2.0);
                    ui.label(label(
                        "A floor, not a target. Counts blocks tagged Sleep or Study.",
                        11.5,
                        c_dim(),
                    ));
                });
                ui.add_space(12.0);
            }

            // ----- Palette
            let mut pick_brush: Option<String> = None;
            let mut toggle_erase = false;
            let mut open_activity = false;
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    let (ir, _) = ui.allocate_exact_size(Vec2::splat(14.0), Sense::hover());
                    widgets::paint_icon(
                        ui.painter(),
                        "grid",
                        ir.center(),
                        14.0,
                        alpha(c_accent(), 210),
                    );
                    ui.label(kicker("Activity presets"));
                    widgets::right(ui, |ui| {
                        ui.spacing_mut().item_spacing.x = 4.0;
                        if self.erase {
                            ui.label(label("Erase mode", 12.0, RED));
                        } else if let Some(b) = &active_brush {
                            ui.label(strong(&b.name, 12.0, crate::theme::kind_color(&b.kind)));
                            ui.label(label("Painting", 12.0, c_dim()));
                        } else {
                            ui.label(label(
                                "Pick a brush, then drag on the grid.",
                                11.5,
                                c_dim(),
                            ));
                        }
                    });
                });
                ui.add_space(3.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(7.0, 7.0);
                    for b in &brushes {
                        let on = !self.erase && self.brush_id.as_deref() == Some(b.id.as_str());
                        if brush_chip(ui, &b.name, crate::theme::kind_color(&b.kind), on, false)
                            .on_hover_text(format!("Paint {}", b.name))
                            .clicked()
                        {
                            pick_brush = Some(b.id.clone());
                        }
                    }
                    if brush_chip(ui, "Erase", RED, self.erase, true)
                        .on_hover_text("Drag over blocks to erase them")
                        .clicked()
                    {
                        toggle_erase = true;
                    }
                    if add_chip(ui, "New activity")
                        .on_hover_text("Add a new activity preset")
                        .clicked()
                    {
                        open_activity = true;
                    }
                });
            });
            if let Some(id) = pick_brush {
                self.brush_id = Some(id);
                self.erase = false;
            }
            if toggle_erase {
                self.erase = !self.erase;
            }
            if open_activity {
                self.show_activity = true;
                self.activity_error.clear();
                self.last_removed_activity = None;
            }
            ui.add_space(12.0);

            // ----- Day tools: copy, repeat, share
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 1.0;
                        ui.label(kicker("Day tools"));
                        ui.label(strong("Copy, repeat, share", 17.0, c_text()));
                    });
                    widgets::right(ui, |ui| {
                        widgets::badge(
                            ui,
                            &format!(
                                "{} block{} · {}",
                                anchor_occs.len(),
                                if anchor_occs.len() == 1 { "" } else { "s" },
                                fmt_hm(anchor_mins)
                            ),
                            if anchor_occs.is_empty() { c_dim() } else { c_accent() },
                        );
                    });
                });
                ui.add_space(8.0);
                ui.label(label("Start from", 11.5, c_muted()));
                ui.add_space(2.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
                    for d in &dates {
                        let on = *d == anchor;
                        let today_mark = if *d == today { " · today" } else { "" };
                        let txt = format!(
                            "{} {}{}",
                            weekday_min_sun0(d.weekday().num_days_from_sunday() as u8),
                            d.day(),
                            today_mark
                        );
                        if widgets::small_chip(ui, &txt, on).clicked() {
                            ui.data_mut(|m| {
                                m.insert_temp(egui::Id::new("plan_anchor"), date_key(*d))
                            });
                        }
                    }
                });
                ui.add_space(8.0);
                ui.label(label("Copy these blocks to", 11.5, c_muted()));
                ui.add_space(2.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
                    for d in &dates {
                        if *d == anchor {
                            continue;
                        }
                        let wd = d.weekday().num_days_from_sunday() as u8;
                        let bit = 1u8 << wd;
                        let on = copy_mask & bit != 0;
                        if widgets::small_chip(
                            ui,
                            &format!("{} {}", weekday_min_sun0(wd), d.day()),
                            on,
                        )
                        .clicked()
                        {
                            copy_mask ^= bit;
                        }
                    }
                });
                let target_dates: Vec<NaiveDate> = dates
                    .iter()
                    .filter(|d| {
                        let wd = d.weekday().num_days_from_sunday() as u8;
                        copy_mask & (1u8 << wd) != 0 && **d != anchor
                    })
                    .copied()
                    .collect();
                let can_copy = !anchor_occs.is_empty() && !target_dates.is_empty();
                let copy_label = if target_dates.is_empty() {
                    "Copy to selected days".to_string()
                } else {
                    format!(
                        "Copy to {} day{}",
                        target_dates.len(),
                        if target_dates.len() == 1 { "" } else { "s" }
                    )
                };
                ui.add_space(10.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(8.0, 8.0);
                    if widgets::primary(ui, &copy_label, can_copy).clicked() && can_copy {
                        apply_copy = Some(target_dates.clone());
                    }
                    if widgets::ghost(ui, "Repeat weekly").clicked() && !anchor_occs.is_empty() {
                        apply_weekly = true;
                    }
                    if widgets::ghost(ui, "Same every day").clicked() && !anchor_occs.is_empty() {
                        apply_all = true;
                    }
                });
                ui.add_space(6.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(8.0, 6.0);
                    if widgets::ghost(ui, "Copy summary").clicked() {
                        do_share = true;
                    }
                    if widgets::ghost(ui, "Export JSON").clicked() {
                        do_export = true;
                    }
                    if self.plan_undo.is_some() && widgets::ghost(ui, "Undo").clicked() {
                        apply_undo = true;
                    }
                });
                ui.add_space(2.0);
                ui.label(label(
                    "Blocks only. Tasks stay put. Existing blocks win over a copy.",
                    11.5,
                    c_dim(),
                ));
            });
            ui.add_space(12.0);

            // ----- Board (its own scroll region, opened at ~06:30)
            let hint = if self.erase {
                "Erase mode: drag over blocks to trim them, or click a block to remove it."
                    .to_string()
            } else if let Some(b) = &active_brush {
                format!(
                    "Painting \"{}\": drag on the grid (across days too). Click a block to edit, drag its edges to resize.",
                    b.name
                )
            } else {
                "Drag on the grid to add a block, or pick a brush above.".to_string()
            };
            widgets::card(ui, |ui| {
                board(self, ui, &dates, active_brush.as_ref(), now);
            });
            ui.add_space(8.0);
            hint_footer(ui, &hint);
            ui.add_space(10.0);
        });

        ui.data_mut(|d| d.insert_temp(egui::Id::new("plan_copy_mask"), copy_mask));

        if do_new {
            let wd = today.weekday().num_days_from_sunday() as u8;
            self.edit = Some(EditBlock::new_default(wd, 9 * 60, 10 * 60));
        }
        if do_ai_plan {
            let ws = self.st.settings.week_start;
            self.ai_state.open_plan(self.plan_week, ws);
        }
        if apply_undo {
            if let Some(snapshot) = self.plan_undo.take() {
                self.st.schedules = snapshot;
                self.save();
                self.toast("Plan change undone.");
            }
        }
        if apply_weekly {
            self.plan_undo = Some(self.st.schedules.clone());
            let n = repeat_day_weekly(&mut self.st.schedules, anchor);
            self.save();
            self.toast(format!(
                "Repeating {} every week · {n} block{}.",
                weekday_full(anchor.weekday().num_days_from_sunday() as u8),
                if n == 1 { "" } else { "s" }
            ));
        }
        if apply_all {
            self.plan_undo = Some(self.st.schedules.clone());
            let n = repeat_day_every_day(&mut self.st.schedules, anchor);
            self.save();
            self.toast(format!(
                "Using this day for all seven days · {n} block{}.",
                if n == 1 { "" } else { "s" }
            ));
        }
        if let Some(targets) = apply_copy {
            self.plan_undo = Some(self.st.schedules.clone());
            let drafts = copy_day_blocks(&self.st.schedules, anchor, &targets);
            let added = drafts.len();
            self.st.schedules.extend(drafts);
            self.save();
            let n = targets.len();
            self.toast(format!(
                "Copied {added} block{} to {n} day{}.",
                if added == 1 { "" } else { "s" },
                if n == 1 { "" } else { "s" }
            ));
        }
        if do_share {
            let text = plan_summary_text(&self.st.schedules, &dates);
            ui.ctx().copy_text(text);
            self.toast("Plan summary copied to clipboard.");
        }
        if do_export {
            let path = crate::store::data_dir().join("lockin-plan.json");
            match serde_json::to_string_pretty(&self.st.schedules)
                .map_err(|e| e.to_string())
                .and_then(|raw| {
                    if let Some(dir) = path.parent() {
                        let _ = std::fs::create_dir_all(dir);
                    }
                    std::fs::write(&path, raw).map_err(|e| e.to_string())
                }) {
                Ok(()) => self.toast(format!("Plan exported to {}", path.display())),
                Err(e) => self.toast(format!("Could not export plan: {e}")),
            }
        }
        if go_settings {
            self.go(View::Settings);
        }
    }
}

fn board(
    app: &mut App,
    ui: &mut Ui,
    dates: &[NaiveDate],
    active_brush: Option<&Brush>,
    now: i64,
) {
    let width = ui.available_width().max(480.0);
    let grid_h = HEAD_H + 24.0 * HOUR_H;
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(width, grid_h), Sense::click_and_drag());
    let x0 = rect.left() + GUTTER;
    let y0 = rect.top() + HEAD_H;
    let col_w = (rect.width() - GUTTER) / 7.0;
    let mh = min_h();
    let body_bottom = rect.bottom();
    let body_right = rect.right();

    let col_at = |x: f32| -> usize { (((x - x0) / col_w).floor() as i64).clamp(0, 6) as usize };
    let min_at = |y: f32| -> i64 {
        let m = ((y - y0) / mh).floor() as i64;
        (m / SNAP * SNAP).clamp(0, 1440 - SNAP)
    };

    // ----- Build drawn blocks
    let grid_start = dates[0].and_hms_opt(0, 0, 0).unwrap();
    let grid_end = grid_start + Duration::days(7);
    let occs = occurrences_between(&app.st.schedules, grid_start, grid_end);
    let mut drawn: Vec<Drawn> = Vec::new();
    for occ in &occs {
        let a_all = (occ.start - grid_start).num_minutes();
        let b_all = (occ.end - grid_start).num_minutes();
        let a = a_all.clamp(0, 7 * 1440);
        let b = b_all.clamp(0, 7 * 1440);
        if b <= a {
            continue;
        }
        let col = ((a / 1440) as usize).min(6);
        let top_min = a % 1440;
        let height_min = (b - a).min(1440 - top_min).max(1);
        let x = x0 + col as f32 * col_w + 2.0;
        let y = y0 + top_min as f32 * mh + 1.0;
        let w = (col_w - 4.0).max(12.0);
        let h = ((height_min as f32) * mh - 2.0).max(18.0);
        let live = naive_ms(occ.start) <= now && now < naive_ms(occ.end);
        let enabled = app
            .st
            .schedules
            .iter()
            .find(|s| s.id == occ.schedule_id)
            .map(|s| s.enabled)
            .unwrap_or(true);
        drawn.push(Drawn {
            schedule_id: occ.schedule_id.clone(),
            name: occ.name.clone(),
            kind: kind_of(&occ.kind).to_string(),
            start_label: occ.start.format("%H:%M").to_string(),
            end_label: occ.end.format("%H:%M").to_string(),
            col,
            top_min,
            rect: Rect::from_min_size(Pos2::new(x, y), Vec2::new(w, h)),
            live,
            enabled,
        });
    }
    drawn.sort_by_key(|d| (d.top_min, d.col));

    // ----- Pointer state
    let (pressed, released, down, pos, press_pos) = ui.input(|i| {
        (
            i.pointer.primary_pressed(),
            i.pointer.primary_released(),
            i.pointer.primary_down(),
            i.pointer.interact_pos(),
            i.pointer.press_origin(),
        )
    });
    let pinned: Vec<String> = app
        .st
        .schedules
        .iter()
        .filter(|s| s.date.is_some())
        .map(|s| s.id.clone())
        .collect();

    // Start an interaction on press.
    if pressed && app.drag.is_none() && app.block_drag.is_none() {
        if let Some(p) = pos.or(press_pos) {
            let in_body = p.x >= x0 && p.x <= body_right && p.y >= y0 && p.y <= body_bottom;
            if in_body {
                let col = col_at(p.x);
                let anchor = min_at(p.y);
                let hit = drawn.iter().rev().find(|d| d.rect.contains(p)).cloned();
                if app.erase {
                    app.drag = Some(PlanDrag {
                        anchor_col: col,
                        anchor_min: anchor,
                        cur_col: col,
                        cur_min: anchor,
                        moved: false,
                        start_x: p.x,
                        start_y: p.y,
                        mode: DragMode::Erase,
                    });
                } else if let Some(block) = hit {
                    if let Some(sch) = app
                        .st
                        .schedules
                        .iter()
                        .find(|s| s.id == block.schedule_id)
                        .cloned()
                    {
                        let ost = sch.start_min().unwrap_or(0);
                        let oend = ost + sch.span_minutes();
                        let mode = if p.y >= block.rect.bottom() - 8.0 {
                            BlockDragMode::End
                        } else if p.y <= block.rect.top() + 8.0 {
                            BlockDragMode::Start
                        } else {
                            BlockDragMode::Move
                        };
                        app.block_drag = Some(BlockDrag {
                            id: sch.id.clone(),
                            orig_col: block.col,
                            orig_start: ost,
                            orig_end: oend,
                            orig_days: sch.days.clone(),
                            mode,
                            start_pos: p,
                            moved: false,
                            target_col: block.col,
                            new_start: ost,
                            new_end: oend,
                            new_days: sch.days.clone(),
                        });
                    }
                } else {
                    app.drag = Some(PlanDrag {
                        anchor_col: col,
                        anchor_min: anchor,
                        cur_col: col,
                        cur_min: anchor,
                        moved: false,
                        start_x: p.x,
                        start_y: p.y,
                        mode: DragMode::Paint,
                    });
                }
            }
        }
    }

    // Update active drags.
    if let Some(drag) = app.drag.as_mut() {
        if let Some(p) = pos {
            if down || released {
                if !drag.moved {
                    let dx = p.x - drag.start_x;
                    let dy = p.y - drag.start_y;
                    if dx * dx + dy * dy > 25.0 {
                        drag.moved = true;
                    }
                }
                if drag.moved {
                    let cm = min_at(p.y);
                    let cm = if cm == drag.anchor_min {
                        if p.y >= drag.start_y {
                            (drag.anchor_min + SNAP).min(1440 - SNAP)
                        } else {
                            (drag.anchor_min - SNAP).max(0)
                        }
                    } else {
                        cm
                    };
                    drag.cur_min = cm;
                    drag.cur_col = col_at(p.x);
                    ui.ctx().request_repaint();
                }
            }
        }
    }
    if let Some(bd) = app.block_drag.as_mut() {
        if let Some(p) = pos {
            if down || released {
                if !bd.moved {
                    let dx = p.x - bd.start_pos.x;
                    let dy = p.y - bd.start_pos.y;
                    if dx * dx + dy * dy > 25.0 {
                        bd.moved = true;
                    }
                }
                if bd.moved {
                    let delta = (((p.y - bd.start_pos.y) / mh) / SNAP as f32).round() as i64 * SNAP;
                    let is_pinned = pinned.iter().any(|id| id == &bd.id);
                    match bd.mode {
                        BlockDragMode::Move => {
                            bd.target_col = if is_pinned { bd.orig_col } else { col_at(p.x) };
                            let dur = (bd.orig_end - bd.orig_start).max(SNAP);
                            let ns = (bd.orig_start + delta).clamp(0, (1440 - dur).max(0));
                            bd.new_start = ns;
                            bd.new_end = ns + dur;
                            if bd.target_col != bd.orig_col {
                                let from_wd = dates[bd.orig_col].weekday().num_days_from_sunday() as u8;
                                let to_wd = dates[bd.target_col].weekday().num_days_from_sunday() as u8;
                                let mut nd: Vec<u8> = bd
                                    .orig_days
                                    .iter()
                                    .map(|d| if *d == from_wd { to_wd } else { *d })
                                    .collect();
                                if from_wd == to_wd && !nd.contains(&to_wd) {
                                    nd.push(to_wd);
                                }
                                nd.sort_unstable();
                                nd.dedup();
                                if nd.is_empty() {
                                    nd.push(to_wd);
                                }
                                bd.new_days = nd;
                            } else {
                                bd.new_days = bd.orig_days.clone();
                            }
                        }
                        BlockDragMode::Start => {
                            bd.new_start = (bd.orig_start + delta).clamp(0, bd.orig_end - SNAP);
                            bd.new_end = bd.orig_end;
                        }
                        BlockDragMode::End => {
                            let cap = 1440.max(bd.orig_end);
                            bd.new_end = (bd.orig_end + delta).clamp(bd.orig_start + SNAP, cap);
                            bd.new_start = bd.orig_start;
                        }
                    }
                    ui.ctx().request_repaint();
                }
            }
        }
    }

    // Finalize on release (also catches a release that happened off-window).
    let finish = released || (!down && (app.drag.is_some() || app.block_drag.is_some()));
    if finish {
        if let Some(drag) = app.drag.take() {
            if drag.moved {
                let lo = drag.anchor_col.min(drag.cur_col);
                let hi = drag.anchor_col.max(drag.cur_col);
                let a = drag.anchor_min.min(drag.cur_min);
                let b = drag.anchor_min.max(drag.cur_min);
                let mut days: Vec<u8> = (lo..=hi)
                    .map(|i| dates[i].weekday().num_days_from_sunday() as u8)
                    .collect();
                days.sort_unstable();
                days.dedup();
                match drag.mode {
                    DragMode::Erase => {
                        let n = app.st.erase_range(&days, a, b);
                        if n > 0 {
                            app.save();
                            app.toast(if n == 1 { "Block erased." } else { "Blocks trimmed." });
                            ui.ctx().request_repaint();
                        }
                    }
                    DragMode::Paint => {
                        if let Some(brush) = active_brush {
                            if app.st.paint_range(brush, &days, a, b, now_ms()).is_some() {
                                app.save();
                                ui.ctx().request_repaint();
                            }
                        } else {
                            app.edit = Some(EditBlock {
                                days: day_flags(&days),
                                ..EditBlock::new_default(0, a, b)
                            });
                        }
                    }
                }
            } else {
                // A plain click.
                let wd = dates[drag.anchor_col].weekday().num_days_from_sunday() as u8;
                match drag.mode {
                    DragMode::Erase => {
                        let p = Pos2::new(drag.start_x, drag.start_y);
                        if let Some(block) = drawn.iter().rev().find(|d| d.rect.contains(p)).cloned() {
                            app.st.delete_schedule(&block.schedule_id);
                            app.save();
                            app.toast("Block erased.");
                            ui.ctx().request_repaint();
                        }
                    }
                    DragMode::Paint => {
                        if let Some(brush) = active_brush {
                            let a = drag.anchor_min.min(1440 - 30);
                            let b = a + 30;
                            if app.st.paint_range(brush, &[wd], a, b, now_ms()).is_some() {
                                app.save();
                                ui.ctx().request_repaint();
                            }
                        } else {
                            app.edit = Some(EditBlock {
                                days: day_flags(&[wd]),
                                ..EditBlock::new_default(wd, drag.anchor_min, (drag.anchor_min + 60).min(1440))
                            });
                        }
                    }
                }
            }
        }
        if let Some(bd) = app.block_drag.take() {
            if bd.moved {
                if let Some(idx) = app.st.schedules.iter().position(|s| s.id == bd.id) {
                    let mut sch = app.st.schedules[idx].clone();
                    let is_pinned = sch.date.is_some();
                    if bd.mode == BlockDragMode::Move {
                        if is_pinned {
                            if bd.target_col != bd.orig_col {
                                sch.date = Some(date_key(dates[bd.target_col]));
                                sch.days = vec![dates[bd.target_col].weekday().num_days_from_sunday() as u8];
                            }
                        } else {
                            sch.days = bd.new_days.clone();
                        }
                    }
                    sch.start = hm_label(bd.new_start % 1440);
                    sch.end = hm_label(bd.new_end % 1440);
                    if app.st.update_schedule(sch) {
                        app.save();
                        app.toast("Block updated.");
                        ui.ctx().request_repaint();
                    }
                }
            } else if let Some(sch) = app.st.schedules.iter().find(|s| s.id == bd.id).cloned() {
                app.edit = Some(EditBlock::from_schedule(&sch));
            }
        }
    }

    // ----- Paint
    let painter = ui.painter_at(rect);

    // Canvas background + outline.
    painter.rect_filled(rect, CornerRadius::same(14), Color32::from_rgb(9, 11, 15));
    painter.rect_stroke(
        rect,
        CornerRadius::same(14),
        Stroke::new(1.0, c_border()),
        StrokeKind::Inside,
    );

    // Clip the grid body so long blocks never bleed into the header.
    let body_clip = Rect::from_min_max(Pos2::new(rect.left(), y0), Pos2::new(rect.right(), rect.bottom()));
    let gp = painter.with_clip_rect(body_clip);

    // Today column / weekend tint.
    let today_key = today_key();
    let today_idx = dates.iter().position(|d| date_key(*d) == today_key);
    for (i, d) in dates.iter().enumerate() {
        let cx = x0 + i as f32 * col_w;
        let is_weekend = matches!(d.weekday().num_days_from_sunday(), 0 | 6);
        if today_idx == Some(i) {
            gp.rect_filled(
                Rect::from_min_size(Pos2::new(cx, y0), Vec2::new(col_w, 24.0 * HOUR_H)),
                CornerRadius::ZERO,
                alpha(c_accent(), 7),
            );
        } else if is_weekend {
            gp.rect_filled(
                Rect::from_min_size(Pos2::new(cx, y0), Vec2::new(col_w, 24.0 * HOUR_H)),
                CornerRadius::ZERO,
                Color32::from_rgba_unmultiplied(255, 255, 255, 4),
            );
        }
    }

    // Hour lines.
    for h in 0..=24 {
        let y = y0 + h as f32 * HOUR_H;
        if y > body_bottom + 0.5 {
            break;
        }
        let col_line = if h % 6 == 0 {
            Color32::from_rgb(30, 36, 49)
        } else {
            Color32::from_rgb(21, 25, 34)
        };
        gp.line_segment(
            [Pos2::new(x0, y), Pos2::new(body_right, y)],
            Stroke::new(1.0, col_line),
        );
        if h < 24 {
            // Half-hour tick.
            let yh = y + HOUR_H * 0.5;
            gp.line_segment(
                [Pos2::new(x0, yh), Pos2::new(body_right, yh)],
                Stroke::new(1.0, Color32::from_rgb(16, 19, 26)),
            );
            painter.text(
                Pos2::new(x0 - 8.0, y),
                Align2::RIGHT_TOP,
                format!("{h:02}:00"),
                FontId::proportional(10.0),
                c_dim(),
            );
        }
    }

    // Vertical day separators.
    for i in 0..=7 {
        let x = x0 + i as f32 * col_w;
        gp.line_segment(
            [Pos2::new(x, y0), Pos2::new(x, body_bottom)],
            Stroke::new(1.0, Color32::from_rgb(24, 28, 38)),
        );
    }

    // Blocks (skip the one currently being dragged; it is drawn as a ghost).
    let dragging_id = app.block_drag.as_ref().filter(|b| b.moved).map(|b| b.id.clone());
    for d in &drawn {
        if dragging_id.as_deref() == Some(d.schedule_id.as_str()) {
            continue;
        }
        paint_block(&gp, &d.rect, &d.name, &d.start_label, &d.end_label, &d.kind, d.live, d.enabled);
    }

    // Ghost: paint / erase drag.
    if let Some(drag) = app.drag.as_ref().filter(|d| d.moved) {
        let lo = drag.anchor_col.min(drag.cur_col);
        let hi = drag.anchor_col.max(drag.cur_col);
        let a = drag.anchor_min.min(drag.cur_min);
        let b = drag.anchor_min.max(drag.cur_min);
        let erase = drag.mode == DragMode::Erase;
        let color = if erase {
            RED
        } else {
            active_brush.map(|b| crate::theme::kind_color(&b.kind)).unwrap_or(c_accent())
        };
        let label = if erase {
            "Erase".to_string()
        } else {
            active_brush.map(|b| b.name.clone()).unwrap_or_else(|| "Block".into())
        };
        for c in lo..=hi {
            let x = x0 + c as f32 * col_w + 2.0;
            let y = y0 + a as f32 * mh + 1.0;
            let w = (col_w - 4.0).max(12.0);
            let h = (((b - a) as f32) * mh - 2.0).max(18.0);
            let r = Rect::from_min_size(Pos2::new(x, y), Vec2::new(w, h));
            gp.rect(
                r,
                CornerRadius::same(8),
                alpha(color, 42),
                Stroke::new(1.4, color),
                StrokeKind::Inside,
            );
            gp.with_clip_rect(r).text(
                Pos2::new(r.left() + 9.0, r.top() + 6.0),
                Align2::LEFT_TOP,
                format!("{}  {}–{}", label, hm_label(a), hm_label(if b >= 1440 { 0 } else { b })),
                FontId::proportional(11.0),
                color,
            );
        }
    }

    // Ghost: block move / resize.
    if let Some(bd) = app.block_drag.as_ref().filter(|b| b.moved) {
        if let Some(orig) = drawn
            .iter()
            .find(|d| d.schedule_id == bd.id && d.col == bd.orig_col && d.top_min == bd.orig_start % 1440)
            .or_else(|| drawn.iter().find(|d| d.schedule_id == bd.id))
        {
            let color = crate::theme::kind_color(&orig.kind);
            let top = bd.new_start % 1440;
            let span = (bd.new_end - bd.new_start).max(SNAP);
            let vis = span.min(1440 - top).max(1);
            let x = x0 + bd.target_col as f32 * col_w + 2.0;
            let y = y0 + top as f32 * mh + 1.0;
            let w = (col_w - 4.0).max(12.0);
            let h = ((vis as f32) * mh - 2.0).max(18.0);
            let r = Rect::from_min_size(Pos2::new(x, y), Vec2::new(w, h));
            gp.rect(
                r,
                CornerRadius::same(8),
                alpha(color, 55),
                Stroke::new(1.6, color),
                StrokeKind::Inside,
            );
            let p = gp.with_clip_rect(r);
            p.text(
                Pos2::new(r.left() + 10.0, r.top() + 6.0),
                Align2::LEFT_TOP,
                &orig.name,
                FontId::proportional(12.0),
                c_text(),
            );
            if h >= 34.0 {
                p.text(
                    Pos2::new(r.left() + 10.0, r.top() + 21.0),
                    Align2::LEFT_TOP,
                    format!("{}–{}", hm_label(bd.new_start % 1440), hm_label(bd.new_end % 1440)),
                    FontId::proportional(10.5),
                    c_muted(),
                );
            }
        }
    }

    // Now line (crisp red rule, no halo).
    if let Some(ti) = today_idx {
        let now_dt = chrono::DateTime::from_timestamp_millis(now)
            .map(|d| d.with_timezone(&Local))
            .unwrap_or_else(|| Local::now());
        use chrono::Timelike;
        let mins = now_dt.hour() as f32 * 60.0 + now_dt.minute() as f32 + now_dt.second() as f32 / 60.0;
        let ny = y0 + mins * mh;
        if ny >= y0 && ny <= body_bottom {
            let cx0 = x0 + ti as f32 * col_w;
            gp.line_segment(
                [Pos2::new(cx0 + 1.0, ny), Pos2::new(cx0 + col_w - 1.0, ny)],
                Stroke::new(1.5, RED),
            );
            gp.circle_filled(Pos2::new(cx0 + 5.0, ny), 3.2, RED);
            let tag = format!("{:02}:{:02}", now_dt.hour(), now_dt.minute());
            let tag_size = Vec2::new(38.0, 15.0);
            let tag_y = if ny - y0 < 20.0 {
                ny + 3.0
            } else {
                ny - tag_size.y - 2.0
            };
            let tag_x = (cx0 + 7.0).min(cx0 + col_w - tag_size.x - 4.0);
            let tag_rect = Rect::from_min_size(Pos2::new(tag_x, tag_y), tag_size);
            gp.rect_filled(tag_rect, CornerRadius::same(5), alpha(RED, 238));
            gp.text(
                tag_rect.center(),
                Align2::CENTER_CENTER,
                tag,
                FontId::monospace(9.0),
                Color32::from_rgb(36, 4, 6),
            );
        }
    }

    // Sticky day header: painted after the grid so it stays pinned to the top
    // of the scroll viewport while the hours scroll underneath it.
    let head_top = ui.clip_rect().top().max(rect.top());
    let hy = head_top + HEAD_H;
    let head_rect = Rect::from_min_max(
        Pos2::new(rect.left() + 1.0, head_top + 1.0),
        Pos2::new(rect.right() - 1.0, hy),
    );
    painter.rect_filled(
        head_rect,
        CornerRadius {
            nw: 13,
            ne: 13,
            sw: 0,
            se: 0,
        },
        c_panel(),
    );
    for i in 0..=7 {
        let x = x0 + i as f32 * col_w;
        let is_today_edge = today_idx == Some(i);
        let sep_col = if i == 0 || i == 7 {
            alpha(c_border(), 210)
        } else if is_today_edge {
            alpha(c_accent(), 48)
        } else {
            alpha(c_border(), 170)
        };
        painter.line_segment(
            [Pos2::new(x, head_top + 1.0), Pos2::new(x, hy - 1.0)],
            Stroke::new(1.0, sep_col),
        );
    }
    for (i, d) in dates.iter().enumerate() {
        let cell_x = x0 + i as f32 * col_w;
        let cx = cell_x + col_w * 0.5;
        let is_today = today_idx == Some(i);
        let is_weekend = matches!(d.weekday().num_days_from_sunday(), 0 | 6);
        if is_today {
            painter.rect_filled(
                Rect::from_min_max(
                    Pos2::new(cell_x + 1.0, head_top + 1.0),
                    Pos2::new(cell_x + col_w - 1.0, hy),
                ),
                CornerRadius::ZERO,
                alpha(c_accent(), 8),
            );
        }
        painter.text(
            Pos2::new(cx, hy - 27.0),
            Align2::CENTER_CENTER,
            weekday_short_sun0(d.weekday().num_days_from_sunday() as u8).to_uppercase(),
            FontId::monospace(9.5),
            if is_today { c_accent() } else if is_weekend { c_dim() } else { c_muted() },
        );
        if is_today {
            let pill = Rect::from_center_size(Pos2::new(cx, hy - 11.5), Vec2::splat(22.0));
            painter.rect_filled(pill, CornerRadius::same(99), c_accent());
            painter.text(
                pill.center(),
                Align2::CENTER_CENTER,
                format!("{}", d.day()),
                widgets::font_id(12.0, true),
                c_ink(),
            );
        } else {
            painter.text(
                Pos2::new(cx, hy - 11.5),
                Align2::CENTER_CENTER,
                format!("{}", d.day()),
                FontId::proportional(13.0),
                if is_weekend { c_muted() } else { c_text() },
            );
        }
    }
    painter.line_segment(
        [Pos2::new(rect.left(), hy), Pos2::new(rect.right(), hy)],
        Stroke::new(1.0, c_border()),
    );

    if resp.hovered() && (app.drag.is_none() && app.block_drag.is_none()) {
        ui.ctx().set_cursor_icon(if app.erase {
            egui::CursorIcon::Crosshair
        } else {
            egui::CursorIcon::PointingHand
        });
    }
    if finish || pressed {
        ui.ctx().request_repaint();
    }
}

fn day_flags(days: &[u8]) -> [bool; 7] {
    let mut out = [false; 7];
    for d in days {
        if (*d as usize) < 7 {
            out[*d as usize] = true;
        }
    }
    out
}

fn paint_block(
    painter: &egui::Painter,
    r: &Rect,
    name: &str,
    start_label: &str,
    end_label: &str,
    kind: &str,
    live: bool,
    enabled: bool,
) {
    let color = crate::theme::kind_color(kind);
    let fill = if live {
        alpha(color, if enabled { 46 } else { 18 })
    } else if enabled {
        alpha(color, 28)
    } else {
        alpha(color, 14)
    };
    let stroke = if live {
        Stroke::new(1.5, color)
    } else {
        Stroke::new(1.0, alpha(color, if enabled { 88 } else { 45 }))
    };
    let radius = CornerRadius::same(9);
    painter.rect(*r, radius, fill, stroke, StrokeKind::Inside);
    if r.width() > 20.0 {
        let hi = Rect::from_min_max(
            Pos2::new(r.left() + 4.0, r.top() + 1.0),
            Pos2::new(r.right() - 4.0, r.top() + 2.0),
        );
        painter.add(widgets::hairline_gradient(hi, Color32::from_white_alpha(if live { 42 } else { 18 })));
    }
    // Left accent bar.
    let bar = Rect::from_min_max(r.min, Pos2::new(r.left() + 3.5, r.bottom()));
    painter.rect_filled(bar, CornerRadius::same(2), alpha(color, if enabled { 230 } else { 110 }));
    let p = painter.with_clip_rect(*r);
    let text_color = if enabled { c_text() } else { c_muted() };
    if r.width() > 42.0 {
        p.text(
            Pos2::new(r.left() + 9.0, r.top() + 5.0),
            Align2::LEFT_TOP,
            name,
            widgets::font_id(12.0, enabled),
            text_color,
        );
    }
    if r.height() >= 34.0 && r.width() > 60.0 {
        p.text(
            Pos2::new(r.left() + 9.0, r.top() + 20.0),
            Align2::LEFT_TOP,
            format!("{start_label}–{end_label}"),
            FontId::monospace(9.5),
            if live { color } else { c_muted() },
        );
    }
    if live {
        painter.circle_filled(Pos2::new(r.right() - 9.0, r.top() + 11.0), 3.2, color);
    }
}

/* ===================== dialogs ===================== */

fn backdrop(ctx: &egui::Context, id: &str) {
    let screen = ctx.input(|i| i.viewport_rect());
    egui::Area::new(egui::Id::unique(id))
        .order(egui::Order::Middle)
        .fixed_pos(screen.min)
        .interactable(true)
        .show(ctx, |ui| {
            let (rect, _) = ui.allocate_exact_size(screen.size(), Sense::click());
            ui.painter()
                .rect_filled(rect, CornerRadius::ZERO, Color32::from_black_alpha(165));
        });
}

fn modal_frame() -> Frame {
    Frame::new()
        .fill(c_card())
        .stroke(Stroke::new(1.0, c_border_hi()))
        .corner_radius(CornerRadius::same(18))
        .inner_margin(Margin::same(22))
        .shadow(egui::Shadow {
            offset: [0, 18],
            blur: 50,
            spread: 0,
            color: Color32::from_black_alpha(160),
        })
}

/// A calm inset note inside dialogs (info, overnight hint, overlap warning, error).
fn form_note(ui: &mut Ui, text: &str, color: Color32) {
    Frame::new()
        .fill(alpha(color, 14))
        .stroke(Stroke::new(1.0, alpha(color, 62)))
        .corner_radius(CornerRadius::same(10))
        .inner_margin(Margin::symmetric(11, 8))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.label(label(text, 12.0, color));
        });
}

fn edit_draft(st: &State, edit: &EditBlock) -> Result<Schedule, String> {
    let start = parse_hm(&edit.start).ok_or_else(|| "Start time should look like 06:30.".to_string())?;
    let end = parse_hm(&edit.end).ok_or_else(|| "End time should look like 08:00.".to_string())?;
    if span_min(start, end) <= 0 {
        return Err("Start and end can't be the same time.".to_string());
    }
    let date_raw = edit.date.as_deref().unwrap_or("").trim().to_string();
    let date = if date_raw.is_empty() {
        None
    } else {
        let d = parse_date(&date_raw).ok_or_else(|| "Use YYYY-MM-DD for a one-off date, or leave it blank.".to_string())?;
        Some(date_key(d))
    };
    let days: Vec<u8> = (0..7u8).filter(|i| edit.days[*i as usize]).collect();
    if date.is_none() && days.is_empty() {
        return Err("Pick at least one day.".to_string());
    }
    let name = clean_name(&edit.name);
    let name = if name.is_empty() { "Block".to_string() } else { name };
    let existing = edit.id.as_ref().and_then(|id| st.schedules.iter().find(|s| &s.id == id));
    let lock = match edit.lock.as_str() {
        "apps" => "apps",
        "phone" => "phone",
        _ => "off",
    };
    Ok(Schedule {
        id: edit.id.clone().unwrap_or_default(),
        name,
        start: to_hm(start),
        end: to_hm(end),
        days,
        enabled: existing.map(|s| s.enabled).unwrap_or(true),
        alarm: edit.alarm,
        end_alert: edit.end_alert,
        remind: edit.remind.clamp(0, 120),
        date,
        kind: kind_of(&edit.kind).to_string(),
        created_at: if edit.created_at > 0 { edit.created_at } else { now_ms() },
        lock: lock.to_string(),
    })
}

pub fn edit_block_dialog(app: &mut App, ctx: &egui::Context) {
    if ctx.input(|i| i.key_pressed(egui::Key::Escape)) {
        app.edit = None;
        return;
    }
    let Some(mut edit) = app.edit.take() else { return };
    backdrop(ctx, "plan-edit-backdrop");

    let is_new = edit.id.is_none();
    let mut save = false;
    let mut cancel = false;
    let mut delete = false;
    let overlap_warn: Option<String> = edit_draft(&app.st, &edit)
        .ok()
        .and_then(|draft| app.st.blocked_overlap(&draft, edit.id.as_deref()))
        .map(|other| {
            format!(
                "Overlaps \"{}\" ({}–{}). Saving will keep both on the grid.",
                other.name, other.start, other.end
            )
        });

    egui::Window::new("lockin-edit-block")
        .title_bar(false)
        .collapsible(false)
        .resizable(false)
        .order(egui::Order::Foreground)
        .anchor(Align2::CENTER_CENTER, [0.0, 0.0])
        .min_width(500.0)
        .max_width(500.0)
        .frame(modal_frame())
        .show(ctx, |ui| {
            ui.set_width(456.0);
            ui.horizontal(|ui| {
                widgets::tile(ui, if is_new { "plus" } else { "edit" }, c_accent(), 32.0);
                ui.vertical(|ui| {
                    ui.spacing_mut().item_spacing.y = 2.0;
                    ui.label(kicker(if is_new { "New block" } else { "Edit block" }));
                    ui.label(strong(if is_new { "Add to your week" } else { "Shape this block" }, 20.0, c_text()));
                });
            });
            ui.add_space(8.0);

            ui.label(label("Name", 11.5, c_muted()));
            let _ = widgets::text_input(ui, &mut edit.name, "e.g. Deep work");
            ui.add_space(6.0);

            ui.label(label("Kind", 11.5, c_muted()));
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing = Vec2::new(7.0, 7.0);
                for (k, lbl, _) in kind_list() {
                    if brush_chip(ui, lbl, crate::theme::kind_color(k), edit.kind == k, false).clicked() {
                        edit.kind = k.to_string();
                    }
                }
            });
            ui.add_space(6.0);

            let dur = match (parse_hm(&edit.start), parse_hm(&edit.end)) {
                (Some(s), Some(e)) if s != e => Some((span_min(s, e), e < s)),
                _ => None,
            };
            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.label(label("Starts", 11.5, c_muted()));
                    let _ = widgets::text_input_sized(ui, &mut edit.start, "06:30", 118.0);
                });
                ui.vertical(|ui| {
                    ui.label(label("Ends", 11.5, c_muted()));
                    let _ = widgets::text_input_sized(ui, &mut edit.end, "08:00", 118.0);
                });
                ui.vertical(|ui| {
                    ui.label(label("Duration", 11.5, c_muted()));
                    ui.add_space(9.0);
                    match dur {
                        Some((mins, over)) => {
                            let accent = if over { VIOLET } else { c_accent() };
                            let _ = widgets::badge(ui, &format!("{} block", fmt_hm(mins)), accent);
                        }
                        None => {
                            ui.label(label("Set a start and an end", 11.5, c_dim()));
                        }
                    }
                });
            });
            if let Some((_, true)) = dur {
                ui.add_space(5.0);
                form_note(
                    ui,
                    "Crosses midnight — the block runs into the next morning and is shown on both days.",
                    AMBER,
                );
            }
            ui.add_space(6.0);

            ui.horizontal(|ui| {
                ui.label(label("Days", 11.5, c_muted()));
                widgets::right(ui, |ui| {
                    ui.spacing_mut().item_spacing.x = 6.0;
                    if widgets::small_chip(ui, "Clear", false).clicked() {
                        edit.days = [false; 7];
                    }
                    if widgets::small_chip(ui, "Every day", false).clicked() {
                        edit.days = [true; 7];
                    }
                    if widgets::small_chip(ui, "Weekdays", false).clicked() {
                        edit.days = [false, true, true, true, true, true, false];
                    }
                });
            });
            ui.add_space(2.0);
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = 6.0;
                for d in [1u8, 2, 3, 4, 5, 6, 0] {
                    let on = edit.days[d as usize];
                    if widgets::small_chip(ui, weekday_short_sun0(d), on).clicked() {
                        edit.days[d as usize] = !on;
                    }
                }
            });
            ui.add_space(6.0);

            ui.label(label("One-off date (optional, YYYY-MM-DD — overrides repeat days)", 11.5, c_muted()));
            let mut date_val = edit.date.clone().unwrap_or_default();
            if widgets::text_input(ui, &mut date_val, "Leave blank for a weekly block").changed() {
                edit.date = if date_val.trim().is_empty() { None } else { Some(date_val) };
            }
            ui.add_space(8.0);

            Frame::new()
                .fill(alpha(Color32::WHITE, 3))
                .stroke(Stroke::new(1.0, c_border()))
                .corner_radius(CornerRadius::same(12))
                .inner_margin(Margin::symmetric(12, 10))
                .show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    ui.horizontal_wrapped(|ui| {
                        if widgets::toggle_chip(ui, "Alarm at start", edit.alarm, c_accent()).clicked() {
                            edit.alarm = !edit.alarm;
                        }
                        if widgets::toggle_chip(ui, "End alert", edit.end_alert, c_accent()).clicked() {
                            edit.end_alert = !edit.end_alert;
                        }
                        let remind_on = edit.remind > 0;
                        if widgets::toggle_chip(ui, "Heads-up before", remind_on, c_accent()).clicked() {
                            edit.remind = if remind_on { 0 } else { 5 };
                        }
                        if remind_on {
                            for m in [5_i64, 10, 15, 30] {
                                if widgets::small_chip(ui, &format!("{m} min"), edit.remind == m).clicked() {
                                    edit.remind = m;
                                }
                            }
                        }
                    });
                    ui.add_space(4.0);
                    ui.horizontal_wrapped(|ui| {
                        ui.label(label("During this block", 11.5, c_muted()));
                        for (val, lbl) in [("off", "No lock"), ("apps", "Block apps"), ("phone", "Lock sites")] {
                            if widgets::small_chip(ui, lbl, edit.lock == val).clicked() {
                                edit.lock = val.to_string();
                            }
                        }
                    });
                });

            if let Some(w) = &overlap_warn {
                ui.add_space(6.0);
                form_note(ui, w, AMBER);
            }
            if !edit.error.is_empty() {
                ui.add_space(6.0);
                form_note(ui, &edit.error, RED);
            }

            ui.add_space(10.0);
            ui.horizontal(|ui| {
                if widgets::primary(ui, if is_new { "Add block" } else { "Save block" }, true).clicked() {
                    save = true;
                }
                if widgets::ghost(ui, "Cancel").clicked() {
                    cancel = true;
                }
                widgets::right(ui, |ui| {
                    if !is_new && widgets::danger(ui, "Delete").clicked() {
                        delete = true;
                    }
                });
            });
        });

    if cancel {
        app.edit = None;
        return;
    }
    if delete {
        if let Some(id) = edit.id.clone() {
            app.st.delete_schedule(&id);
            app.save();
            app.edit = None;
            app.toast("Block deleted.");
        }
        return;
    }
    if save {
        let now = now_ms();
        match edit_draft(&app.st, &edit) {
            Ok(draft) => {
                if draft.id.is_empty() {
                    if app.st.add_schedule(draft, now).is_some() {
                        app.edit = None;
                        app.save();
                        app.toast("Block added.");
                    } else {
                        edit.error = "That block could not be saved.".into();
                        app.edit = Some(edit);
                    }
                } else if app.st.update_schedule(draft) {
                    app.edit = None;
                    app.save();
                    app.toast("Block saved.");
                } else {
                    edit.error = "That block no longer exists.".into();
                    app.edit = Some(edit);
                }
                return;
            }
            Err(e) => {
                edit.error = e;
                app.edit = Some(edit);
                return;
            }
        }
    }
    app.edit = Some(edit);
}

pub fn activity_dialog(app: &mut App, ctx: &egui::Context) {
    if ctx.input(|i| i.key_pressed(egui::Key::Escape)) {
        app.show_activity = false;
        return;
    }
    backdrop(ctx, "activity-backdrop");
    let mut close = false;
    let mut add = false;
    let mut pick: Option<String> = None;
    let mut remove: Option<String> = None;
    let mut undo = false;
    let saved: Vec<Activity> = app
        .st
        .activities
        .iter()
        .filter(|a| a.is_saved())
        .cloned()
        .collect();

    egui::Window::new("lockin-activity")
        .title_bar(false)
        .collapsible(false)
        .resizable(false)
        .order(egui::Order::Foreground)
        .anchor(Align2::CENTER_CENTER, [0.0, 0.0])
        .min_width(480.0)
        .max_width(480.0)
        .frame(modal_frame())
        .show(ctx, |ui| {
            ui.set_width(436.0);
            ui.horizontal(|ui| {
                widgets::tile(ui, "spark", c_accent(), 32.0);
                ui.vertical(|ui| {
                    ui.spacing_mut().item_spacing.y = 2.0;
                    ui.label(kicker("New activity"));
                    ui.label(strong("Activity presets", 20.0, c_text()));
                });
            });
            ui.add_space(4.0);
            ui.label(label(
                "Name it once, then paint it across your week like any other block. Removing a preset never touches blocks already on the grid.",
                12.0,
                c_muted(),
            ));
            ui.add_space(10.0);
            ui.label(label("Name", 11.5, c_muted()));
            let _ = widgets::text_input(ui, &mut app.activity_name, "e.g. Gym, Revision, Mock test");
            ui.add_space(6.0);
            ui.label(label("Kind", 11.5, c_muted()));
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing = Vec2::new(7.0, 7.0);
                for (k, lbl, _) in kind_list() {
                    if brush_chip(ui, lbl, crate::theme::kind_color(k), app.activity_kind == k, false).clicked() {
                        app.activity_kind = k.to_string();
                    }
                }
            });
            ui.add_space(6.0);
            form_note(ui, "Kind sets the colour and how the block counts toward your day.", c_muted());
            if !app.activity_error.is_empty() {
                ui.add_space(6.0);
                form_note(ui, &app.activity_error, RED);
            }
            ui.add_space(8.0);
            widgets::hline(ui);
            ui.horizontal(|ui| {
                let (ir, _) = ui.allocate_exact_size(Vec2::splat(13.0), Sense::hover());
                widgets::paint_icon(ui.painter(), "list", ir.center(), 13.0, alpha(c_muted(), 190));
                ui.label(kicker("Your activities"));
                widgets::right(ui, |ui| {
                    if !saved.is_empty() {
                        let _ = widgets::badge(ui, &saved.len().to_string(), c_muted());
                    }
                });
            });
            ui.add_space(4.0);
            if saved.is_empty() {
                empty(ui, "No saved activities yet", "Add one above and it appears as a brush.");
            } else {
                for a in &saved {
                    let kc = crate::theme::kind_color(&a.kind);
                    Frame::new()
                        .fill(alpha(Color32::WHITE, 4))
                        .stroke(Stroke::new(1.0, alpha(c_border(), 220)))
                        .corner_radius(CornerRadius::same(10))
                        .inner_margin(Margin::symmetric(10, 6))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.horizontal(|ui| {
                                ui.spacing_mut().item_spacing.x = 8.0;
                                crate::views::dot(ui, kc, 12.0);
                                ui.label(strong(&a.name, 13.0, c_text()));
                                let _ = widgets::badge(ui, kind_label(&a.kind), kc);
                                widgets::right(ui, |ui| {
                                    ui.spacing_mut().item_spacing.x = 4.0;
                                    if widgets::ghost(ui, "Remove").clicked() {
                                        remove = Some(a.id.clone());
                                    }
                                    if widgets::ghost(ui, "Use").clicked() {
                                        pick = Some(a.id.clone());
                                    }
                                });
                            });
                        });
                    ui.add_space(4.0);
                }
            }
            if let Some(a) = &app.last_removed_activity {
                ui.add_space(2.0);
                Frame::new()
                    .fill(alpha(AMBER, 10))
                    .stroke(Stroke::new(1.0, alpha(AMBER, 45)))
                    .corner_radius(CornerRadius::same(10))
                    .inner_margin(Margin::symmetric(10, 6))
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.horizontal(|ui| {
                            ui.label(label(&format!("Removed \"{}\"", a.name), 12.0, c_muted()));
                            widgets::right(ui, |ui| {
                                if widgets::small_chip(ui, "Undo", false).clicked() {
                                    undo = true;
                                }
                            });
                        });
                    });
            }
            ui.add_space(8.0);
            ui.horizontal(|ui| {
                widgets::right(ui, |ui| {
                    ui.spacing_mut().item_spacing.x = 6.0;
                    if widgets::primary(ui, "Add activity", true).clicked() {
                        add = true;
                    }
                    if widgets::ghost(ui, "Close").clicked() {
                        close = true;
                    }
                });
            });
        });

    if add {
        let raw = app.activity_name.clone();
        let kind = app.activity_kind.clone();
        match app.st.add_activity(&raw, &kind) {
            Ok(act) => {
                app.activity_name.clear();
                app.activity_error.clear();
                app.brush_id = Some(act.id);
                app.erase = false;
                app.save();
                app.toast("Activity preset added.");
            }
            Err(e) => {
                app.activity_error = e;
            }
        }
    }
    if let Some(id) = remove {
        if let Some(a) = app.st.remove_activity(&id) {
            app.last_removed_activity = Some(a);
            if app.brush_id.as_deref() == Some(id.as_str()) {
                app.brush_id = None;
            }
            app.save();
        }
    }
    if undo {
        if let Some(a) = app.last_removed_activity.take() {
            app.st.restore_activity(a);
            app.save();
        }
    }
    if let Some(id) = pick {
        app.brush_id = Some(id);
        app.erase = false;
    }
    if close {
        app.show_activity = false;
        app.last_removed_activity = None;
    }
}

//! Plan: the 7-day timetable, painted with activity brushes and edited in
//! place. Ported from the web grid's paint / erase / move behaviour.

use chrono::{Datelike, Duration, Local, NaiveDate, NaiveDateTime};
use eframe::egui::{
    self, Align2, Color32, CornerRadius, FontId, Frame, Margin, Pos2, Rect, Sense, Stroke,
    StrokeKind, Ui, Vec2,
};
use lockin_core::*;

use crate::app::{App, BlockDrag, BlockDragMode, DragMode, EditBlock, PlanDrag};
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

        // ----- Header
        let mut do_new = false;
        let mut do_ai_plan = false;
        ui.horizontal(|ui| {
            ui.vertical(|ui| {
                ui.label(kicker("Timetable"));
                ui.label(strong("The shape of your week.", 28.0, TEXT));
                ui.label(label(
                    "Blocks become guard rails: while a block runs, your listed sites stay shut.",
                    13.0,
                    MUTED,
                ));
            });
            widgets::right(ui, |ui| {
                if widgets::ghost(ui, "Plan with AI").clicked() {
                    do_ai_plan = true;
                }
                if widgets::primary(ui, "+ New block", true).clicked() {
                    do_new = true;
                }
                if widgets::ghost(ui, "›").on_hover_text("Next week").clicked() {
                    self.plan_week += 1;
                }
                let this_week = self.plan_week == 0;
                let btn = ui.add(
                    egui::Button::new(if this_week {
                        strong("This week", 12.5, LIME)
                    } else {
                        label("This week", 12.5, TEXT)
                    })
                    .fill(if this_week { alpha(LIME, 30) } else { CARD_HI })
                    .stroke(Stroke::new(1.0, if this_week { LIME } else { BORDER }))
                    .corner_radius(10)
                    .min_size(Vec2::new(0.0, 36.0)),
                );
                if btn.clicked() {
                    self.plan_week = 0;
                }
                if widgets::ghost(ui, "‹").on_hover_text("Previous week").clicked() {
                    self.plan_week -= 1;
                }
            });
        });
        ui.add_space(12.0);

        // ----- Week dates
        let ws = week_start_date(today, self.st.settings.week_start);
        let week0 = ws + Duration::days(self.plan_week * 7);
        let dates: Vec<NaiveDate> = (0..7).map(|i| week0 + Duration::days(i)).collect();
        let grid_start = dates[0].and_hms_opt(0, 0, 0).unwrap();
        let grid_end = grid_start + Duration::days(7);
        let occs = occurrences_between(&self.st.schedules, grid_start, grid_end);
        let mut planned_min: i64 = 0;
        let mut study_min: i64 = 0;
        let mut rotation: Vec<String> = Vec::new();
        for occ in &occs {
            let mins = (occ.end - occ.start).num_minutes().max(0);
            planned_min += mins;
            if kind_of(&occ.kind) == KIND_STUDY {
                study_min += mins;
            }
            if !rotation.contains(&occ.schedule_id) {
                rotation.push(occ.schedule_id.clone());
            }
        }
        let active_count = rotation.len();
        let range_label = format!(
            "{} {} – {} {}",
            month_short(dates[0].month()),
            dates[0].day(),
            month_short(dates[6].month()),
            dates[6].day()
        );

        // ----- Stats row
        let avail = ui.available_width();
        let gap = 12.0;
        let stat_w = ((avail - gap * 3.0) / 4.0).max(140.0);
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = gap;
            crate::views::column(ui, stat_w, |ui| {
                widgets::stat_card(
                    ui,
                    "Planned this week",
                    &format!("{}h", (planned_min as f64 / 60.0).round() as i64),
                    &range_label,
                    LIME,
                );
            });
            crate::views::column(ui, stat_w, |ui| {
                widgets::stat_card(
                    ui,
                    "Study blocks",
                    &format!("{}h", (study_min as f64 / 60.0).round() as i64),
                    "deep work + classes",
                    TEAL,
                );
            });
            crate::views::column(ui, stat_w, |ui| {
                widgets::stat_card(
                    ui,
                    "Blocks in rotation",
                    &format!("{active_count}"),
                    "active this week",
                    VIOLET,
                );
            });
            crate::views::column(ui, stat_w, |ui| {
                Frame::new()
                    .fill(CARD)
                    .stroke(Stroke::new(1.0, BORDER))
                    .corner_radius(CornerRadius::same(14))
                    .inner_margin(Margin::same(14))
                    .show(ui, |ui| {
                        ui.set_width(stat_w - 28.0);
                        ui.label(kicker("Kinds"));
                        ui.add_space(4.0);
                        ui.horizontal_wrapped(|ui| {
                            for (k, lbl, _) in kind_list() {
                                ui.horizontal(|ui| {
                                    crate::views::dot(ui, crate::theme::kind_color(k), 10.0);
                                    ui.label(label(lbl, 11.0, MUTED));
                                });
                            }
                        });
                    });
            });
        });
        ui.add_space(12.0);

        // ----- Palette
        let mut pick_brush: Option<String> = None;
        let mut toggle_erase = false;
        let mut open_activity = false;
        widgets::card(ui, |ui| {
            ui.horizontal(|ui| {
                ui.label(kicker("Activity presets"));
                ui.label(label("Pick a brush, then drag on the grid.", 11.0, DIM));
            });
            ui.add_space(2.0);
            ui.horizontal_wrapped(|ui| {
                for b in &brushes {
                    let on = !self.erase && self.brush_id.as_deref() == Some(b.id.as_str());
                    if widgets::chip(ui, &b.name, on, crate::theme::kind_color(&b.kind)).clicked() {
                        pick_brush = Some(b.id.clone());
                    }
                }
                let erase_on = self.erase;
                let resp = ui.add(
                    egui::Button::new(egui::RichText::new("Erase").size(12.5).color(if erase_on { RED } else { MUTED }))
                        .fill(if erase_on { alpha(RED, 30) } else { CARD_HI })
                        .stroke(Stroke::new(1.0, if erase_on { RED } else { BORDER }))
                        .corner_radius(CornerRadius::same(99))
                        .min_size(Vec2::new(0.0, 30.0)),
                );
                if resp.clicked() {
                    toggle_erase = true;
                }
                if widgets::chip(ui, "+ New activity", false, LIME).clicked() {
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
        ui.add_space(10.0);

        if do_new {
            let wd = today.weekday().num_days_from_sunday() as u8;
            self.edit = Some(EditBlock::new_default(wd, 9 * 60, 10 * 60));
        }

        // ----- Board (its own scroll region, opened at ~06:30)
        let avail_h = ui.available_height().max(200.0);
        let mut sa = egui::ScrollArea::vertical()
            .id_salt("plan-board")
            .auto_shrink([false, false])
            .max_height(avail_h);
        if !self.plan_scroll_ready {
            self.plan_scroll_ready = true;
            sa = sa.vertical_scroll_offset(HEAD_H + 6.5 * HOUR_H);
        }
        sa.show(ui, |ui| {
            board(self, ui, &dates, &brushes, active_brush.as_ref(), now);
        });
        if do_ai_plan {
            let ws = self.st.settings.week_start;
            self.ai_state.open_plan(self.plan_week, ws);
        }
    }
}

fn board(
    app: &mut App,
    ui: &mut Ui,
    dates: &[NaiveDate],
    brushes: &[Brush],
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
        Stroke::new(1.0, BORDER),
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
                alpha(LIME, 9),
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
                DIM,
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

    // Header row.
    let head_rect = Rect::from_min_max(Pos2::new(rect.left(), rect.top()), Pos2::new(rect.right(), y0));
    painter.rect_filled(head_rect, CornerRadius::same(0), Color32::from_rgb(12, 14, 19));
    for (i, d) in dates.iter().enumerate() {
        let cx = x0 + i as f32 * col_w + col_w * 0.5;
        let is_today = today_idx == Some(i);
        let is_weekend = matches!(d.weekday().num_days_from_sunday(), 0 | 6);
        painter.text(
            Pos2::new(cx, y0 - 27.0),
            Align2::CENTER_CENTER,
            weekday_short_sun0(d.weekday().num_days_from_sunday() as u8),
            FontId::proportional(10.0),
            if is_today { LIME } else if is_weekend { DIM } else { MUTED },
        );
        if is_today {
            let pill = Rect::from_center_size(Pos2::new(cx, y0 - 11.0), Vec2::new(24.0, 19.0));
            painter.rect_filled(pill, CornerRadius::same(99), LIME);
            painter.text(
                pill.center(),
                Align2::CENTER_CENTER,
                format!("{}", d.day()),
                FontId::proportional(12.0),
                BG,
            );
        } else {
            painter.text(
                Pos2::new(cx, y0 - 11.0),
                Align2::CENTER_CENTER,
                format!("{}", d.day()),
                FontId::proportional(12.0),
                if is_weekend { MUTED } else { TEXT },
            );
        }
    }
    painter.line_segment(
        [Pos2::new(rect.left(), y0), Pos2::new(rect.right(), y0)],
        Stroke::new(1.0, BORDER),
    );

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
            active_brush.map(|b| crate::theme::kind_color(&b.kind)).unwrap_or(LIME)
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
                TEXT,
            );
            if h >= 34.0 {
                p.text(
                    Pos2::new(r.left() + 10.0, r.top() + 21.0),
                    Align2::LEFT_TOP,
                    format!("{}–{}", hm_label(bd.new_start % 1440), hm_label(bd.new_end % 1440)),
                    FontId::proportional(10.5),
                    MUTED,
                );
            }
        }
    }

    // Now line.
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
                Stroke::new(1.5, LIME),
            );
            gp.circle_filled(Pos2::new(cx0 + 4.0, ny), 3.5, LIME);
            let tag = format!("{:02}:{:02}", now_dt.hour(), now_dt.minute());
            let tag_rect = Rect::from_min_size(Pos2::new(cx0 + col_w - 46.0, ny - 17.0), Vec2::new(42.0, 15.0));
            gp.rect_filled(tag_rect, CornerRadius::same(5), LIME);
            gp.text(
                tag_rect.center(),
                Align2::CENTER_CENTER,
                tag,
                FontId::proportional(9.5),
                BG,
            );
        }
    }

    // Hint at the bottom of the canvas.
    let hint = if app.erase {
        "Erase mode: drag over blocks to trim them, or click a block to remove it.".to_string()
    } else if let Some(b) = active_brush {
        format!(
            "Painting \"{}\": drag on the grid (across days too). Click a block to edit, drag its edges to resize.",
            b.name
        )
    } else {
        "Drag on the grid to add a block, or pick a brush above.".to_string()
    };
    let _ = hint;
    if resp.hovered() && (app.drag.is_none() && app.block_drag.is_none()) {
        ui.ctx().set_cursor_icon(if app.erase {
            egui::CursorIcon::Crosshair
        } else {
            egui::CursorIcon::PointingHand
        });
    }
    let _ = brushes;
    // Reserve a small footer inside the scroll area for the hint row is drawn
    // by the caller's layout; nothing else to allocate here.
    painter.text(
        Pos2::new(rect.left() + 14.0, rect.bottom() + 14.0),
        Align2::LEFT_TOP,
        "",
        FontId::proportional(11.0),
        DIM,
    );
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
        alpha(color, if enabled { 52 } else { 20 })
    } else if enabled {
        alpha(color, 30)
    } else {
        alpha(color, 14)
    };
    let stroke = if live {
        Stroke::new(1.5, color)
    } else {
        Stroke::new(1.0, alpha(color, if enabled { 92 } else { 45 }))
    };
    let radius = CornerRadius::same(8);
    painter.rect(*r, radius, fill, stroke, StrokeKind::Inside);
    // Left accent bar.
    let bar = Rect::from_min_max(r.min, Pos2::new(r.left() + 3.5, r.bottom()));
    painter.rect_filled(bar, CornerRadius::same(2), alpha(color, if enabled { 230 } else { 110 }));
    let p = painter.with_clip_rect(*r);
    let text_color = if enabled { TEXT } else { MUTED };
    if r.width() > 42.0 {
        p.text(
            Pos2::new(r.left() + 9.0, r.top() + 5.0),
            Align2::LEFT_TOP,
            name,
            FontId::proportional(11.5),
            text_color,
        );
    }
    if r.height() >= 34.0 && r.width() > 60.0 {
        p.text(
            Pos2::new(r.left() + 9.0, r.top() + 20.0),
            Align2::LEFT_TOP,
            format!("{start_label}–{end_label}"),
            FontId::proportional(10.0),
            if live { color } else { MUTED },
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
        .fill(CARD)
        .stroke(Stroke::new(1.0, BORDER_HI))
        .corner_radius(CornerRadius::same(18))
        .inner_margin(Margin::same(22))
        .shadow(egui::Shadow {
            offset: [0, 18],
            blur: 50,
            spread: 0,
            color: Color32::from_black_alpha(160),
        })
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
            ui.label(kicker(if is_new { "New block" } else { "Edit block" }));
            ui.label(strong(if is_new { "Add to your week" } else { "Shape this block" }, 20.0, TEXT));
            ui.add_space(6.0);

            ui.label(label("Name", 11.5, MUTED));
            let _ = widgets::text_input(ui, &mut edit.name, "e.g. Deep work");
            ui.add_space(4.0);

            ui.label(label("Kind", 11.5, MUTED));
            ui.horizontal(|ui| {
                for (k, lbl, _) in kind_list() {
                    if widgets::toggle_chip(ui, lbl, edit.kind == k, crate::theme::kind_color(k)).clicked() {
                        edit.kind = k.to_string();
                    }
                }
            });
            ui.add_space(4.0);

            ui.horizontal(|ui| {
                ui.vertical(|ui| {
                    ui.label(label("Start", 11.5, MUTED));
                    let _ = widgets::text_input_sized(ui, &mut edit.start, "06:30", 104.0);
                });
                ui.vertical(|ui| {
                    ui.label(label("End", 11.5, MUTED));
                    let _ = widgets::text_input_sized(ui, &mut edit.end, "08:00", 104.0);
                });
                ui.vertical(|ui| {
                    ui.label(label("Repeats on", 11.5, MUTED));
                    ui.horizontal(|ui| {
                        for d in [1u8, 2, 3, 4, 5, 6, 0] {
                            let on = edit.days[d as usize];
                            if widgets::small_chip(ui, weekday_min_sun0(d), on).clicked() {
                                edit.days[d as usize] = !on;
                            }
                        }
                    });
                });
            });
            ui.add_space(4.0);

            ui.label(label("One-off date (optional, YYYY-MM-DD — overrides repeat days)", 11.5, MUTED));
            let mut date_val = edit.date.clone().unwrap_or_default();
            if widgets::text_input(ui, &mut date_val, "Leave blank for a weekly block").changed() {
                edit.date = if date_val.trim().is_empty() { None } else { Some(date_val) };
            }
            ui.add_space(6.0);

            ui.horizontal_wrapped(|ui| {
                if widgets::toggle_chip(ui, "Alarm at start", edit.alarm, LIME).clicked() {
                    edit.alarm = !edit.alarm;
                }
                if widgets::toggle_chip(ui, "End alert", edit.end_alert, LIME).clicked() {
                    edit.end_alert = !edit.end_alert;
                }
                let remind_on = edit.remind > 0;
                if widgets::toggle_chip(ui, "Heads-up before", remind_on, LIME).clicked() {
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
            ui.horizontal(|ui| {
                ui.label(label("During this block", 11.5, MUTED));
                for (val, lbl) in [("off", "No lock"), ("apps", "Block apps"), ("phone", "Lock sites")] {
                    if widgets::small_chip(ui, lbl, edit.lock == val).clicked() {
                        edit.lock = val.to_string();
                    }
                }
            });

            if let Some(w) = &overlap_warn {
                ui.add_space(4.0);
                ui.label(label(w, 12.0, AMBER));
            }
            if !edit.error.is_empty() {
                ui.add_space(4.0);
                ui.label(label(&edit.error, 12.0, RED));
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
            ui.label(kicker("Activity presets"));
            ui.label(strong("Name it once, paint it anywhere", 19.0, TEXT));
            ui.label(label(
                "Saved presets sit in the palette beside Study and Sleep. Removing a preset never touches blocks already on the grid.",
                12.0,
                MUTED,
            ));
            ui.add_space(8.0);
            ui.label(label("Name", 11.5, MUTED));
            let _ = widgets::text_input(ui, &mut app.activity_name, "e.g. Mock test, Gym, Reading");
            ui.add_space(4.0);
            ui.label(label("Kind", 11.5, MUTED));
            ui.horizontal(|ui| {
                for (k, lbl, _) in kind_list() {
                    if widgets::toggle_chip(ui, lbl, app.activity_kind == k, crate::theme::kind_color(k)).clicked() {
                        app.activity_kind = k.to_string();
                    }
                }
            });
            if !app.activity_error.is_empty() {
                ui.add_space(4.0);
                ui.label(label(&app.activity_error, 12.0, RED));
            }
            ui.add_space(8.0);
            if widgets::primary(ui, "Add activity", true).clicked() {
                add = true;
            }
            ui.add_space(6.0);
            widgets::hline(ui);
            ui.horizontal(|ui| {
                ui.label(kicker("Your activities"));
                widgets::right(ui, |ui| {
                    ui.label(label(&format!("{}", saved.len()), 11.0, DIM));
                });
            });
            if saved.is_empty() {
                empty(ui, "No saved activities yet", "Add one above and it appears as a brush.");
            } else {
                for a in &saved {
                    ui.horizontal(|ui| {
                        crate::views::dot(ui, crate::theme::kind_color(&a.kind), 12.0);
                        ui.label(strong(&a.name, 13.0, TEXT));
                        ui.label(label(kind_label(&a.kind), 11.0, DIM));
                        widgets::right(ui, |ui| {
                            if widgets::ghost(ui, "Remove").clicked() {
                                remove = Some(a.id.clone());
                            }
                            if widgets::ghost(ui, "Use").clicked() {
                                pick = Some(a.id.clone());
                            }
                        });
                    });
                }
            }
            if let Some(a) = &app.last_removed_activity {
                ui.horizontal(|ui| {
                    ui.label(label(&format!("Removed \"{}\"", a.name), 12.0, MUTED));
                    if ui
                        .add(egui::Button::new(egui::RichText::new("Undo").size(12.0).color(LIME)).frame(false))
                        .clicked()
                    {
                        undo = true;
                    }
                });
            }
            ui.add_space(6.0);
            ui.horizontal(|ui| {
                if widgets::ghost(ui, "Close").clicked() {
                    close = true;
                }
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

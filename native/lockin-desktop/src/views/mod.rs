//! The six screens of the native app, each in its own module.

pub mod blocking;
pub mod focus;
pub mod plan;
pub mod progress;
pub mod settings;
pub mod today;

use eframe::egui::{self, Layout, Pos2, Rect, Ui, Vec2};

/// Lay out a fixed-width column inside a horizontal row.
///
/// Uses an explicit top-left anchored scope instead of
/// `allocate_ui_with_layout`: inside `ui.horizontal` (whose cross axis is
/// centered) a zero-height allocation is centered against the row's growing
/// height, which staggers cards vertically. Anchoring the child at the cursor
/// keeps every column in the row top-aligned.
pub fn column<R>(ui: &mut Ui, width: f32, add: impl FnOnce(&mut Ui) -> R) -> R {
    let top_left = ui.cursor().min;
    let avail_h = ui.available_height().max(0.0);
    ui.scope_builder(
        egui::UiBuilder::new()
            .max_rect(Rect::from_min_size(top_left, Vec2::new(width, avail_h)))
            .layout(Layout::top_down(egui::Align::Min)),
        |ui| {
            ui.set_width(width);
            add(ui)
        },
    )
    .inner
}

/// A colored dot in its own small box, for list rows.
pub fn dot(ui: &mut Ui, color: egui::Color32, size: f32) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(size), egui::Sense::hover());
    ui.painter().circle_filled(rect.center(), size * 0.36, color);
    resp
}

/// A small rounded status pill drawn as a label.
pub fn pill(ui: &mut Ui, text: &str, color: egui::Color32) -> egui::Response {
    let galley = ui.painter().layout_no_wrap(
        text.to_string(),
        egui::FontId::proportional(11.0),
        color,
    );
    let size = Vec2::new(galley.size().x + 16.0, galley.size().y + 8.0);
    let (rect, resp) = ui.allocate_exact_size(size, egui::Sense::hover());
    ui.painter()
        .rect_filled(rect, egui::CornerRadius::same(99), crate::theme::alpha(color, 30));
    ui.painter().rect_stroke(
        rect,
        egui::CornerRadius::same(99),
        egui::Stroke::new(1.0, crate::theme::alpha(color, 110)),
        egui::StrokeKind::Inside,
    );
    ui.painter().galley(
        Pos2::new(rect.left() + 8.0, rect.top() + 4.0),
        galley,
        color,
    );
    resp
}

/// Empty state block inside a card.
pub fn empty(ui: &mut Ui, title: &str, sub: &str) {
    ui.vertical_centered(|ui| {
        ui.add_space(10.0);
        ui.label(crate::theme::strong(title, 14.0, crate::theme::TEXT));
        ui.label(crate::theme::label(sub, 12.0, crate::theme::MUTED));
        ui.add_space(10.0);
    });
}

/// A labeled form field: label above an input.
pub fn field(ui: &mut Ui, label: &str, add: impl FnOnce(&mut Ui)) {
    ui.label(crate::theme::label(label, 11.5, crate::theme::MUTED));
    add(ui);
}

/// Compute the session/guard status line shown on several pages.
pub fn guard_active(st: &lockin_core::State, now_ms: i64) -> bool {
    if !st.settings.guard_on {
        return false;
    }
    let session_lock = st
        .session
        .as_ref()
        .map(|s| s.phase == "focus" && s.paused_at == 0)
        .unwrap_or(false);
    session_lock || st.manual_until > now_ms || active_block_name(st, now_ms).is_some()
}

/// Name of the plan block running right now, if any.
pub fn active_block_name(st: &lockin_core::State, now_ms: i64) -> Option<String> {
    let now_dt = chrono::DateTime::from_timestamp_millis(now_ms)?.naive_local();
    let occs = lockin_core::occurrences_between(
        &st.schedules,
        now_dt - chrono::Duration::minutes(1),
        now_dt + chrono::Duration::minutes(1),
    );
    occs.into_iter().find(|o| o.start <= now_dt && o.end > now_dt).map(|o| o.name)
}

//! Small native widgets and painters used across the views.

use eframe::egui::{
    self, Align, Align2, Button, Color32, CornerRadius, FontId, Frame, Layout, Margin, Pos2,
    Rect, Response, RichText, ScrollArea, Sense, Stroke, TextEdit, Ui, Vec2,
};

use crate::theme::*;

pub fn card(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    Frame::new()
        .fill(CARD)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(CornerRadius::same(16))
        .inner_margin(Margin::same(18))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            add(ui);
        });
}

pub fn card_frame() -> Frame {
    Frame::new()
        .fill(CARD)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(CornerRadius::same(16))
        .inner_margin(Margin::same(18))
}

pub fn primary(ui: &mut Ui, text: &str, enabled: bool) -> Response {
    let btn = Button::new(RichText::new(text).size(13.0).strong().color(BG))
        .fill(if enabled { LIME } else { Color32::from_rgb(70, 84, 44) })
        .stroke(Stroke::NONE)
        .corner_radius(10)
        .min_size(Vec2::new(0.0, 36.0));
    ui.add_enabled(enabled, btn)
}

pub fn ghost(ui: &mut Ui, text: &str) -> Response {
    ui.add(
        Button::new(RichText::new(text).size(13.0).color(TEXT))
            .fill(CARD_HI)
            .stroke(Stroke::new(1.0, BORDER))
            .corner_radius(10)
            .min_size(Vec2::new(0.0, 36.0)),
    )
}

pub fn danger(ui: &mut Ui, text: &str) -> Response {
    ui.add(
        Button::new(RichText::new(text).size(13.0).color(RED))
            .fill(alpha(RED, 18))
            .stroke(Stroke::new(1.0, alpha(RED, 70)))
            .corner_radius(10)
            .min_size(Vec2::new(0.0, 36.0)),
    )
}

pub fn chip(ui: &mut Ui, text: &str, selected: bool, accent: Color32) -> Response {
    let fill = if selected { alpha(accent, 36) } else { CARD_HI };
    let stroke = if selected {
        Stroke::new(1.0, accent)
    } else {
        Stroke::new(1.0, BORDER)
    };
    let color = if selected { accent } else { MUTED };
    ui.add(
        Button::new(RichText::new(text).size(12.5).color(color))
            .fill(fill)
            .stroke(stroke)
            .corner_radius(CornerRadius::same(99))
            .min_size(Vec2::new(0.0, 30.0)),
    )
}

pub fn small_chip(ui: &mut Ui, text: &str, selected: bool) -> Response {
    let fill = if selected { alpha(LIME, 30) } else { CARD_HI };
    let stroke = if selected {
        Stroke::new(1.0, LIME)
    } else {
        Stroke::new(1.0, BORDER)
    };
    let color = if selected { LIME } else { MUTED };
    ui.add(
        Button::new(RichText::new(text).size(11.5).color(color))
            .fill(fill)
            .stroke(stroke)
            .corner_radius(CornerRadius::same(8))
            .min_size(Vec2::new(0.0, 26.0)),
    )
}

/// A pill toggle: filled lime when on, quiet outline when off.
pub fn toggle_chip(ui: &mut Ui, text: &str, on: bool, accent: Color32) -> Response {
    let fill = if on { accent } else { CARD_HI };
    let stroke = if on {
        Stroke::new(1.0, accent)
    } else {
        Stroke::new(1.0, BORDER)
    };
    let color = if on { BG } else { MUTED };
    ui.add(
        Button::new(RichText::new(text).size(12.5).strong().color(color))
            .fill(fill)
            .stroke(stroke)
            .corner_radius(CornerRadius::same(99))
            .min_size(Vec2::new(0.0, 32.0)),
    )
}

pub fn nav_item(ui: &mut Ui, label: &str, active: bool) -> Response {
    let (rect, response) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 42.0), Sense::click());
    let painter = ui.painter();
    let fill = if active {
        alpha(LIME, 28)
    } else if response.hovered() {
        CARD_HI
    } else {
        Color32::TRANSPARENT
    };
    painter.rect_filled(rect, CornerRadius::same(11), fill);
    if active {
        let bar = Rect::from_min_size(
            Pos2::new(rect.left() + 1.0, rect.center().y - 10.0),
            Vec2::new(3.0, 20.0),
        );
        painter.rect_filled(bar, CornerRadius::same(2), LIME);
    }
    let color = if active {
        LIME
    } else if response.hovered() {
        TEXT
    } else {
        MUTED
    };
    painter.circle_filled(Pos2::new(rect.left() + 20.0, rect.center().y), 4.0, color);
    painter.text(
        Pos2::new(rect.left() + 36.0, rect.center().y),
        Align2::LEFT_CENTER,
        label,
        FontId::proportional(14.0),
        color,
    );
    response
}

pub fn text_input(ui: &mut Ui, value: &mut String, hint: &str) -> Response {
    text_input_sized(ui, value, hint, ui.available_width())
}

pub fn text_input_sized(ui: &mut Ui, value: &mut String, hint: &str, width: f32) -> Response {
    Frame::new()
        .fill(CARD_HI)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(CornerRadius::same(10))
        .inner_margin(Margin::symmetric(12, 9))
        .show(ui, |ui| {
            ui.set_width(width - 24.0);
            ui.add(
                TextEdit::singleline(value)
                    .hint_text(RichText::new(hint).color(DIM))
                    .frame(Frame::NONE)
                    .desired_width(f32::INFINITY)
                    .text_color(TEXT),
            )
        })
        .inner
}

pub fn page_header(ui: &mut Ui, title: &str, subtitle: &str) {
    ui.label(strong(title, 28.0, TEXT));
    ui.add_space(-4.0);
    ui.label(label(subtitle, 13.0, MUTED));
    ui.add_space(10.0);
}

pub fn stat_card(ui: &mut Ui, label_text: &str, value: &str, sub: &str, accent: Color32) {
    Frame::new()
        .fill(CARD)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(CornerRadius::same(14))
        .inner_margin(Margin::same(14))
        .show(ui, |ui| {
            ui.set_min_width(128.0);
            ui.set_width(ui.available_width());
            ui.label(kicker(label_text));
            ui.add_space(2.0);
            ui.label(strong(value, 24.0, accent));
            ui.label(label(sub, 11.5, MUTED));
        });
}

pub fn thin_bar(ui: &mut Ui, frac: f32, accent: Color32, height: f32) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), height), Sense::hover());
    let painter = ui.painter();
    painter.rect_filled(rect, CornerRadius::same((height / 2.0) as u8), Color32::from_rgb(28, 33, 44));
    let frac = frac.clamp(0.0, 1.0);
    if frac > 0.0 {
        let mut fill = rect;
        fill.set_width((rect.width() * frac).max(height));
        painter.rect_filled(fill, CornerRadius::same((height / 2.0) as u8), accent);
    }
    resp
}

/// Ring progress drawn with a polyline arc so it stays crisp at any radius.
pub fn ring(
    painter: &egui::Painter,
    center: Pos2,
    radius: f32,
    thickness: f32,
    frac: f32,
    color: Color32,
) {
    painter.circle_stroke(center, radius, Stroke::new(thickness, Color32::from_rgb(29, 34, 46)));
    let frac = frac.clamp(0.0, 1.0);
    if frac <= 0.0001 {
        return;
    }
    let segments = ((frac * 160.0).ceil() as usize).max(2);
    let mut prev: Option<Pos2> = None;
    for i in 0..=segments {
        let t = i as f32 / segments as f32;
        let angle = -std::f32::consts::FRAC_PI_2 + t * frac * std::f32::consts::TAU;
        let p = Pos2::new(center.x + angle.cos() * radius, center.y + angle.sin() * radius);
        if let Some(prev) = prev {
            painter.line_segment([prev, p], Stroke::new(thickness, color));
        }
        prev = Some(p);
    }
    // Round caps.
    let start = Pos2::new(center.x, center.y - radius);
    painter.circle_filled(start, thickness / 2.0, color);
    let angle = -std::f32::consts::FRAC_PI_2 + frac * std::f32::consts::TAU;
    let end = Pos2::new(center.x + angle.cos() * radius, center.y + angle.sin() * radius);
    painter.circle_filled(end, thickness / 2.0, color);
}

pub fn scroll(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    ScrollArea::vertical()
        .auto_shrink([false, false])
        .show(ui, |ui| {
            add(ui);
        });
}

pub fn hline(ui: &mut Ui) {
    ui.add_space(4.0);
    let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 1.0), Sense::hover());
    ui.painter()
        .rect_filled(rect, CornerRadius::ZERO, Color32::from_rgb(28, 33, 44));
    ui.add_space(4.0);
}

/// Right-align helper.
pub fn right(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    ui.with_layout(Layout::right_to_left(Align::Center), add);
}

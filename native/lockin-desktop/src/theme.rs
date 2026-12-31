//! Visual language for the native app: the same dark ink, lime accent and
//! rounded cards as the web UI, tuned for egui's immediate-mode renderer.

use eframe::egui::{
    self, Color32, CornerRadius, FontFamily, FontId, Margin, RichText, Shadow, Stroke, TextStyle,
};

pub const BG: Color32 = Color32::from_rgb(7, 8, 10);
pub const BG2: Color32 = Color32::from_rgb(10, 12, 16);
pub const CARD: Color32 = Color32::from_rgb(17, 20, 27);
pub const CARD_HI: Color32 = Color32::from_rgb(23, 27, 36);
pub const BORDER: Color32 = Color32::from_rgb(34, 39, 51);
pub const BORDER_HI: Color32 = Color32::from_rgb(52, 60, 78);
pub const TEXT: Color32 = Color32::from_rgb(244, 246, 248);
pub const MUTED: Color32 = Color32::from_rgb(143, 152, 164);
pub const DIM: Color32 = Color32::from_rgb(80, 88, 101);
pub const LIME: Color32 = Color32::from_rgb(198, 242, 78);
pub const VIOLET: Color32 = Color32::from_rgb(139, 124, 255);
pub const TEAL: Color32 = Color32::from_rgb(94, 208, 196);
pub const AMBER: Color32 = Color32::from_rgb(255, 180, 84);
pub const RED: Color32 = Color32::from_rgb(255, 107, 107);

pub fn alpha(color: Color32, a: u8) -> Color32 {
    Color32::from_rgba_unmultiplied(color.r(), color.g(), color.b(), a)
}

pub fn kind_color(kind: &str) -> Color32 {
    match kind {
        "study" => LIME,
        "sleep" => VIOLET,
        "rest" => TEAL,
        _ => AMBER,
    }
}

pub fn setup(ctx: &egui::Context) {
    let mut v = egui::Visuals::dark();
    v.override_text_color = Some(TEXT);
    v.panel_fill = BG;
    v.window_fill = CARD;
    v.window_stroke = Stroke::new(1.0, BORDER);
    v.window_corner_radius = CornerRadius::same(16);
    v.window_shadow = Shadow {
        offset: [0, 16],
        blur: 40,
        spread: 0,
        color: Color32::from_black_alpha(140),
    };
    v.popup_shadow = Shadow {
        offset: [0, 8],
        blur: 24,
        spread: 0,
        color: Color32::from_black_alpha(90),
    };
    v.extreme_bg_color = CARD_HI;
    v.faint_bg_color = Color32::from_rgb(13, 16, 22);
    v.selection.bg_fill = alpha(LIME, 45);
    v.selection.stroke = Stroke::new(1.0, LIME);
    v.hyperlink_color = LIME;

    v.widgets.noninteractive.bg_fill = CARD;
    v.widgets.noninteractive.weak_bg_fill = CARD;
    v.widgets.noninteractive.bg_stroke = Stroke::new(1.0, BORDER);
    v.widgets.noninteractive.fg_stroke = Stroke::new(1.0, MUTED);
    v.widgets.noninteractive.corner_radius = CornerRadius::same(12);

    v.widgets.inactive.bg_fill = CARD_HI;
    v.widgets.inactive.weak_bg_fill = CARD_HI;
    v.widgets.inactive.bg_stroke = Stroke::new(1.0, BORDER);
    v.widgets.inactive.fg_stroke = Stroke::new(1.0, TEXT);
    v.widgets.inactive.corner_radius = CornerRadius::same(10);

    v.widgets.hovered.bg_fill = Color32::from_rgb(31, 37, 49);
    v.widgets.hovered.weak_bg_fill = Color32::from_rgb(31, 37, 49);
    v.widgets.hovered.bg_stroke = Stroke::new(1.0, BORDER_HI);
    v.widgets.hovered.fg_stroke = Stroke::new(1.0, TEXT);
    v.widgets.hovered.corner_radius = CornerRadius::same(10);

    v.widgets.active.bg_fill = Color32::from_rgb(40, 47, 62);
    v.widgets.active.weak_bg_fill = Color32::from_rgb(40, 47, 62);
    v.widgets.active.bg_stroke = Stroke::new(1.0, LIME);
    v.widgets.active.fg_stroke = Stroke::new(1.0, TEXT);
    v.widgets.active.corner_radius = CornerRadius::same(10);

    v.widgets.open = v.widgets.hovered;

    let mut style = (*ctx.global_style()).clone();
    style.visuals = v;
    style.spacing.item_spacing = egui::vec2(10.0, 10.0);
    style.spacing.button_padding = egui::vec2(12.0, 7.0);
    style.spacing.window_margin = Margin::same(18);
    style.spacing.interact_size.y = 34.0;
    style.spacing.scroll.bar_width = 8.0;
    style.spacing.scroll.floating = true;
    style.text_styles = [
        (TextStyle::Heading, FontId::new(26.0, FontFamily::Proportional)),
        (TextStyle::Body, FontId::new(14.0, FontFamily::Proportional)),
        (TextStyle::Button, FontId::new(13.0, FontFamily::Proportional)),
        (TextStyle::Small, FontId::new(11.5, FontFamily::Proportional)),
        (TextStyle::Monospace, FontId::new(12.5, FontFamily::Monospace)),
    ]
    .into_iter()
    .collect();
    ctx.set_global_style(style);
}

pub fn label(text: &str, size: f32, color: Color32) -> RichText {
    RichText::new(text).size(size).color(color)
}

pub fn strong(text: &str, size: f32, color: Color32) -> RichText {
    RichText::new(text).size(size).color(color).strong()
}

pub fn kicker(text: &str) -> RichText {
    RichText::new(text.to_uppercase())
        .size(10.5)
        .color(MUTED)
        .strong()
}

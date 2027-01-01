//! Visual language for the native app: the same dark ink, lime accent, soft
//! glows and rounded cards as the mobile app, tuned for egui's renderer.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;

use eframe::egui::epaint::text::{FontInsert, FontPriority, InsertFontFamily};
use eframe::egui::{
    self, Color32, CornerRadius, FontData, FontFamily, FontId, Margin, RichText, Shadow, Stroke,
    TextStyle,
};

pub const BG: Color32 = Color32::from_rgb(7, 8, 10);
pub const BG2: Color32 = Color32::from_rgb(10, 12, 15);
pub const PANEL: Color32 = Color32::from_rgb(14, 16, 21);
pub const PANEL2: Color32 = Color32::from_rgb(18, 21, 28);
pub const PANEL3: Color32 = Color32::from_rgb(23, 27, 36);
pub const CARD: Color32 = Color32::from_rgb(16, 19, 25);
pub const CARD_HI: Color32 = Color32::from_rgb(24, 28, 37);
pub const BORDER: Color32 = Color32::from_rgb(32, 36, 46);
pub const BORDER_HI: Color32 = Color32::from_rgb(52, 59, 74);
pub const TEXT: Color32 = Color32::from_rgb(244, 246, 248);
pub const MUTED: Color32 = Color32::from_rgb(154, 163, 174);
pub const DIM: Color32 = Color32::from_rgb(110, 119, 132);
pub const LIME: Color32 = Color32::from_rgb(198, 242, 78);
pub const LIME2: Color32 = Color32::from_rgb(217, 255, 110);
pub const INK: Color32 = Color32::from_rgb(10, 16, 4);
pub const BLUE: Color32 = Color32::from_rgb(112, 170, 255);
pub const VIOLET: Color32 = Color32::from_rgb(139, 124, 255);
pub const TEAL: Color32 = Color32::from_rgb(94, 208, 196);
pub const AMBER: Color32 = Color32::from_rgb(255, 180, 84);
pub const WARM: Color32 = Color32::from_rgb(255, 122, 77);
pub const RED: Color32 = Color32::from_rgb(255, 107, 107);
pub const GOOD: Color32 = Color32::from_rgb(124, 227, 139);

/// Corner radii, mirroring the web view tokens (xl 28 / lg 20 / md 14 / sm 12).
pub const R_XL: u8 = 28;
pub const R_LG: u8 = 20;
pub const R_MD: u8 = 14;
pub const R_SM: u8 = 12;

/// Named font family holding the semibold display face.
const FAM_BOLD: &str = "lockin-bold";
static BOLD_OK: AtomicBool = AtomicBool::new(false);

pub fn alpha(color: Color32, a: u8) -> Color32 {
    Color32::from_rgba_unmultiplied(color.r(), color.g(), color.b(), a)
}

/// Scale a color's existing opacity by `opacity` (0..=1).
pub fn fade(color: Color32, opacity: f32) -> Color32 {
    let a = (color.a() as f32 * opacity.clamp(0.0, 1.0)).round() as u8;
    alpha(color, a)
}

/// Mix two colors; `t` 0 → `a`, 1 → `b`.
pub fn mix(a: Color32, b: Color32, t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    let lerp = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    Color32::from_rgba_unmultiplied(
        lerp(a.r(), b.r()),
        lerp(a.g(), b.g()),
        lerp(a.b(), b.b()),
        lerp(a.a(), b.a()),
    )
}

/// A translucent tint of `color`, where `strength` is 0..=1.
pub fn glow(color: Color32, strength: f32) -> Color32 {
    alpha(color, (strength.clamp(0.0, 1.0) * 255.0).round() as u8)
}

pub fn bold_family() -> FontFamily {
    if BOLD_OK.load(Ordering::Relaxed) {
        FontFamily::Name(FAM_BOLD.into())
    } else {
        FontFamily::Proportional
    }
}

/// Honour the reduced-motion switch (also used by headless QA).
pub fn reduced_motion() -> bool {
    static REDUCED: OnceLock<bool> = OnceLock::new();
    *REDUCED.get_or_init(|| {
        std::env::var("LOCKIN_REDUCED_MOTION")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false)
    })
}

pub fn kind_color(kind: &str) -> Color32 {
    match kind {
        "study" => LIME,
        "sleep" => VIOLET,
        "rest" => TEAL,
        _ => AMBER,
    }
}

fn font_dir() -> PathBuf {
    match std::env::var_os("WINDIR") {
        Some(dir) if !dir.is_empty() => PathBuf::from(dir).join("Fonts"),
        _ => PathBuf::from(r"C:\Windows\Fonts"),
    }
}

/// Install Segoe UI (and Consolas for mono) as the primary faces so the app
/// reads like a native Windows product rather than egui's default light sans.
fn install_fonts(ctx: &egui::Context) {
    let dir = font_dir();
    let add = |name: &str, bytes: Vec<u8>, family: FontFamily| {
        ctx.add_font(FontInsert::new(
            name,
            FontData::from_owned(bytes),
            vec![InsertFontFamily {
                family,
                priority: FontPriority::Highest,
            }],
        ));
    };
    if let Ok(bytes) = std::fs::read(dir.join("segoeui.ttf")) {
        add("lockin-sans", bytes, FontFamily::Proportional);
    }
    if let Ok(bytes) = std::fs::read(dir.join("consola.ttf")) {
        add("lockin-mono", bytes, FontFamily::Monospace);
    }
    let bold = std::fs::read(dir.join("seguisb.ttf"))
        .or_else(|_| std::fs::read(dir.join("segoeuib.ttf")));
    if let Ok(bytes) = bold {
        add(FAM_BOLD, bytes, FontFamily::Name(FAM_BOLD.into()));
        BOLD_OK.store(true, Ordering::Relaxed);
    }
}

pub fn setup(ctx: &egui::Context) {
    install_fonts(ctx);
    let mut v = egui::Visuals::dark();
    v.override_text_color = Some(TEXT);
    v.panel_fill = BG;
    v.window_fill = CARD;
    v.window_stroke = Stroke::new(1.0, BORDER_HI);
    v.window_corner_radius = CornerRadius::same(R_LG);
    v.window_shadow = Shadow {
        offset: [0, 20],
        blur: 56,
        spread: 0,
        color: Color32::from_black_alpha(150),
    };
    v.popup_shadow = Shadow {
        offset: [0, 10],
        blur: 28,
        spread: 0,
        color: Color32::from_black_alpha(110),
    };
    v.extreme_bg_color = CARD_HI;
    v.faint_bg_color = Color32::from_rgb(12, 14, 18);
    v.selection.bg_fill = alpha(LIME, 45);
    v.selection.stroke = Stroke::new(1.0, LIME);
    v.hyperlink_color = LIME;

    v.widgets.noninteractive.bg_fill = CARD;
    v.widgets.noninteractive.weak_bg_fill = CARD;
    v.widgets.noninteractive.bg_stroke = Stroke::new(1.0, BORDER);
    v.widgets.noninteractive.fg_stroke = Stroke::new(1.0, MUTED);
    v.widgets.noninteractive.corner_radius = CornerRadius::same(R_SM);

    v.widgets.inactive.bg_fill = CARD_HI;
    v.widgets.inactive.weak_bg_fill = CARD_HI;
    v.widgets.inactive.bg_stroke = Stroke::new(1.0, BORDER);
    v.widgets.inactive.fg_stroke = Stroke::new(1.0, TEXT);
    v.widgets.inactive.corner_radius = CornerRadius::same(10);

    v.widgets.hovered.bg_fill = Color32::from_rgb(31, 36, 46);
    v.widgets.hovered.weak_bg_fill = Color32::from_rgb(31, 36, 46);
    v.widgets.hovered.bg_stroke = Stroke::new(1.0, BORDER_HI);
    v.widgets.hovered.fg_stroke = Stroke::new(1.0, TEXT);
    v.widgets.hovered.corner_radius = CornerRadius::same(10);

    v.widgets.active.bg_fill = Color32::from_rgb(40, 47, 61);
    v.widgets.active.weak_bg_fill = Color32::from_rgb(40, 47, 61);
    v.widgets.active.bg_stroke = Stroke::new(1.0, LIME);
    v.widgets.active.fg_stroke = Stroke::new(1.0, TEXT);
    v.widgets.active.corner_radius = CornerRadius::same(10);

    v.widgets.open = v.widgets.hovered;

    let mut style = (*ctx.global_style()).clone();
    style.visuals = v;
    style.spacing.item_spacing = egui::vec2(10.0, 10.0);
    style.spacing.button_padding = egui::vec2(14.0, 8.0);
    style.spacing.window_margin = Margin::same(20);
    style.spacing.interact_size.y = 36.0;
    style.spacing.scroll.bar_width = 8.0;
    style.spacing.scroll.floating = true;
    style.text_styles = [
        (TextStyle::Heading, FontId::new(26.0, bold_family())),
        (TextStyle::Body, FontId::new(14.0, FontFamily::Proportional)),
        (TextStyle::Button, FontId::new(13.0, bold_family())),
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
    RichText::new(text)
        .size(size)
        .color(color)
        .family(bold_family())
}

pub fn kicker(text: &str) -> RichText {
    RichText::new(text.to_uppercase())
        .size(10.0)
        .color(MUTED)
        .family(FontFamily::Monospace)
}

/// Muted uppercase label with an explicit colour.
pub fn kicker_col(text: &str, color: Color32) -> RichText {
    RichText::new(text.to_uppercase())
        .size(10.0)
        .color(color)
        .family(FontFamily::Monospace)
}

/// Monospace tabular number, used for big hero counts and clocks.
pub fn num(text: &str, size: f32, color: Color32) -> RichText {
    RichText::new(text)
        .size(size)
        .color(color)
        .family(FontFamily::Monospace)
}

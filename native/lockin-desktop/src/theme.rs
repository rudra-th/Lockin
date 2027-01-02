//! Visual language for the native app: the same dark ink, lime accent, soft
//! glows and rounded cards as the mobile app, tuned for egui's renderer.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{OnceLock, RwLock};

use eframe::egui::epaint::text::{FontInsert, FontPriority, InsertFontFamily};
use eframe::egui::{
    self, Color32, CornerRadius, FontData, FontFamily, FontId, Margin, RichText, Shadow, Stroke,
    TextStyle,
};

const RGB: fn(u8, u8, u8) -> Color32 = Color32::from_rgb;

#[derive(Clone, Copy)]
struct Palette {
    bg: Color32,
    bg2: Color32,
    panel: Color32,
    panel2: Color32,
    panel3: Color32,
    card: Color32,
    card_hi: Color32,
    border: Color32,
    border_hi: Color32,
    text: Color32,
    muted: Color32,
    dim: Color32,
    accent: Color32,
    accent2: Color32,
    ink: Color32,
    blue: Color32,
    violet: Color32,
    teal: Color32,
    amber: Color32,
    warm: Color32,
    red: Color32,
    good: Color32,
}

impl Default for Palette {
    fn default() -> Self {
        Self {
            bg: RGB(7, 8, 10),
            bg2: RGB(10, 12, 15),
            panel: RGB(14, 16, 21),
            panel2: RGB(18, 21, 28),
            panel3: RGB(23, 27, 36),
            card: RGB(16, 19, 25),
            card_hi: RGB(24, 28, 37),
            border: RGB(32, 36, 46),
            border_hi: RGB(52, 59, 74),
            text: RGB(244, 246, 248),
            muted: RGB(154, 163, 174),
            dim: RGB(110, 119, 132),
            accent: RGB(198, 242, 78),
            accent2: RGB(217, 255, 110),
            ink: RGB(10, 16, 4),
            blue: RGB(112, 170, 255),
            violet: RGB(139, 124, 255),
            teal: RGB(94, 208, 196),
            amber: RGB(255, 180, 84),
            warm: RGB(255, 122, 77),
            red: RGB(255, 107, 107),
            good: RGB(124, 227, 139),
        }
    }
}

static PALETTE: OnceLock<RwLock<Palette>> = OnceLock::new();

fn palette() -> Palette {
    PALETTE
        .get_or_init(|| RwLock::new(Palette::default()))
        .read()
        .map(|p| *p)
        .unwrap_or_default()
}

fn accent_colors(name: &str) -> (Color32, Color32, Color32) {
    match name {
        "brass" => (RGB(213, 164, 78), RGB(239, 197, 126), RGB(36, 21, 10)),
        "violet" => (RGB(183, 166, 255), RGB(211, 199, 255), RGB(20, 11, 46)),
        "amber" => (RGB(255, 157, 77), RGB(255, 193, 130), RGB(42, 23, 3)),
        "cyan" => (RGB(105, 230, 255), RGB(165, 241, 255), RGB(4, 25, 31)),
        "rose" => (RGB(255, 143, 163), RGB(255, 188, 199), RGB(42, 7, 16)),
        _ => (RGB(198, 242, 78), RGB(217, 255, 110), RGB(10, 16, 4)),
    }
}

fn look_neutrals(look: &str) -> Palette {
    let mut p = Palette::default();
    match look {
        "warm" => {
            p.bg = RGB(18, 19, 17);
            p.bg2 = RGB(22, 23, 20);
            p.panel = RGB(26, 27, 23);
            p.panel2 = RGB(32, 33, 28);
            p.panel3 = RGB(38, 39, 31);
            p.card = RGB(26, 27, 23);
            p.card_hi = RGB(38, 39, 31);
            p.border = RGB(44, 44, 38);
            p.border_hi = RGB(66, 66, 56);
            p.text = RGB(236, 238, 230);
            p.muted = RGB(168, 172, 159);
            p.dim = RGB(134, 138, 126);
        }
        "nocturne" => {
            p.bg = RGB(8, 9, 11);
            p.bg2 = RGB(12, 13, 17);
            p.panel = RGB(15, 16, 21);
            p.panel2 = RGB(21, 22, 28);
            p.panel3 = RGB(28, 29, 37);
            p.card = RGB(15, 16, 21);
            p.card_hi = RGB(28, 29, 37);
            p.border = RGB(34, 35, 44);
            p.border_hi = RGB(55, 57, 70);
            p.text = RGB(238, 240, 248);
            p.muted = RGB(150, 154, 170);
            p.dim = RGB(104, 108, 124);
        }
        "momentum" => {
            p.bg = RGB(6, 9, 7);
            p.bg2 = RGB(9, 13, 10);
            p.panel = RGB(13, 18, 15);
            p.panel2 = RGB(18, 24, 19);
            p.panel3 = RGB(24, 31, 26);
            p.card = RGB(13, 18, 15);
            p.card_hi = RGB(24, 31, 26);
            p.border = RGB(30, 38, 33);
            p.border_hi = RGB(48, 58, 52);
            p.text = RGB(241, 246, 242);
            p.muted = RGB(156, 168, 158);
            p.dim = RGB(126, 138, 128);
        }
        _ => {
            p.bg = RGB(8, 9, 11);
            p.bg2 = RGB(11, 13, 16);
            p.panel = RGB(14, 16, 21);
            p.panel2 = RGB(18, 21, 28);
            p.panel3 = RGB(23, 27, 36);
            p.card = RGB(16, 19, 25);
            p.card_hi = RGB(24, 28, 37);
        }
    }
    p
}

/// Apply one of the four mobile looks plus the chosen accent and dim switch.
pub fn set_appearance(ctx: &egui::Context, look: &str, accent_name: &str, dim: bool) {
    let mut p = look_neutrals(look);
    if dim {
        let w = look_neutrals("warm");
        p.bg = w.bg;
        p.bg2 = w.bg2;
        p.panel = w.panel;
        p.panel2 = w.panel2;
        p.panel3 = w.panel3;
        p.card = w.card;
        p.card_hi = w.card_hi;
        p.border = w.border;
        p.border_hi = w.border_hi;
        p.text = w.text;
        p.muted = w.muted;
        p.dim = w.dim;
    }
    let (a, a2, ink) = accent_colors(accent_name);
    p.accent = a;
    p.accent2 = a2;
    p.ink = ink;
    if let Some(lock) = PALETTE.get() {
        if let Ok(mut w) = lock.write() {
            *w = p;
        }
    } else {
        let _ = PALETTE.set(RwLock::new(p));
    }
    apply_visuals(ctx);
    ctx.request_repaint();
}

pub fn c_accent() -> Color32 { palette().accent }
pub fn c_accent2() -> Color32 { palette().accent2 }
pub fn c_ink() -> Color32 { palette().ink }
pub fn c_bg() -> Color32 { palette().bg }
pub fn c_bg2() -> Color32 { palette().bg2 }
pub fn c_panel() -> Color32 { palette().panel }
pub fn c_panel2() -> Color32 { palette().panel2 }
pub fn c_panel3() -> Color32 { palette().panel3 }
pub fn c_card() -> Color32 { palette().card }
pub fn c_card_hi() -> Color32 { palette().card_hi }
pub fn c_border() -> Color32 { palette().border }
pub fn c_border_hi() -> Color32 { palette().border_hi }
pub fn c_text() -> Color32 { palette().text }
pub fn c_muted() -> Color32 { palette().muted }
pub fn c_dim() -> Color32 { palette().dim }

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
        "study" => c_accent(),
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
    apply_visuals(ctx);
}

pub fn apply_visuals(ctx: &egui::Context) {
    let mut v = egui::Visuals::dark();
    v.override_text_color = Some(c_text());
    v.panel_fill = c_bg();
    v.window_fill = c_card();
    v.window_stroke = Stroke::new(1.0, c_border_hi());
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
    v.extreme_bg_color = c_card_hi();
    v.faint_bg_color = mix(c_bg(), c_card_hi(), 0.25);
    v.selection.bg_fill = alpha(c_accent(), 45);
    v.selection.stroke = Stroke::new(1.0, c_accent());
    v.hyperlink_color = c_accent();

    v.widgets.noninteractive.bg_fill = c_card();
    v.widgets.noninteractive.weak_bg_fill = c_card();
    v.widgets.noninteractive.bg_stroke = Stroke::new(1.0, c_border());
    v.widgets.noninteractive.fg_stroke = Stroke::new(1.0, c_muted());
    v.widgets.noninteractive.corner_radius = CornerRadius::same(R_SM);

    v.widgets.inactive.bg_fill = c_card_hi();
    v.widgets.inactive.weak_bg_fill = c_card_hi();
    v.widgets.inactive.bg_stroke = Stroke::new(1.0, c_border());
    v.widgets.inactive.fg_stroke = Stroke::new(1.0, c_text());
    v.widgets.inactive.corner_radius = CornerRadius::same(10);

    v.widgets.hovered.bg_fill = mix(c_card(), c_card_hi(), 0.65);
    v.widgets.hovered.weak_bg_fill = mix(c_card(), c_card_hi(), 0.65);
    v.widgets.hovered.bg_stroke = Stroke::new(1.0, c_border_hi());
    v.widgets.hovered.fg_stroke = Stroke::new(1.0, c_text());
    v.widgets.hovered.corner_radius = CornerRadius::same(10);

    v.widgets.active.bg_fill = mix(c_card_hi(), c_accent(), 0.14);
    v.widgets.active.weak_bg_fill = mix(c_card_hi(), c_accent(), 0.14);
    v.widgets.active.bg_stroke = Stroke::new(1.0, c_accent());
    v.widgets.active.fg_stroke = Stroke::new(1.0, c_text());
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
        .color(c_muted())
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

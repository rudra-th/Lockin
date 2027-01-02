//! Small native widgets and painters used across the views.
//!
//! The visual language follows the mobile app: flat ink panels that lift with
//! a soft shadow, a hairline glass highlight along the top edge, lime accents
//! that glow on hover, 0.97 press scale, and synthesized tactile ticks.

use std::f32::consts::TAU;

use eframe::egui::{
    self, Align, Align2, Color32, CornerRadius, FontFamily, FontId, Frame, Layout, Margin, Mesh,
    Painter, Pos2, Rect, Response, RichText, ScrollArea, Sense, Shape, Stroke, TextEdit,
    TextureId, Ui, Vec2,
};

use crate::audio::{self, Tick};
use crate::theme::*;

// ---------------------------------------------------------------------------
// Animation + paint helpers
// ---------------------------------------------------------------------------

/// Smooth 0..=1 ramp with an ease-out curve.
pub fn ease_out(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    1.0 - (1.0 - t).powi(3)
}

pub fn smooth(t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Seconds since app start, for looping ambient motion.
pub fn time(ui: &Ui) -> f32 {
    ui.input(|i| i.time) as f32
}

/// A 0..=1 breathing wave at `hz` cycles per second.
pub fn pulse(ui: &Ui, hz: f32) -> f32 {
    if reduced_motion() {
        return 0.5;
    }
    0.5 + 0.5 * (time(ui) * hz * TAU).sin()
}

pub fn anim_to(ui: &Ui, id: egui::Id, target: f32, secs: f32) -> f32 {
    if reduced_motion() {
        return target;
    }
    ui.ctx().animate_value_with_time(id, target, secs)
}

pub fn font_id(size: f32, bold: bool) -> FontId {
    FontId::new(
        size,
        if bold {
            bold_family()
        } else {
            FontFamily::Proportional
        },
    )
}

/// Radial gradient mesh as a shape (center tinted, rim transparent).
pub fn radial_shape(
    center: Pos2,
    rx: f32,
    ry: f32,
    color: Color32,
    strength: f32,
) -> Shape {
    if strength <= 0.001 || rx <= 0.0 || ry <= 0.0 {
        return Shape::Noop;
    }
    let core = glow(color, strength);
    let clear = alpha(color, 0);
    let mut mesh = Mesh::default();
    mesh.texture_id = TextureId::default();
    mesh.colored_vertex(center, core);
    let n = 40u32;
    for i in 0..=n {
        let a = i as f32 / n as f32 * TAU;
        mesh.colored_vertex(
            Pos2::new(center.x + a.cos() * rx, center.y + a.sin() * ry),
            clear,
        );
    }
    for i in 0..n {
        mesh.add_triangle(0, 1 + i, 2 + i);
    }
    Shape::mesh(mesh)
}

/// Paint a soft elliptical radial glow.
pub fn radial_glow(painter: &Painter, center: Pos2, rx: f32, ry: f32, color: Color32, strength: f32) {
    let shape = radial_shape(center, rx, ry, color, strength);
    if !matches!(shape, Shape::Noop) {
        painter.add(shape);
    }
}

/// A blurred rounded rectangle, used as a shadow or halo. Add it before the
/// solid shape it belongs to.
pub fn blurred_rect(rect: Rect, radius: u8, color: Color32, blur: f32) -> Shape {
    Shape::Rect(
        egui::epaint::RectShape::filled(rect, CornerRadius::same(radius), color)
            .with_blur_width(blur),
    )
}

/// Smooth horizontal gradient band, 1–2 px tall: transparent → color → transparent.
pub fn hairline_gradient(rect: Rect, color: Color32) -> Shape {
    let y0 = rect.top();
    let y1 = rect.bottom();
    let clear = alpha(color, 0);
    let mut mesh = Mesh::default();
    let base = mesh.vertices.len() as u32;
    mesh.colored_vertex(Pos2::new(rect.left(), y0), clear);
    mesh.colored_vertex(Pos2::new(rect.center().x, y0), color);
    mesh.colored_vertex(Pos2::new(rect.right(), y0), clear);
    mesh.colored_vertex(Pos2::new(rect.left(), y1), clear);
    mesh.colored_vertex(Pos2::new(rect.center().x, y1), color);
    mesh.colored_vertex(Pos2::new(rect.right(), y1), clear);
    mesh.add_triangle(base, base + 1, base + 4);
    mesh.add_triangle(base, base + 4, base + 3);
    mesh.add_triangle(base + 1, base + 2, base + 5);
    mesh.add_triangle(base + 1, base + 5, base + 4);
    Shape::mesh(mesh)
}

fn card_shapes(rect: Rect, radius: u8, fill: Color32, accent: Color32, glow_strength: f32) -> Shape {
    let rr = CornerRadius::same(radius);
    // Crisp, low-spread shadow matching the webview --shadow token.
    let shadow = blurred_rect(
        rect.translate(Vec2::new(0.0, 12.0)),
        radius,
        Color32::from_black_alpha(105),
        34.0,
    );
    let body_fill = if fill == c_card() { c_panel() } else { fill };
    let body = Shape::Rect(egui::epaint::RectShape::filled(rect, rr, body_fill));
    let active = glow_strength > 0.06;
    let border_col = if active {
        mix(c_border(), accent, 0.26)
    } else {
        c_border()
    };
    let border = Shape::Rect(egui::epaint::RectShape::stroke(
        rect,
        rr,
        Stroke::new(1.0, border_col),
        egui::StrokeKind::Inside,
    ));
    let inset = radius as f32 * 0.55 + 2.0;
    let mut shape = vec![shadow, body, border];
    if rect.width() > inset * 2.0 {
        // Inset top highlight: rgba(255,255,255,.04).
        let hi = Rect::from_min_max(
            Pos2::new(rect.left() + inset, rect.top() + 1.0),
            Pos2::new(rect.right() - inset, rect.top() + 2.0),
        );
        shape.push(hairline_gradient(hi, Color32::from_white_alpha(22)));
    }
    if active {
        // A calm accent seam replaces the old corner wash. No blurred halo.
        let seam = Rect::from_min_max(
            Pos2::new(rect.left() + inset + 6.0, rect.top() + 1.0),
            Pos2::new(rect.right() - inset - 6.0, rect.top() + 2.2),
        );
        let strength = (0.05 + glow_strength * 1.4).clamp(0.0, 0.45);
        shape.push(hairline_gradient(seam, alpha(accent, (strength * 255.0) as u8)));
    }
    Shape::Vec(shape)
}

/// A rounded panel with a crisp hairline border, soft shadow and top highlight.
pub fn panel<R>(
    ui: &mut Ui,
    radius: u8,
    margin: Margin,
    fill: Color32,
    add: impl FnOnce(&mut Ui) -> R,
) -> (Response, R) {
    panel_accent(ui, radius, margin, fill, c_accent(), 0.0, add)
}

/// Kept for call sites that pass an accent: now only tints the border and
/// adds a restrained top seam — no radial halo.
pub fn panel_accent<R>(
    ui: &mut Ui,
    radius: u8,
    margin: Margin,
    fill: Color32,
    accent: Color32,
    glow_strength: f32,
    add: impl FnOnce(&mut Ui) -> R,
) -> (Response, R) {
    let bg_idx = ui.painter().add(Shape::Noop);
    let frame = Frame::new()
        .fill(Color32::TRANSPARENT)
        .corner_radius(CornerRadius::same(radius))
        .inner_margin(margin);
    let inner = frame.show(ui, |ui| {
        ui.set_width(ui.available_width());
        add(ui)
    });
    let rect = inner.response.rect;
    ui.painter().set(bg_idx, card_shapes(rect, radius, fill, accent, glow_strength));
    (inner.response, inner.inner)
}

/// A card highlighted in `accent` while `intensity` is above zero. Uses a
/// tinted border and hairline seam rather than a neon wash.
pub fn glow_card(ui: &mut Ui, accent: Color32, intensity: f32, add: impl FnOnce(&mut Ui)) {
    let strength = 0.07 + 0.05 * intensity.clamp(0.0, 1.0);
    panel_accent(ui, R_LG, Margin::same(18), c_card(), accent, strength, add);
}

/// Draw a short vertical accent bar on the left edge of an already painted
/// panel. Call inside the card closure with the desired height.
pub fn accent_rule(ui: &mut Ui, accent: Color32, height: f32) {
    let (rect, _) = ui.allocate_exact_size(Vec2::new(3.0, height), Sense::hover());
    let p = ui.painter();
    let bar = Rect::from_center_size(rect.center(), Vec2::new(3.0, height));
    p.rect_filled(bar, CornerRadius::same(2), accent);
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

pub fn card(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    panel(ui, R_LG, Margin::same(18), c_card(), add);
}

pub fn card_frame() -> Frame {
    Frame::new()
        .fill(c_card())
        .stroke(Stroke::new(1.0, c_border()))
        .corner_radius(CornerRadius::same(R_LG))
        .inner_margin(Margin::same(18))
        .shadow(egui::Shadow {
            offset: [0, 10],
            blur: 28,
            spread: 0,
            color: Color32::from_black_alpha(70),
        })
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

struct BtnLook {
    fg: Color32,
    fill: Color32,
    fill_hover: Color32,
    stroke: Color32,
    stroke_hover: Color32,
    /// Halo color on hover; alpha 0 disables the halo.
    glow: Color32,
    glow_alpha: f32,
    pad: f32,
    height: f32,
    size: f32,
    bold: bool,
    radius: u8,
}

fn draw_button_in(
    ui: &mut Ui,
    text: &str,
    enabled: bool,
    look: BtnLook,
    width: Option<f32>,
) -> Response {
    let galley = ui
        .painter()
        .layout_no_wrap(text.to_owned(), font_id(look.size, look.bold), look.fg);
    let natural = Vec2::new(
        width.unwrap_or(galley.size().x + look.pad * 2.0),
        look.height,
    );
    let anim_id = ui.next_auto_id();
    let sense = if enabled { Sense::click() } else { Sense::hover() };
    let (rect, resp) = ui.allocate_exact_size(natural, sense);
    let hovered = enabled && resp.hovered();
    let pressed = enabled && resp.is_pointer_button_down_on();
    let hov = anim_to(ui, anim_id.with("h"), if hovered { 1.0 } else { 0.0 }, 0.13);
    let press = anim_to(ui, anim_id.with("p"), if pressed { 1.0 } else { 0.0 }, 0.08);
    if hovered {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if enabled && resp.clicked() {
        audio::tick(Tick::Tap);
    }
    let scale = 1.0 - 0.032 * press;
    let r = Rect::from_center_size(rect.center(), rect.size() * scale);
    let rr = CornerRadius::same(look.radius);
    let painter = ui.painter();

    // Hover halo: a tight lift, not a neon bloom.
    let halo_a = look.glow.a() as f32 / 255.0 * look.glow_alpha * hov * 0.6;
    if halo_a > 0.005 {
        let bloom = blurred_rect(
            r.translate(Vec2::new(0.0, 2.0)).expand(0.5),
            look.radius,
            alpha(look.glow, (halo_a * 255.0) as u8),
            10.0,
        );
        painter.add(bloom);
    }
    let fill = mix(look.fill, look.fill_hover, hov);
    let stroke = mix(look.stroke, look.stroke_hover, hov);
    painter.rect_filled(r, rr, fill);
    if stroke.a() > 0 {
        painter.rect_stroke(
            r,
            rr,
            Stroke::new(1.0, stroke),
            egui::StrokeKind::Inside,
        );
    }
    // Glass highlight along the top edge of the button.
    if look.radius < 40 && fill.a() > 200 {
        let top = Rect::from_min_max(
            Pos2::new(r.left() + 6.0, r.top() + 1.0),
            Pos2::new(r.right() - 6.0, r.top() + 2.0),
        );
        painter.add(hairline_gradient(
            top,
            Color32::from_white_alpha((18.0 + 18.0 * hov) as u8),
        ));
    }
    painter.galley(
        Pos2::new(
            r.center().x - galley.size().x * 0.5,
            r.center().y - galley.size().y * 0.5,
        ),
        galley,
        look.fg,
    );
    resp
}

fn draw_button(ui: &mut Ui, text: &str, enabled: bool, look: BtnLook) -> Response {
    draw_button_in(ui, text, enabled, look, None)
}

fn primary_look(enabled: bool, height: f32, size: f32, radius: u8) -> BtnLook {
    if enabled {
        BtnLook {
            fg: c_ink(),
            fill: c_accent(),
            fill_hover: c_accent2(),
            stroke: alpha(Color32::WHITE, 34),
            stroke_hover: alpha(Color32::WHITE, 80),
            glow: c_accent(),
            glow_alpha: 0.16,
            pad: 20.0,
            height,
            size,
            bold: true,
            radius,
        }
    } else {
        BtnLook {
            fg: alpha(c_muted(), 130),
            fill: alpha(Color32::WHITE, 8),
            fill_hover: alpha(Color32::WHITE, 8),
            stroke: c_border(),
            stroke_hover: c_border(),
            glow: Color32::TRANSPARENT,
            glow_alpha: 0.0,
            pad: 20.0,
            height,
            size,
            bold: true,
            radius,
        }
    }
}

pub fn primary(ui: &mut Ui, text: &str, enabled: bool) -> Response {
    draw_button(ui, text, enabled, primary_look(enabled, 44.0, 13.5, 14))
}

/// Full-width primary action in the big phone-style pill used on mobile.
pub fn primary_block(ui: &mut Ui, text: &str, enabled: bool) -> Response {
    let width = ui.available_width();
    draw_button_in(
        ui,
        text,
        enabled,
        primary_look(enabled, 50.0, 15.0, 16),
        Some(width),
    )
}

/// Small square +/− stepper button with rounded corners and a hover lift.
pub fn step_button(ui: &mut Ui, glyph: &str, enabled: bool) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(28.0), if enabled { Sense::click() } else { Sense::hover() });
    let id = resp.id.with("step");
    let hov = anim_to(ui, id.with("h"), if enabled && resp.hovered() { 1.0 } else { 0.0 }, 0.13);
    let press = anim_to(ui, id.with("p"), if enabled && resp.is_pointer_button_down_on() { 1.0 } else { 0.0 }, 0.08);
    if enabled && resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if enabled && resp.clicked() {
        audio::tick(Tick::Tap);
    }
    let r = Rect::from_center_size(rect.center(), rect.size() * (1.0 - 0.06 * press));
    let p = ui.painter();
    p.rect_filled(r, CornerRadius::same(8), mix(c_card_hi(), Color32::from_rgb(32, 38, 50), hov));
    p.rect_stroke(
        r,
        CornerRadius::same(8),
        Stroke::new(1.0, mix(c_border(), mix(c_border_hi(), c_accent(), 0.35), hov)),
        egui::StrokeKind::Inside,
    );
    let col = if !enabled {
        alpha(c_muted(), 110)
    } else {
        mix(c_text(), c_accent(), hov * 0.4)
    };
    p.text(
        r.center(),
        egui::Align2::CENTER_CENTER,
        glyph,
        font_id(15.0, true),
        col,
    );
    resp
}

/// A small borderless icon button (remove, close) with a soft red hover halo.
pub fn icon_button(ui: &mut Ui, glyph: &str) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(24.0), Sense::click());
    let id = resp.id.with("icon");
    let hov = anim_to(ui, id.with("h"), if resp.hovered() { 1.0 } else { 0.0 }, 0.13);
    let press = anim_to(ui, id.with("p"), if resp.is_pointer_button_down_on() { 1.0 } else { 0.0 }, 0.08);
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if resp.clicked() {
        audio::tick(Tick::Tap);
    }
    let r = Rect::from_center_size(rect.center(), rect.size() * (1.0 - 0.08 * press));
    let p = ui.painter();
    if hov > 0.01 {
        p.rect_filled(r, CornerRadius::same(8), alpha(RED, (28.0 * hov) as u8));
    }
    p.text(
        r.center(),
        Align2::CENTER_CENTER,
        glyph,
        font_id(15.0, true),
        mix(c_dim(), RED, hov),
    );
    resp
}

pub fn ghost(ui: &mut Ui, text: &str) -> Response {
    ghost_enabled(ui, text, true)
}

pub fn ghost_enabled(ui: &mut Ui, text: &str, enabled: bool) -> Response {
    let look = if enabled {
        BtnLook {
            fg: c_text(),
            fill: alpha(Color32::WHITE, 10),
            fill_hover: alpha(Color32::WHITE, 18),
            stroke: c_border(),
            stroke_hover: c_border_hi(),
            glow: c_accent(),
            glow_alpha: 0.0,
            pad: 15.0,
            height: 38.0,
            size: 13.0,
            bold: false,
            radius: 12,
        }
    } else {
        BtnLook {
            fg: alpha(c_muted(), 150),
            fill: alpha(Color32::WHITE, 6),
            fill_hover: alpha(Color32::WHITE, 6),
            stroke: c_border(),
            stroke_hover: c_border(),
            glow: Color32::TRANSPARENT,
            glow_alpha: 0.0,
            pad: 15.0,
            height: 38.0,
            size: 13.0,
            bold: false,
            radius: 12,
        }
    };
    draw_button(ui, text, enabled, look)
}

pub fn danger(ui: &mut Ui, text: &str) -> Response {
    draw_button(
        ui,
        text,
        true,
        BtnLook {
            fg: RED,
            fill: alpha(RED, 20),
            fill_hover: alpha(RED, 40),
            stroke: alpha(RED, 75),
            stroke_hover: alpha(RED, 150),
            glow: RED,
            glow_alpha: 0.06,
            pad: 15.0,
            height: 38.0,
            size: 13.0,
            bold: false,
            radius: 12,
        },
    )
}

pub fn chip(ui: &mut Ui, text: &str, selected: bool, accent: Color32) -> Response {
    let (fg, fill, fill_hover, stroke, stroke_hover, glow_col, ga) = if selected {
        (
            accent,
            alpha(accent, 24),
            alpha(accent, 34),
            alpha(accent, 125),
            accent,
            accent,
            0.05,
        )
    } else {
        (
            c_muted(),
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 15),
            c_border(),
            c_border_hi(),
            Color32::TRANSPARENT,
            0.0,
        )
    };
    draw_button(
        ui,
        text,
        true,
        BtnLook {
            fg,
            fill,
            fill_hover,
            stroke,
            stroke_hover,
            glow: glow_col,
            glow_alpha: ga,
            pad: 13.0,
            height: 30.0,
            size: 12.5,
            bold: selected,
            radius: 99,
        },
    )
}

pub fn small_chip(ui: &mut Ui, text: &str, selected: bool) -> Response {
    let (fg, fill, fill_hover, stroke, stroke_hover, glow_col, ga) = if selected {
        (
            c_accent(),
            alpha(c_accent(), 22),
            alpha(c_accent(), 32),
            alpha(c_accent(), 115),
            c_accent(),
            c_accent(),
            0.0,
        )
    } else {
        (
            c_muted(),
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 15),
            c_border(),
            c_border_hi(),
            Color32::TRANSPARENT,
            0.0,
        )
    };
    draw_button(
        ui,
        text,
        true,
        BtnLook {
            fg,
            fill,
            fill_hover,
            stroke,
            stroke_hover,
            glow: glow_col,
            glow_alpha: ga,
            pad: 11.0,
            height: 27.0,
            size: 11.5,
            bold: selected,
            radius: 9,
        },
    )
}

/// A pill toggle: filled accent when on, quiet outline when off.
pub fn toggle_chip(ui: &mut Ui, text: &str, on: bool, accent: Color32) -> Response {
    let (fg, fill, fill_hover, stroke, stroke_hover, glow_col, ga) = if on {
        (
            c_ink(),
            accent,
            mix(accent, Color32::WHITE, 0.14),
            accent,
            mix(accent, Color32::WHITE, 0.3),
            accent,
            0.08,
        )
    } else {
        (
            c_muted(),
            alpha(Color32::WHITE, 8),
            alpha(Color32::WHITE, 15),
            c_border(),
            c_border_hi(),
            Color32::TRANSPARENT,
            0.0,
        )
    };
    draw_button(
        ui,
        text,
        true,
        BtnLook {
            fg,
            fill,
            fill_hover,
            stroke,
            stroke_hover,
            glow: glow_col,
            glow_alpha: ga,
            pad: 14.0,
            height: 32.0,
            size: 12.5,
            bold: on,
            radius: 99,
        },
    )
}

/// Animated switch (track + sliding thumb).
pub fn switch(ui: &mut Ui, on: bool, accent: Color32) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(42.0, 24.0), Sense::click());
    let anim_id = resp.id.with("sw");
    let t = anim_to(ui, anim_id, if on { 1.0 } else { 0.0 }, 0.2);
    let hov = anim_to(ui, anim_id.with("h"), if resp.hovered() { 1.0 } else { 0.0 }, 0.13);
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if resp.clicked() {
        audio::tick(Tick::Tap);
    }
    let p = ui.painter();
    let track = Rect::from_center_size(rect.center(), Vec2::new(40.0, 24.0));
    let track_fill = mix(
        mix(Color32::from_rgb(25, 29, 38), Color32::from_rgb(34, 39, 51), hov),
        accent,
        t,
    );
    p.rect_filled(track, CornerRadius::same(12), track_fill);
    p.rect_stroke(
        track,
        CornerRadius::same(12),
        Stroke::new(
            1.0,
            mix(mix(c_border(), c_border_hi(), hov).gamma_multiply(1.1), accent, t * 0.55),
        ),
        egui::StrokeKind::Inside,
    );
    let x = track.left() + 12.0 + (track.width() - 24.0) * t;
    let thumb_c = Pos2::new(x, track.center().y);
    let thumb = mix(Color32::from_rgb(196, 204, 214), c_ink(), t);
    p.circle_filled(thumb_c, 9.0, thumb);
    resp
}

// ---------------------------------------------------------------------------
// Task check circle
// ---------------------------------------------------------------------------

/// Round task checkbox with an animated tick and a satisfying snap.
pub fn check_circle(ui: &mut Ui, checked: bool) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(22.0), Sense::click());
    let anim_id = resp.id.with("chk");
    let t = anim_to(ui, anim_id, if checked { 1.0 } else { 0.0 }, 0.2);
    let hov = anim_to(
        ui,
        anim_id.with("h"),
        if resp.hovered() { 1.0 } else { 0.0 },
        0.13,
    );
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if resp.clicked() {
        audio::tick(if checked { Tick::Tap } else { Tick::Snap });
    }
    let p = ui.painter();
    let c = rect.center();
    let fill = mix(Color32::TRANSPARENT, c_accent(), t);
    let stroke_col = mix(mix(c_border_hi(), c_accent(), hov * 0.5), c_accent2(), t);
    p.circle(c, 9.0, fill, Stroke::new(1.5, stroke_col));
    if hov > 0.01 && t < 0.5 {
        p.circle_filled(c, 2.0 + hov * 1.5, alpha(c_accent(), (hov * 50.0) as u8));
    }
    if t > 0.25 {
        // Tick draws on as the circle fills.
        let a = Pos2::new(c.x - 3.6, c.y + 0.2);
        let b = Pos2::new(c.x - 1.0, c.y + 2.8);
        let d = Pos2::new(c.x + 4.0, c.y - 2.8);
        let stroke = Stroke::new(1.9, alpha(c_ink(), ((t - 0.25) / 0.75 * 255.0) as u8));
        p.line_segment([a, b], stroke);
        if t > 0.5 {
            p.line_segment([b, d], stroke);
        }
    }
    resp
}

// ---------------------------------------------------------------------------
// Live indicator + ring + bars
// ---------------------------------------------------------------------------

/// A pulsing live dot with halo. Requests repaints only while actively live.
pub fn live_dot(ui: &mut Ui, color: Color32, active: bool) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(16.0), Sense::hover());
    let p = ui.painter();
    let c = rect.center();
    if active {
        let wave = pulse(ui, 1.0 / 1.8);
        let ring_r = 4.4 + 3.0 * (1.0 - wave);
        p.circle_stroke(c, ring_r, Stroke::new(1.1, alpha(color, (wave * 95.0) as u8)));
        p.circle_filled(c, 3.6, color);
        if !reduced_motion() {
            ui.ctx()
                .request_repaint_after(std::time::Duration::from_millis(40));
        }
    } else {
        p.circle_filled(c, 3.4, alpha(color, 120));
    }
    resp
}

/// Ring progress drawn with a polyline arc plus an optional soft halo.
pub fn ring(
    painter: &Painter,
    center: Pos2,
    radius: f32,
    thickness: f32,
    frac: f32,
    color: Color32,
) {
    ring_glow(painter, center, radius, thickness, frac, color, 0.0);
}

pub fn ring_glow(
    painter: &Painter,
    center: Pos2,
    radius: f32,
    thickness: f32,
    frac: f32,
    color: Color32,
    halo: f32,
) {
    let track = Color32::from_rgb(25, 29, 38);
    painter.circle_stroke(center, radius, Stroke::new(thickness, track));
    let frac = frac.clamp(0.0, 1.0);
    if frac <= 0.0001 {
        return;
    }
    let segments = ((frac * 180.0).ceil() as usize).max(2);
    let mut pts: Vec<Pos2> = Vec::with_capacity(segments + 1);
    for i in 0..=segments {
        let t = i as f32 / segments as f32;
        let angle = -std::f32::consts::FRAC_PI_2 + t * frac * TAU;
        pts.push(Pos2::new(
            center.x + angle.cos() * radius,
            center.y + angle.sin() * radius,
        ));
    }
    // Restrained halo: a slim translucent rim, never a blurred bloom.
    if halo > 0.005 {
        let halo_stroke = Stroke::new(
            thickness + 4.0,
            alpha(color, (0.10 * halo * 255.0) as u8),
        );
        for w in pts.windows(2) {
            painter.line_segment([w[0], w[1]], halo_stroke);
        }
    }
    for w in pts.windows(2) {
        painter.line_segment([w[0], w[1]], Stroke::new(thickness, color));
    }
    // Rounded cap at the moving tip.
    if let Some(last) = pts.last() {
        painter.circle_filled(*last, thickness * 0.5, mix(color, Color32::WHITE, 0.18));
    }
    let start = Pos2::new(center.x, center.y - radius);
    painter.circle_filled(start, thickness / 2.0, color);
}

/// A slim lime slider with a glowing thumb; snaps to `step`.
pub fn slider(ui: &mut Ui, value: &mut f32, min: f32, max: f32, step: f32) -> Response {
    let (rect, mut resp) =
        ui.allocate_exact_size(Vec2::new(ui.available_width(), 26.0), Sense::click_and_drag());
    let id = resp.id.with("sl");
    let pad = 8.0;
    let track = Rect::from_min_max(
        Pos2::new(rect.left() + pad, rect.center().y - 2.5),
        Pos2::new(rect.right() - pad, rect.center().y + 2.5),
    );
    let mut v = value.clamp(min, max);
    if (resp.dragged() || resp.clicked()) && track.width() > 1.0 {
        if let Some(pos) = ui.ctx().pointer_interact_pos() {
            let t = ((pos.x - track.left()) / track.width()).clamp(0.0, 1.0);
            let raw = min + t * (max - min);
            v = ((raw / step).round() * step).clamp(min, max);
        }
    }
    if resp.clicked() {
        audio::tick(Tick::Tap);
    }
    if resp.hovered() || resp.dragged() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    let frac = ((v - min) / (max - min).max(1e-6)).clamp(0.0, 1.0);
    let anim = anim_to(ui, id.with("v"), frac, 0.12);
    *value = v;
    let hov = anim_to(
        ui,
        id.with("h"),
        if resp.hovered() || resp.dragged() { 1.0 } else { 0.0 },
        0.14,
    );
    let p = ui.painter();
    p.rect_filled(track, CornerRadius::same(3), alpha(Color32::WHITE, 12));
    if anim > 0.005 {
        let fill = Rect::from_min_max(
            track.min,
            Pos2::new(track.left() + track.width() * anim, track.bottom()),
        );
        p.rect_filled(fill, CornerRadius::same(3), c_accent());
    }
    let thumb_c = Pos2::new(track.left() + track.width() * anim, rect.center().y);
    let r = 7.5 + hov * 0.8;
    p.circle_filled(thumb_c, r, mix(c_accent(), Color32::WHITE, 0.10 + 0.08 * hov));
    p.circle_filled(thumb_c, 2.6, c_ink());
    resp.mark_changed();
    resp
}

pub fn thin_bar(ui: &mut Ui, frac: f32, accent: Color32, height: f32) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(ui.available_width(), height), Sense::hover());
    let anim_id = resp.id.with("bar");
    let target = frac.clamp(0.0, 1.0);
    let f = if reduced_motion() {
        target
    } else {
        let first = ui.ctx().animate_value_with_time(anim_id, target, 0.55);
        // Ease-out applied on top of egui's linear interpolation.
        ease_out(first)
    };
    let radius = (height / 2.0).round() as u8;
    let p = ui.painter();
    p.rect_filled(rect, CornerRadius::same(radius), alpha(Color32::WHITE, 12));
    if f > 0.0 {
        let w = (rect.width() * f).max(height);
        let fill = Rect::from_min_size(rect.min, Vec2::new(w.min(rect.width()), rect.height()));
        let fr = CornerRadius::same(radius);
        p.rect_filled(fill, fr, accent);
        // Single crisp highlight instead of a neon tip.
        if fill.width() > height + 4.0 {
            let hi = Rect::from_min_max(
                Pos2::new(fill.left() + height * 0.5, fill.top() + 1.0),
                Pos2::new(fill.right() - height * 0.5, fill.top() + 1.0 + (height * 0.18).max(1.0)),
            );
            p.rect_filled(hi, CornerRadius::same(1), alpha(Color32::WHITE, 45));
        }
    }
    resp
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

/// Bottom tab bar item: icon over a short label, phone style.
pub fn tab_item(ui: &mut Ui, icon: &str, label: &str, active: bool, width: f32) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(width, 52.0), Sense::click());
    let id = ui.next_auto_id();
    let t = anim_to(ui, id.with("t"), if active { 1.0 } else { 0.0 }, 0.18);
    let hov = anim_to(
        ui,
        id.with("h"),
        if resp.hovered() && !active { 1.0 } else { 0.0 },
        0.14,
    );
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if resp.clicked() {
        audio::tick(Tick::Tap);
    }
    let p = ui.painter();
    if active {
        p.rect_filled(
            rect.shrink2(Vec2::new(6.0, 2.0)),
            CornerRadius::same(16),
            alpha(c_accent(), 22),
        );
    }
    let col = mix(mix(c_muted(), c_text(), hov), c_accent(), t);
    paint_nav_icon(p, icon, Pos2::new(rect.center().x, rect.top() + 18.0), col);
    p.text(
        Pos2::new(rect.center().x, rect.top() + 39.0),
        Align2::CENTER_CENTER,
        label,
        font_id(10.5, active),
        col,
    );
    resp
}

pub fn paint_nav_icon(p: &Painter, name: &str, c: Pos2, color: Color32) {
    let s = Stroke::new(1.7, color);
    match name {
        "Today" => {
            p.circle_stroke(c, 6.2, s);
            p.circle_filled(c, 2.3, color);
        }
        "Focus" => {
            p.circle_stroke(c, 6.6, s);
            p.circle_filled(c, 2.6, color);
            // little ticks at the cardinal points
            for (dx, dy) in [(0.0, -8.6), (0.0, 8.6), (-8.6, 0.0), (8.6, 0.0)] {
                let from = Pos2::new(c.x + dx * 0.72, c.y + dy * 0.72);
                let to = Pos2::new(c.x + dx, c.y + dy);
                if dx == 0.0 || dy == 0.0 {
                    // only top and bottom ticks keep it clean
                    if dx == 0.0 {
                        p.line_segment([from, to], Stroke::new(1.6, color));
                    }
                }
            }
        }
        "Plan" => {
            let r = Rect::from_center_size(Pos2::new(c.x, c.y + 0.6), Vec2::new(13.0, 11.5));
            p.rect_stroke(r, CornerRadius::same(3), s, egui::StrokeKind::Inside);
            p.line_segment(
                [
                    Pos2::new(r.left() + 0.5, r.top() + 4.0),
                    Pos2::new(r.right() - 0.5, r.top() + 4.0),
                ],
                Stroke::new(1.5, color),
            );
            for dx in [-3.2_f32, 3.2] {
                p.line_segment(
                    [
                        Pos2::new(c.x + dx, r.top() - 2.2),
                        Pos2::new(c.x + dx, r.top() + 1.0),
                    ],
                    Stroke::new(1.6, color),
                );
            }
        }
        "Blocking" => {
            let pts = vec![
                Pos2::new(c.x, c.y - 7.2),
                Pos2::new(c.x + 5.8, c.y - 4.8),
                Pos2::new(c.x + 5.4, c.y + 1.4),
                Pos2::new(c.x, c.y + 6.8),
                Pos2::new(c.x - 5.4, c.y + 1.4),
                Pos2::new(c.x - 5.8, c.y - 4.8),
            ];
            p.add(Shape::convex_polygon(pts, Color32::TRANSPARENT, s));
        }
        "Progress" => {
            for (i, h) in [5.0_f32, 9.0, 13.0].iter().enumerate() {
                let x = c.x - 5.2 + i as f32 * 5.0;
                let r = Rect::from_min_max(
                    Pos2::new(x - 1.4, c.y + 6.0 - h),
                    Pos2::new(x + 1.4, c.y + 6.0),
                );
                p.rect_filled(r, CornerRadius::same(1), color);
            }
        }
        "Settings" => {
            for (dy, knob) in [(-3.4_f32, -2.4_f32), (3.4, 2.6)] {
                p.line_segment(
                    [
                        Pos2::new(c.x - 6.6, c.y + dy),
                        Pos2::new(c.x + 6.6, c.y + dy),
                    ],
                    Stroke::new(1.6, color),
                );
                p.circle_filled(Pos2::new(c.x + knob, c.y + dy), 2.3, color);
            }
        }
        _ => {
            p.circle_filled(c, 3.5, color);
        }
    }
}

fn arc_points(c: Pos2, r: f32, a0: f32, a1: f32, n: usize) -> Vec<Pos2> {
    (0..=n)
        .map(|i| {
            let a = a0 + (a1 - a0) * i as f32 / n as f32;
            Pos2::new(c.x + a.cos() * r, c.y + a.sin() * r)
        })
        .collect()
}

/// Line/solid vector icon set shared across the shell and views.
pub fn paint_icon(p: &Painter, name: &str, c: Pos2, size: f32, color: Color32) {
    let h = (size * 0.5).max(3.0);
    let sw = (size * 0.105).clamp(1.25, 2.2);
    let s = Stroke::new(sw, color);
    let pt = |x: f32, y: f32| Pos2::new(c.x + x * h, c.y + y * h);
    let line = |pts: Vec<Pos2>, st: Stroke| {
        p.add(Shape::line(pts, st));
    };
    let closed = |pts: Vec<Pos2>, fill: Color32, st: Stroke| {
        p.add(Shape::convex_polygon(pts, fill, st));
    };
    match name {
        "today" | "target" => {
            p.circle_stroke(c, h * 0.72, s);
            p.circle_filled(c, h * 0.26, color);
        }
        "focus" => {
            p.circle_stroke(c, h * 0.60, s);
            p.circle_filled(c, h * 0.22, color);
            for (dx, dy) in [(0.0, -1.0), (0.0, 1.0), (-1.0, 0.0), (1.0, 0.0)] {
                p.line_segment(
                    [pt(dx * 0.66, dy * 0.66), pt(dx * 0.9, dy * 0.9)],
                    s,
                );
            }
        }
        "play" => {
            closed(
                vec![pt(-0.45, -0.62), pt(0.66, 0.0), pt(-0.45, 0.62)],
                color,
                Stroke::NONE,
            );
        }
        "pause" => {
            p.rect_filled(
                Rect::from_min_max(pt(-0.5, -0.62), pt(-0.14, 0.62)),
                CornerRadius::same(2),
                color,
            );
            p.rect_filled(
                Rect::from_min_max(pt(0.14, -0.62), pt(0.5, 0.62)),
                CornerRadius::same(2),
                color,
            );
        }
        "clock" | "timer" => {
            p.circle_stroke(c, h * 0.72, s);
            p.line_segment([c, pt(0.0, -0.42)], s);
            p.line_segment([c, pt(0.32, 0.18)], s);
        }
        "calendar" | "plan" => {
            let r = Rect::from_min_max(pt(-0.72, -0.58), pt(0.72, 0.72));
            p.rect_stroke(r, CornerRadius::same(3), s, egui::StrokeKind::Inside);
            p.line_segment([pt(-0.72, -0.2), pt(0.72, -0.2)], s);
            p.line_segment([pt(-0.34, -0.84), pt(-0.34, -0.42)], s);
            p.line_segment([pt(0.34, -0.84), pt(0.34, -0.42)], s);
        }
        "shield" | "block" | "shield-check" => {
            let pts = vec![
                pt(0.0, -0.8),
                pt(0.62, -0.54),
                pt(0.57, 0.14),
                pt(0.0, 0.82),
                pt(-0.57, 0.14),
                pt(-0.62, -0.54),
            ];
            p.add(Shape::convex_polygon(pts.clone(), Color32::TRANSPARENT, s));
            if name == "shield-check" {
                line(vec![pt(-0.28, 0.0), pt(-0.06, 0.22), pt(0.32, -0.2)], s);
            }
        }
        "chart" | "progress" => {
            for (x, top) in [(-0.55, 0.05), (0.0, -0.62), (0.55, -0.28)] {
                let r = Rect::from_min_max(pt(x - 0.17, top), pt(x + 0.17, 0.68));
                p.rect_filled(r, CornerRadius::same(2), color);
            }
        }
        "settings" | "sliders" => {
            for (y, knob) in [(-0.34, 0.24), (0.34, -0.24)] {
                p.line_segment([pt(-0.72, y), pt(0.72, y)], s);
                p.circle_filled(pt(knob, y), h * 0.2, color);
            }
        }
        "flame" => {
            closed(
                vec![pt(-0.34, 0.02), pt(0.0, -0.84), pt(0.34, 0.02)],
                color,
                Stroke::NONE,
            );
            p.circle_filled(pt(0.0, 0.24), h * 0.5, color);
        }
        "check" => {
            line(vec![pt(-0.55, 0.05), pt(-0.12, 0.48), pt(0.62, -0.48)], Stroke::new(sw.max(1.8), color));
        }
        "bolt" => {
            p.add(Shape::closed_line(
                vec![
                    pt(0.16, -0.82),
                    pt(-0.48, 0.08),
                    pt(-0.05, 0.08),
                    pt(-0.18, 0.82),
                    pt(0.48, -0.08),
                    pt(0.05, -0.08),
                ],
                s,
            ));
        }
        "globe" => {
            p.circle_stroke(c, h * 0.72, s);
            p.line_segment([pt(-0.72, 0.0), pt(0.72, 0.0)], s);
            let ellipse = arc_points(c, h * 0.72, 0.0, TAU, 28)
                .into_iter()
                .map(|q| Pos2::new(c.x + (q.x - c.x) * 0.46, q.y))
                .collect();
            p.add(Shape::closed_line(ellipse, s));
        }
        "app" | "grid" => {
            for (dx, dy) in [(-0.38, -0.38), (0.38, -0.38), (-0.38, 0.38), (0.38, 0.38)] {
                let r = Rect::from_center_size(pt(dx, dy), Vec2::splat(h * 0.46));
                p.rect_filled(r, CornerRadius::same(2), color);
            }
        }
        "spark" => {
            p.line_segment([pt(0.0, -0.78), pt(0.0, 0.78)], Stroke::new(sw * 0.8, color));
            p.line_segment([pt(-0.78, 0.0), pt(0.78, 0.0)], Stroke::new(sw * 0.8, color));
            p.line_segment([pt(-0.3, -0.3), pt(0.3, 0.3)], Stroke::new(sw * 0.7, color));
            p.line_segment([pt(-0.3, 0.3), pt(0.3, -0.3)], Stroke::new(sw * 0.7, color));
        }
        "lock" => {
            let r = Rect::from_min_max(pt(-0.56, -0.08), pt(0.56, 0.72));
            p.rect_stroke(r, CornerRadius::same(3), s, egui::StrokeKind::Inside);
            let arc = arc_points(pt(0.0, -0.08), h * 0.34, std::f32::consts::PI, TAU, 14);
            p.add(Shape::line(arc, s));
            p.circle_filled(pt(0.0, 0.32), h * 0.1, color);
        }
        "moon" => {
            let outer = arc_points(pt(0.05, 0.0), h * 0.72, 0.85, 5.43, 24);
            let inner = arc_points(pt(0.34, 0.0), h * 0.55, 4.75, 1.53, 18);
            let mut pts = outer;
            pts.extend(inner);
            p.add(Shape::closed_line(pts, s));
        }
        "book" => {
            let r = Rect::from_min_max(pt(-0.62, -0.72), pt(0.62, 0.72));
            p.rect_stroke(r, CornerRadius::same(3), s, egui::StrokeKind::Inside);
            p.line_segment([pt(-0.3, -0.72), pt(-0.3, 0.72)], s);
            p.line_segment([pt(-0.08, -0.32), pt(0.42, -0.32)], s);
            p.line_segment([pt(-0.08, 0.02), pt(0.42, 0.02)], s);
        }
        "arrow" => {
            p.line_segment([pt(-0.68, 0.0), pt(0.64, 0.0)], s);
            line(vec![pt(0.16, -0.42), pt(0.64, 0.0), pt(0.16, 0.42)], s);
        }
        "search" => {
            p.circle_stroke(pt(-0.12, -0.12), h * 0.5, s);
            p.line_segment([pt(0.24, 0.24), pt(0.7, 0.7)], Stroke::new(sw * 1.1, color));
        }
        "plus" => {
            p.line_segment([pt(-0.62, 0.0), pt(0.62, 0.0)], s);
            p.line_segment([pt(0.0, -0.62), pt(0.0, 0.62)], s);
        }
        "minus" => {
            p.line_segment([pt(-0.62, 0.0), pt(0.62, 0.0)], s);
        }
        "flag" => {
            p.line_segment([pt(-0.46, -0.78), pt(-0.46, 0.8)], s);
            let flag = vec![pt(-0.46, -0.7), pt(0.58, -0.46), pt(-0.46, -0.08)];
            p.add(Shape::convex_polygon(flag, color, Stroke::NONE));
        }
        "user" => {
            p.circle_stroke(pt(0.0, -0.3), h * 0.32, s);
            line(
                vec![
                    pt(-0.64, 0.78),
                    pt(-0.5, 0.36),
                    pt(-0.24, 0.18),
                    pt(0.24, 0.18),
                    pt(0.5, 0.36),
                    pt(0.64, 0.78),
                ],
                s,
            );
        }
        "edit" => {
            line(
                vec![
                    pt(-0.55, 0.56),
                    pt(-0.38, 0.08),
                    pt(0.42, -0.7),
                    pt(0.66, -0.46),
                    pt(-0.14, 0.24),
                    pt(-0.55, 0.56),
                ],
                s,
            );
        }
        "x" | "close" => {
            p.line_segment([pt(-0.58, -0.58), pt(0.58, 0.58)], s);
            p.line_segment([pt(0.58, -0.58), pt(-0.58, 0.58)], s);
        }
        "download" => {
            p.line_segment([pt(0.0, -0.72), pt(0.0, 0.26)], s);
            line(vec![pt(-0.38, -0.1), pt(0.0, 0.28), pt(0.38, -0.1)], s);
            line(vec![pt(-0.66, 0.38), pt(-0.66, 0.72), pt(0.66, 0.72), pt(0.66, 0.38)], s);
        }
        "trash" => {
            p.line_segment([pt(-0.72, -0.5), pt(0.72, -0.5)], s);
            p.line_segment([pt(-0.24, -0.5), pt(-0.18, -0.78)], s);
            p.line_segment([pt(0.24, -0.5), pt(0.18, -0.78)], s);
            let r = Rect::from_min_max(pt(-0.54, -0.5), pt(0.54, 0.76));
            p.rect_stroke(r, CornerRadius::same(2), s, egui::StrokeKind::Inside);
            p.line_segment([pt(-0.16, -0.18), pt(-0.16, 0.46)], s);
            p.line_segment([pt(0.16, -0.18), pt(0.16, 0.46)], s);
        }
        "wifi" => {
            for r in [0.78, 0.52, 0.26] {
                let a = arc_points(c, h * r, -2.35, -0.79, 14);
                p.add(Shape::line(a, s));
            }
            p.circle_filled(pt(0.0, 0.48), h * 0.1, color);
        }
        "sun" => {
            p.circle_stroke(c, h * 0.34, s);
            for i in 0..8 {
                let a = i as f32 * TAU / 8.0;
                let dir = Vec2::new(a.cos(), a.sin());
                p.line_segment(
                    [c + dir * h * 0.56, c + dir * h * 0.8],
                    s,
                );
            }
        }
        "list" => {
            for y in [-0.5, 0.0, 0.5] {
                p.circle_filled(pt(-0.62, y), h * 0.09, color);
                p.line_segment([pt(-0.34, y), pt(0.72, y)], s);
            }
        }
        "home" => {
            line(vec![pt(-0.76, 0.0), pt(0.0, -0.76), pt(0.76, 0.0)], s);
            line(
                vec![
                    pt(-0.56, -0.1),
                    pt(-0.56, 0.72),
                    pt(0.56, 0.72),
                    pt(0.56, -0.1),
                ],
                s,
            );
        }
        _ => {
            p.circle_filled(c, h * 0.32, color);
        }
    }
}

pub fn nav_item(ui: &mut Ui, label: &str, active: bool) -> Response {
    nav_item_hint(ui, label, active, None)
}

/// Nav row with an optional right-aligned shortcut keycap, matching the
/// webview rail.
pub fn nav_item_hint(ui: &mut Ui, label: &str, active: bool, hint: Option<&str>) -> Response {
    let anim_id = ui.next_auto_id();
    let (rect, response) =
        ui.allocate_exact_size(Vec2::new(ui.available_width(), 42.0), Sense::click());
    let t = anim_to(ui, anim_id.with("a"), if active { 1.0 } else { 0.0 }, 0.2);
    let hov = anim_to(
        ui,
        anim_id.with("h"),
        if response.hovered() { 1.0 } else { 0.0 },
        0.14,
    );
    if response.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if response.clicked() {
        audio::tick(Tick::Tap);
    }
    let painter = ui.painter();
    let rr = CornerRadius::same(11);
    let idle_fill = alpha(Color32::WHITE, (hov * 10.0) as u8);
    let fill = mix(idle_fill, alpha(c_accent(), 22), t);
    painter.rect_filled(rect, rr, fill);
    if t > 0.02 || hov > 0.02 {
        painter.rect_stroke(
            rect,
            rr,
            Stroke::new(
                1.0,
                mix(mix(c_border(), c_border_hi(), hov), alpha(c_accent(), 58), t),
            ),
            egui::StrokeKind::Inside,
        );
    }
    // Left active bar, crisp.
    if t > 0.01 {
        let h = 20.0 * t;
        let bar = Rect::from_center_size(
            Pos2::new(rect.left() + 2.5, rect.center().y),
            Vec2::new(3.0, h),
        );
        painter.rect_filled(bar, CornerRadius::same(2), c_accent());
    }
    let icon_col = mix(mix(c_muted(), c_text(), hov), c_accent(), t);
    paint_nav_icon(painter, label, Pos2::new(rect.left() + 27.0, rect.center().y), icon_col);
    let text_col = mix(mix(c_muted(), c_text(), hov), c_accent(), t);
    painter.text(
        Pos2::new(rect.left() + 45.0, rect.center().y),
        Align2::LEFT_CENTER,
        label,
        font_id(13.5, true),
        text_col,
    );
    if let Some(k) = hint {
        let kr = Rect::from_center_size(
            Pos2::new(rect.right() - 18.0, rect.center().y),
            Vec2::new(20.0, 20.0),
        );
        painter.rect_filled(kr, CornerRadius::same(5), alpha(Color32::WHITE, 6));
        painter.rect_stroke(
            kr,
            CornerRadius::same(5),
            Stroke::new(1.0, mix(c_border(), c_border_hi(), hov)),
            egui::StrokeKind::Inside,
        );
        painter.text(
            kr.center(),
            Align2::CENTER_CENTER,
            k,
            FontId::new(10.0, FontFamily::Monospace),
            mix(c_dim(), mix(c_text(), c_accent(), t), hov.max(0.35)),
        );
    }
    response
}

// ---------------------------------------------------------------------------
// Inputs + headers + stats + misc
// ---------------------------------------------------------------------------

pub fn text_input(ui: &mut Ui, value: &mut String, hint: &str) -> Response {
    let w = ui.available_width();
    text_input_sized(ui, value, hint, w)
}

pub fn text_input_sized(ui: &mut Ui, value: &mut String, hint: &str, width: f32) -> Response {
    let anim_id = ui.next_auto_id();
    let frame = Frame::new()
        .fill(Color32::from_rgb(11, 13, 18))
        .stroke(Stroke::new(1.0, c_border()))
        .corner_radius(CornerRadius::same(11))
        .inner_margin(Margin::symmetric(12, 9));
    let mut prepared = frame.begin(ui);
    prepared.content_ui.set_width((width - 24.0).max(40.0));
    let resp = prepared.content_ui.add(
        TextEdit::singleline(value)
            .hint_text(RichText::new(hint).color(c_dim()))
            .frame(Frame::NONE)
            .desired_width(f32::INFINITY)
            .text_color(c_text()),
    );
    let focused = resp.has_focus();
    let hovered = resp.hovered();
    let focus_t = anim_to(ui, anim_id.with("f"), if focused { 1.0 } else { 0.0 }, 0.16);
    let hov_t = anim_to(
        ui,
        anim_id.with("h"),
        if hovered && !focused { 1.0 } else { 0.0 },
        0.14,
    );
    prepared.frame.fill = mix(
        Color32::from_rgb(11, 13, 18),
        Color32::from_rgb(16, 19, 25),
        hov_t,
    );
    prepared.frame.stroke = Stroke::new(
        1.0 + 0.5 * focus_t,
        mix(mix(c_border(), c_border_hi(), hov_t), c_accent(), focus_t * 0.72),
    );
    prepared.end(ui);
    if focused {
        ui.ctx().set_cursor_icon(egui::CursorIcon::Text);
    }
    resp
}

pub fn page_header(ui: &mut Ui, title: &str, subtitle: &str) {
    page_header_full(ui, None, title, subtitle);
}

/// Phone-style page header: quiet kicker, big bold title, muted lede.
pub fn page_header_full(ui: &mut Ui, eyebrow: Option<&str>, title: &str, subtitle: &str) {
    if let Some(eb) = eyebrow {
        ui.label(kicker(eb));
        ui.add_space(4.0);
    }
    ui.label(strong(title, 34.0, c_text()));
    ui.add_space(4.0);
    ui.label(label(subtitle, 13.5, c_muted()));
    ui.add_space(16.0);
}

pub fn stat_card(ui: &mut Ui, label_text: &str, value: &str, sub: &str, accent: Color32) {
    panel(ui, R_MD, Margin::same(14), c_card(), |ui| {
        ui.set_min_width(128.0);
        ui.horizontal(|ui| {
            let (dot_rect, _) = ui.allocate_exact_size(Vec2::splat(8.0), Sense::hover());
            ui.painter().circle_filled(dot_rect.center(), 3.0, accent);
            ui.label(kicker(label_text));
        });
        ui.add_space(2.0);
        ui.label(strong(value, 25.0, c_text()));
        ui.label(label(sub, 11.5, c_muted()));
    });
}

/// Stat card with a tinted icon tile in the top-right corner.
pub fn stat_card_icon(
    ui: &mut Ui,
    label_text: &str,
    value: &str,
    sub: &str,
    accent: Color32,
    icon_name: &str,
) {
    panel(ui, R_MD, Margin::same(14), c_card(), |ui| {
        ui.set_min_width(128.0);
        ui.horizontal(|ui| {
            ui.label(kicker(label_text));
            right(ui, |ui| {
                tile(ui, icon_name, accent, 26.0);
            });
        });
        ui.add_space(-2.0);
        ui.label(strong(value, 24.0, c_text()));
        ui.label(label(sub, 11.5, c_muted()));
    });
}

/// Rounded tinted tile holding a vector icon.
pub fn tile(ui: &mut Ui, name: &str, accent: Color32, size: f32) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(size), Sense::hover());
    let p = ui.painter();
    let rr = CornerRadius::same((size * 0.28).round() as u8);
    p.rect_filled(rect, rr, alpha(accent, 22));
    p.rect_stroke(
        rect,
        rr,
        Stroke::new(1.0, alpha(accent, 55)),
        egui::StrokeKind::Inside,
    );
    paint_icon(p, name, rect.center(), size * 0.48, accent);
    resp
}

/// Small rounded prefix tile with a single letter (site / app rows).
pub fn letter_mark(ui: &mut Ui, letter: &str, accent: Color32, size: f32) -> Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(size), Sense::hover());
    let p = ui.painter();
    let rr = CornerRadius::same((size * 0.28).round() as u8);
    p.rect_filled(rect, rr, alpha(accent, 22));
    p.rect_stroke(
        rect,
        rr,
        Stroke::new(1.0, alpha(accent, 60)),
        egui::StrokeKind::Inside,
    );
    let ch = letter.chars().next().unwrap_or('?').to_uppercase().to_string();
    p.text(
        rect.center(),
        Align2::CENTER_CENTER,
        ch,
        font_id(size * 0.42, true),
        accent,
    );
    resp
}

/// Compact status badge: uppercase text, tinted fill and hairline border.
pub fn badge(ui: &mut Ui, text: &str, color: Color32) -> Response {
    let galley = ui.painter().layout_no_wrap(
        text.to_uppercase(),
        FontId::new(10.0, bold_family()),
        color,
    );
    let size = Vec2::new(galley.size().x + 14.0, 20.0);
    let (rect, resp) = ui.allocate_exact_size(size, Sense::hover());
    let p = ui.painter();
    p.rect_filled(rect, CornerRadius::same(99), alpha(color, 24));
    p.rect_stroke(
        rect,
        CornerRadius::same(99),
        Stroke::new(1.0, alpha(color, 80)),
        egui::StrokeKind::Inside,
    );
    p.galley(
        Pos2::new(
            rect.center().x - galley.size().x * 0.5,
            rect.center().y - galley.size().y * 0.5,
        ),
        galley,
        color,
    );
    resp
}

/// Segmented control (webview tabs). Returns the clicked index.
pub fn segmented(ui: &mut Ui, options: &[&str], selected: usize, accent: Color32) -> Option<usize> {
    let width = ui.available_width().max(180.0);
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(width, 44.0), Sense::click());
    let p = ui.painter();
    let rr = CornerRadius::same(14);
    p.rect_filled(rect, rr, alpha(Color32::BLACK, 90));
    p.rect_stroke(
        rect,
        rr,
        Stroke::new(1.0, c_border()),
        egui::StrokeKind::Inside,
    );
    let n = options.len().max(1);
    let seg_w = (rect.width() - 6.0) / n as f32;
    let hover_idx = if resp.hovered() {
        ui.ctx().pointer_hover_pos().map(|pos| {
            (((pos.x - rect.left() - 3.0) / seg_w).floor() as isize).clamp(0, n as isize - 1) as usize
        })
    } else {
        None
    };
    for (i, opt) in options.iter().enumerate() {
        let seg = Rect::from_min_size(
            Pos2::new(rect.left() + 3.0 + i as f32 * seg_w, rect.top() + 3.0),
            Vec2::new(seg_w, rect.height() - 6.0),
        );
        let is_sel = i == selected;
        if is_sel {
            p.rect_filled(seg, CornerRadius::same(9), alpha(accent, 24));
            p.rect_stroke(
                seg,
                CornerRadius::same(9),
                Stroke::new(1.0, alpha(accent, 70)),
                egui::StrokeKind::Inside,
            );
        } else if hover_idx == Some(i) {
            p.rect_filled(seg, CornerRadius::same(9), alpha(Color32::WHITE, 8));
        }
        let col = if is_sel {
            accent
        } else if hover_idx == Some(i) {
            c_text()
        } else {
            c_muted()
        };
        p.text(
            seg.center(),
            Align2::CENTER_CENTER,
            *opt,
            font_id(12.5, is_sel),
            col,
        );
    }
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    if resp.clicked() {
        audio::tick(Tick::Tap);
        if let Some(pos) = ui.ctx().pointer_interact_pos() {
            let idx = (((pos.x - rect.left() - 3.0) / seg_w).floor() as isize)
                .clamp(0, n as isize - 1) as usize;
            return Some(idx);
        }
    }
    None
}

/// Small inline keycap matching the rail hints.
pub fn mini_keycap(ui: &mut Ui, text: &str) -> Response {
    let galley = ui
        .painter()
        .layout_no_wrap(text.to_owned(), FontId::new(10.0, FontFamily::Monospace), c_muted());
    let size = Vec2::new((galley.size().x + 10.0).max(20.0), 20.0);
    let (rect, resp) = ui.allocate_exact_size(size, Sense::hover());
    let p = ui.painter();
    p.rect_filled(rect, CornerRadius::same(5), alpha(Color32::WHITE, 6));
    p.rect_stroke(
        rect,
        CornerRadius::same(5),
        Stroke::new(1.0, c_border_hi()),
        egui::StrokeKind::Inside,
    );
    p.galley(
        Pos2::new(
            rect.center().x - galley.size().x * 0.5,
            rect.center().y - galley.size().y * 0.5,
        ),
        galley,
        c_muted(),
    );
    resp
}

pub fn scroll(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    ScrollArea::vertical()
        .auto_shrink([false, false])
        .show(ui, |ui| {
            add(ui);
        });
}

pub fn hline(ui: &mut Ui) {
    ui.add_space(5.0);
    let (rect, _) = ui.allocate_exact_size(Vec2::new(ui.available_width(), 1.0), Sense::hover());
    let shape = hairline_gradient(rect, alpha(c_border_hi(), 200));
    ui.painter().add(shape);
    ui.add_space(5.0);
}

/// Right-align helper.
pub fn right(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    ui.with_layout(Layout::right_to_left(Align::Center), add);
}

/// Keycap label for shortcut hints.
pub fn keycap(ui: &mut Ui, text: &str) -> Response {
    let galley = ui.painter().layout_no_wrap(
        text.to_owned(),
        FontId::new(10.5, FontFamily::Monospace),
        c_text(),
    );
    let size = Vec2::new((galley.size().x + 14.0).max(24.0), 22.0);
    let (rect, resp) = ui.allocate_exact_size(size, Sense::hover());
    let p = ui.painter();
    p.rect_filled(rect, CornerRadius::same(6), alpha(Color32::WHITE, 7));
    p.rect_stroke(
        rect,
        CornerRadius::same(6),
        Stroke::new(1.0, c_border_hi()),
        egui::StrokeKind::Inside,
    );
    p.galley(
        Pos2::new(
            rect.center().x - galley.size().x * 0.5,
            rect.center().y - galley.size().y * 0.5,
        ),
        galley,
        c_text(),
    );
    resp
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn easing_is_bounded_and_monotonic() {
        assert!((ease_out(0.0) - 0.0).abs() < 1e-6);
        assert!((ease_out(1.0) - 1.0).abs() < 1e-6);
        let mut prev = 0.0;
        for i in 0..=20 {
            let v = ease_out(i as f32 / 20.0);
            assert!(v + 1e-6 >= prev);
            prev = v;
        }
        for i in 0..=20 {
            let v = smooth(i as f32 / 20.0);
            assert!((0.0..=1.0).contains(&v));
        }
    }

    #[test]
    fn mix_and_fade_clamp() {
        assert_eq!(mix(Color32::BLACK, Color32::WHITE, 0.0), Color32::BLACK);
        assert_eq!(mix(Color32::BLACK, Color32::WHITE, 1.0), Color32::WHITE);
        assert_eq!(mix(Color32::BLACK, Color32::WHITE, 2.0), Color32::WHITE);
        assert_eq!(fade(alpha(c_accent(), 200), 0.5).a(), 100);
    }
}

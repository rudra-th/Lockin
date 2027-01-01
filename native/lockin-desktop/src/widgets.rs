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
    let shadow = blurred_rect(
        rect.translate(Vec2::new(0.0, 10.0)),
        radius,
        Color32::from_black_alpha(80),
        30.0,
    );
    let body = Shape::Rect(egui::epaint::RectShape::filled(rect, rr, fill));
    let border = Shape::Rect(egui::epaint::RectShape::stroke(
        rect,
        rr,
        Stroke::new(1.0, if glow_strength > 0.07 { mix(BORDER, accent, 0.35) } else { BORDER }),
        egui::StrokeKind::Inside,
    ));
    let inset = radius as f32 + 4.0;
    let mut shape = vec![shadow, body, border];
    if rect.width() > inset * 2.0 {
        let hi = Rect::from_min_max(
            Pos2::new(rect.left() + inset, rect.top() + 1.0),
            Pos2::new(rect.right() - inset, rect.top() + 2.2),
        );
        shape.push(hairline_gradient(hi, Color32::from_white_alpha(26)));
    }
    // A whisper of accent in the top-left corner, like the mobile aurora.
    if glow_strength > 0.001 {
        shape.push(radial_shape(
            Pos2::new(rect.left() + 40.0, rect.top()),
            220.0,
            120.0,
            accent,
            glow_strength,
        ));
    }
    if glow_strength > 0.065 {
        // A faint accent seam along the top edge for live/active cards.
        let seam = Rect::from_min_max(
            Pos2::new(rect.left() + inset + 8.0, rect.top() + 1.0),
            Pos2::new(rect.right() - inset - 8.0, rect.top() + 2.0),
        );
        shape.push(hairline_gradient(seam, alpha(accent, ((glow_strength - 0.045) * 2200.0).min(90.0) as u8)));
    }
    Shape::Vec(shape)
}

/// A rounded panel with shadow, border, top glass highlight and corner glow.
pub fn panel<R>(
    ui: &mut Ui,
    radius: u8,
    margin: Margin,
    fill: Color32,
    add: impl FnOnce(&mut Ui) -> R,
) -> (Response, R) {
    panel_accent(ui, radius, margin, fill, LIME, 0.045, add)
}

/// A panel whose corner glow and top seam carry `accent` at `strength`.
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

/// A card that lights up in `accent` while `intensity` is above zero.
pub fn glow_card(ui: &mut Ui, accent: Color32, intensity: f32, add: impl FnOnce(&mut Ui)) {
    let glow_strength = 0.05 + 0.085 * intensity.clamp(0.0, 1.0);
    panel_accent(ui, R_LG, Margin::same(18), CARD, accent, glow_strength, add);
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

pub fn card(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    panel(ui, R_LG, Margin::same(18), CARD, add);
}

pub fn card_frame() -> Frame {
    Frame::new()
        .fill(CARD)
        .stroke(Stroke::new(1.0, BORDER))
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

fn draw_button(ui: &mut Ui, text: &str, enabled: bool, look: BtnLook) -> Response {
    let galley = ui
        .painter()
        .layout_no_wrap(text.to_owned(), font_id(look.size, look.bold), look.fg);
    let natural = Vec2::new(galley.size().x + look.pad * 2.0, look.height);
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

    // Hover halo: a soft blurred bloom under the button.
    let halo_a = look.glow.a() as f32 / 255.0 * look.glow_alpha * hov;
    if halo_a > 0.005 {
        let bloom = blurred_rect(
            r.translate(Vec2::new(0.0, 3.0)).expand(1.0),
            look.radius,
            alpha(look.glow, (halo_a * 255.0) as u8),
            18.0,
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

pub fn primary(ui: &mut Ui, text: &str, enabled: bool) -> Response {
    let look = if enabled {
        BtnLook {
            fg: INK,
            fill: LIME,
            fill_hover: LIME2,
            stroke: alpha(Color32::WHITE, 40),
            stroke_hover: alpha(Color32::WHITE, 90),
            glow: LIME,
            glow_alpha: 0.55,
            pad: 18.0,
            height: 38.0,
            size: 13.0,
            bold: true,
            radius: 12,
        }
    } else {
        BtnLook {
            fg: alpha(TEXT, 110),
            fill: mix(CARD_HI, LIME, 0.14),
            fill_hover: mix(CARD_HI, LIME, 0.14),
            stroke: alpha(LIME, 34),
            stroke_hover: alpha(LIME, 34),
            glow: Color32::TRANSPARENT,
            glow_alpha: 0.0,
            pad: 18.0,
            height: 38.0,
            size: 13.0,
            bold: true,
            radius: 12,
        }
    };
    draw_button(ui, text, enabled, look)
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
    p.rect_filled(r, CornerRadius::same(8), mix(CARD_HI, Color32::from_rgb(32, 38, 50), hov));
    p.rect_stroke(
        r,
        CornerRadius::same(8),
        Stroke::new(1.0, mix(BORDER, mix(BORDER_HI, LIME, 0.35), hov)),
        egui::StrokeKind::Inside,
    );
    let col = if !enabled {
        alpha(MUTED, 110)
    } else {
        mix(TEXT, LIME, hov * 0.4)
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
        p.add(blurred_rect(r, 8, alpha(RED, (60.0 * hov) as u8), 10.0));
        p.rect_filled(r, CornerRadius::same(8), alpha(RED, (30.0 * hov) as u8));
    }
    p.text(
        r.center(),
        Align2::CENTER_CENTER,
        glyph,
        font_id(15.0, true),
        mix(DIM, RED, hov),
    );
    resp
}

pub fn ghost(ui: &mut Ui, text: &str) -> Response {
    ghost_enabled(ui, text, true)
}

pub fn ghost_enabled(ui: &mut Ui, text: &str, enabled: bool) -> Response {
    let look = if enabled {
        BtnLook {
            fg: TEXT,
            fill: CARD_HI,
            fill_hover: Color32::from_rgb(31, 36, 46),
            stroke: BORDER,
            stroke_hover: mix(BORDER_HI, LIME, 0.35),
            glow: LIME,
            glow_alpha: 0.16,
            pad: 15.0,
            height: 38.0,
            size: 13.0,
            bold: false,
            radius: 12,
        }
    } else {
        BtnLook {
            fg: alpha(MUTED, 150),
            fill: CARD_HI,
            fill_hover: CARD_HI,
            stroke: BORDER,
            stroke_hover: BORDER,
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
            glow_alpha: 0.3,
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
            alpha(accent, 34),
            alpha(accent, 52),
            alpha(accent, 170),
            accent,
            accent,
            0.22,
        )
    } else {
        (
            MUTED,
            CARD_HI,
            Color32::from_rgb(29, 34, 44),
            BORDER,
            BORDER_HI,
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
            LIME,
            alpha(LIME, 30),
            alpha(LIME, 46),
            alpha(LIME, 170),
            LIME,
            LIME,
            0.2,
        )
    } else {
        (
            MUTED,
            CARD_HI,
            Color32::from_rgb(29, 34, 44),
            BORDER,
            BORDER_HI,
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
            INK,
            accent,
            mix(accent, Color32::WHITE, 0.14),
            accent,
            mix(accent, Color32::WHITE, 0.3),
            accent,
            0.4,
        )
    } else {
        (
            MUTED,
            CARD_HI,
            Color32::from_rgb(29, 34, 44),
            BORDER,
            BORDER_HI,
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
    let track = Rect::from_center_size(rect.center(), Vec2::new(40.0, 22.0));
    if t > 0.02 {
        p.add(blurred_rect(
            track.expand(1.0),
            11,
            alpha(accent, (0.35 * t * 255.0) as u8),
            14.0,
        ));
    }
    let track_fill = mix(
        mix(Color32::from_rgb(28, 32, 41), Color32::from_rgb(38, 43, 55), hov),
        accent,
        t,
    );
    p.rect_filled(track, CornerRadius::same(11), track_fill);
    p.rect_stroke(
        track,
        CornerRadius::same(11),
        Stroke::new(
            1.0,
            mix(
                mix(BORDER_HI, accent, t * 0.6),
                Color32::WHITE,
                hov * 0.15,
            ),
        ),
        egui::StrokeKind::Inside,
    );
    let x = track.left() + 11.0 + (track.width() - 22.0) * t;
    let thumb_c = Pos2::new(x, track.center().y);
    let thumb = mix(Color32::from_rgb(190, 198, 208), INK, t);
    p.circle_filled(thumb_c, 8.0, thumb);
    // tiny top shine on the thumb
    p.circle_filled(
        Pos2::new(thumb_c.x - 2.0, thumb_c.y - 2.5),
        2.2,
        Color32::from_white_alpha((30.0 + 30.0 * (1.0 - t)) as u8),
    );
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
    if t > 0.02 {
        p.add(blurred_rect(
            Rect::from_center_size(c, Vec2::splat(17.0)),
            9,
            alpha(LIME, (0.4 * t * 255.0) as u8),
            10.0,
        ));
    }
    let fill = mix(Color32::TRANSPARENT, LIME, t);
    let stroke_col = mix(mix(BORDER_HI, LIME, hov * 0.5), LIME2, t);
    p.circle(c, 9.0, fill, Stroke::new(1.5, stroke_col));
    if hov > 0.01 && t < 0.5 {
        p.circle_filled(c, 3.0 + hov * 2.0, alpha(LIME, (hov * 70.0) as u8));
    }
    if t > 0.25 {
        // Tick draws on as the circle fills.
        let a = Pos2::new(c.x - 3.6, c.y + 0.2);
        let b = Pos2::new(c.x - 1.0, c.y + 2.8);
        let d = Pos2::new(c.x + 4.0, c.y - 2.8);
        let stroke = Stroke::new(1.9, alpha(INK, ((t - 0.25) / 0.75 * 255.0) as u8));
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
        let halo = pulse(ui, 1.0 / 1.8 + 0.2);
        radial_glow(p, c, 10.0, 10.0, color, 0.28 + 0.2 * wave);
        let ring_r = 4.0 + 3.2 * (1.0 - wave);
        p.circle_stroke(c, ring_r, Stroke::new(1.2, alpha(color, ((wave) * 130.0) as u8)));
        p.circle_filled(c, 3.6, alpha(color, (150.0 + 105.0 * halo) as u8));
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
    if halo > 0.005 {
        radial_glow(
            painter,
            center,
            radius + thickness * 1.6,
            radius + thickness * 1.6,
            color,
            0.16 * halo,
        );
    }
    let segments = ((frac * 160.0).ceil() as usize).max(2);
    let mut pts: Vec<Pos2> = Vec::with_capacity(segments + 1);
    for i in 0..=segments {
        let t = i as f32 / segments as f32;
        let angle = -std::f32::consts::FRAC_PI_2 + t * frac * TAU;
        pts.push(Pos2::new(
            center.x + angle.cos() * radius,
            center.y + angle.sin() * radius,
        ));
    }
    // Halo pass: wider translucent strokes under the crisp arc.
    if halo > 0.005 {
        let halo_stroke = Stroke::new(
            thickness + 6.0,
            alpha(color, (0.16 * halo * 255.0) as u8),
        );
        for w in pts.windows(2) {
            painter.line_segment([w[0], w[1]], halo_stroke);
        }
    }
    // Main arc: slightly thicker in the middle for an organic taper.
    for w in pts.windows(2) {
        painter.line_segment([w[0], w[1]], Stroke::new(thickness, color));
    }
    // Soft bright tip.
    if let Some(last) = pts.last() {
        painter.circle_filled(*last, thickness * 0.5, mix(color, Color32::WHITE, 0.25));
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
    p.rect_filled(track, CornerRadius::same(3), Color32::from_rgb(24, 28, 37));
    if anim > 0.005 {
        let fill = Rect::from_min_max(
            track.min,
            Pos2::new(track.left() + track.width() * anim, track.bottom()),
        );
        p.add(blurred_rect(fill, 3, alpha(LIME, 90), 7.0));
        p.rect_filled(fill, CornerRadius::same(3), LIME);
    }
    let thumb_c = Pos2::new(track.left() + track.width() * anim, rect.center().y);
    radial_glow(p, thumb_c, 15.0 + 4.0 * hov, 15.0 + 4.0 * hov, LIME, 0.2 + 0.2 * hov);
    let r = 7.5 + hov;
    p.circle_filled(thumb_c, r, mix(LIME, Color32::WHITE, 0.12 + 0.1 * hov));
    p.circle_filled(thumb_c, 2.8, INK);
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
    p.rect_filled(rect, CornerRadius::same(radius), Color32::from_rgb(24, 28, 37));
    if f > 0.0 {
        let w = (rect.width() * f).max(height);
        let fill = Rect::from_min_size(rect.min, Vec2::new(w.min(rect.width()), rect.height()));
        let fr = CornerRadius::same(radius);
        p.add(blurred_rect(
            fill,
            radius,
            alpha(accent, 110),
            (height * 0.9).max(6.0),
        ));
        p.rect_filled(fill, fr, accent);
        // Bright tip glow.
        let tip = Pos2::new(fill.right() - height * 0.5, fill.center().y);
        radial_glow(p, tip, height * 1.4, height * 1.4, mix(accent, Color32::WHITE, 0.4), 0.5);
    }
    resp
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

fn paint_nav_icon(p: &Painter, name: &str, c: Pos2, color: Color32) {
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

pub fn nav_item(ui: &mut Ui, label: &str, active: bool) -> Response {
    let anim_id = ui.next_auto_id();
    let (rect, response) =
        ui.allocate_exact_size(Vec2::new(ui.available_width(), 44.0), Sense::click());
    let t = anim_to(ui, anim_id.with("a"), if active { 1.0 } else { 0.0 }, 0.24);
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
    let rr = CornerRadius::same(12);
    let idle_fill = mix(Color32::TRANSPARENT, CARD_HI, hov);
    let fill = mix(idle_fill, alpha(LIME, 30), t);
    if t > 0.03 {
        painter.add(blurred_rect(
            rect.expand(1.0),
            12,
            alpha(LIME, (0.10 * t * 255.0) as u8),
            16.0,
        ));
        painter.add(radial_shape(
            Pos2::new(rect.left() + 36.0, rect.center().y),
            120.0,
            40.0,
            LIME,
            0.10 * t,
        ));
    }
    painter.rect_filled(rect, rr, fill);
    if t > 0.02 || hov > 0.02 {
        painter.rect_stroke(
            rect,
            rr,
            Stroke::new(
                1.0,
                mix(mix(BORDER, BORDER_HI, hov), alpha(LIME, 70), t),
            ),
            egui::StrokeKind::Inside,
        );
    }
    // Left active bar with glow, growing in height as the item activates.
    if t > 0.01 {
        let h = 22.0 * t;
        let bar = Rect::from_center_size(
            Pos2::new(rect.left() + 2.5, rect.center().y),
            Vec2::new(3.0, h),
        );
        painter.add(blurred_rect(bar, 2, alpha(LIME, 130), 8.0));
        painter.rect_filled(bar, CornerRadius::same(2), LIME);
    }
    let icon_col = mix(mix(MUTED, TEXT, hov), LIME, t);
    paint_nav_icon(painter, label, Pos2::new(rect.left() + 28.0, rect.center().y), icon_col);
    let text_col = mix(mix(MUTED, TEXT, hov), LIME, t);
    painter.text(
        Pos2::new(rect.left() + 46.0, rect.center().y),
        Align2::LEFT_CENTER,
        label,
        font_id(14.0, true),
        text_col,
    );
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
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(CornerRadius::same(11))
        .inner_margin(Margin::symmetric(12, 9));
    let mut prepared = frame.begin(ui);
    prepared.content_ui.set_width((width - 24.0).max(40.0));
    let resp = prepared.content_ui.add(
        TextEdit::singleline(value)
            .hint_text(RichText::new(hint).color(DIM))
            .frame(Frame::NONE)
            .desired_width(f32::INFINITY)
            .text_color(TEXT),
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
        mix(mix(BORDER, BORDER_HI, hov_t), LIME, focus_t * 0.72),
    );
    prepared.end(ui);
    if focused {
        ui.ctx().set_cursor_icon(egui::CursorIcon::Text);
    }
    resp
}

pub fn page_header(ui: &mut Ui, title: &str, subtitle: &str) {
    let anim_id = ui.next_auto_id();
    let t = anim_to(ui, anim_id, 1.0, 0.32);
    let (rect, _) = ui.allocate_exact_size(Vec2::new(30.0, 3.0), Sense::hover());
    let w = rect.width() * ease_out(t).max(0.05);
    let bar = Rect::from_min_size(rect.min, Vec2::new(w, rect.height()));
    let p = ui.painter();
    p.add(blurred_rect(bar, 2, alpha(LIME, 130), 8.0));
    p.rect_filled(bar, CornerRadius::same(2), LIME);
    ui.add_space(9.0);
    ui.label(strong(title, 30.0, TEXT));
    ui.add_space(-3.0);
    ui.label(label(subtitle, 13.0, MUTED));
    ui.add_space(12.0);
}

pub fn stat_card(ui: &mut Ui, label_text: &str, value: &str, sub: &str, accent: Color32) {
    panel(ui, R_MD, Margin::same(14), CARD, |ui| {
        ui.set_min_width(128.0);
        ui.horizontal(|ui| {
            let (dot_rect, _) = ui.allocate_exact_size(Vec2::splat(8.0), Sense::hover());
            ui.painter().add(blurred_rect(
                dot_rect.expand(1.0),
                4,
                alpha(accent, 150),
                6.0,
            ));
            ui.painter()
                .circle_filled(dot_rect.center(), 3.0, accent);
            ui.label(kicker(label_text));
        });
        ui.add_space(2.0);
        ui.label(strong(value, 25.0, accent));
        ui.label(label(sub, 11.5, MUTED));
    });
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
    let shape = hairline_gradient(rect, alpha(BORDER_HI, 200));
    ui.painter().add(shape);
    ui.add_space(5.0);
}

/// Right-align helper.
pub fn right(ui: &mut Ui, add: impl FnOnce(&mut Ui)) {
    ui.with_layout(Layout::right_to_left(Align::Center), add);
}

/// Small keycap label for shortcut hints.
pub fn keycap(ui: &mut Ui, text: &str) -> Response {
    let galley = ui
        .painter()
        .layout_no_wrap(text.to_owned(), font_id(11.5, true), TEXT);
    let size = Vec2::new(galley.size().x + 16.0, 24.0);
    let (rect, resp) = ui.allocate_exact_size(size, Sense::hover());
    let p = ui.painter();
    p.rect_filled(rect, CornerRadius::same(6), CARD_HI);
    p.rect_stroke(
        rect,
        CornerRadius::same(6),
        Stroke::new(1.0, BORDER_HI),
        egui::StrokeKind::Inside,
    );
    p.line_segment(
        [
            Pos2::new(rect.left() + 5.0, rect.bottom() - 1.5),
            Pos2::new(rect.right() - 5.0, rect.bottom() - 1.5),
        ],
        Stroke::new(1.5, Color32::from_black_alpha(120)),
    );
    p.galley(
        Pos2::new(
            rect.center().x - galley.size().x * 0.5,
            rect.center().y - galley.size().y * 0.5 - 1.0,
        ),
        galley,
        TEXT,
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
        assert_eq!(fade(alpha(LIME, 200), 0.5).a(), 100);
    }
}

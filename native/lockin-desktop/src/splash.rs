//! Launch splash — the native rendering of `desktop/ui/splash.html`.
//!
//! The window opens at 520x320, frameless and always on top, for roughly a
//! second while state loads, then hands the viewport over to the main shell.
//! `LOCKIN_SPLASH` forces it (for captures), `LOCKIN_NO_SPLASH` skips it.

use eframe::egui::epaint::text::{FontInsert, FontPriority, InsertFontFamily};
use eframe::egui::{
    self, Color32, FontData, FontFamily, FontId, Mesh, Painter, Pos2, Rect, Shape, Stroke,
    TextureId, Ui, Vec2,
};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use crate::theme::{self, *};

pub const WINDOW_W: f32 = 520.0;
pub const WINDOW_H: f32 = 320.0;
const MIN_SHOW: Duration = Duration::from_millis(180);
const AUTO_FINISH: Duration = Duration::from_millis(1250);

const BG_TOP: Color32 = Color32::from_rgb(13, 16, 22); // #0d1016
const WORD: Color32 = Color32::from_rgb(246, 248, 250); // #f6f8fa
const VERSION: Color32 = Color32::from_rgb(77, 85, 96); // #4d5560

const FAM_SANS: &str = "lockin-splash-sans";
const FAM_BOLD: &str = "lockin-splash-bold";
const FAM_MONO: &str = "lockin-splash-mono";

/// Installed splash font families, falling back to egui's defaults when the
/// Windows font files are unavailable.
pub(crate) struct Fonts {
    ui: FontFamily,
    bold: FontFamily,
    mono: FontFamily,
}

pub struct Splash {
    started: Instant,
    fonts: Fonts,
}

impl Splash {
    /// Call once at startup, before the first frame.
    pub fn new(ctx: &egui::Context) -> Self {
        let fonts = Fonts {
            ui: install_font(ctx, FAM_SANS, "segoeui.ttf", FontFamily::Proportional),
            bold: install_font(ctx, FAM_BOLD, "segoeuib.ttf", FontFamily::Proportional),
            mono: install_font(ctx, FAM_MONO, "consola.ttf", FontFamily::Monospace),
        };
        Self {
            started: Instant::now(),
            fonts,
        }
    }

    /// Draw the splash. Returns `true` once it should close. Any key or click
    /// closes it after `MIN_SHOW`; otherwise it runs for `AUTO_FINISH`.
    pub fn show(&mut self, ui: &mut Ui) -> bool {
        let elapsed = self.started.elapsed();
        let pressed = ui.input(|i| {
            i.events.iter().any(|e| {
                matches!(
                    e,
                    egui::Event::Key { pressed: true, .. }
                        | egui::Event::PointerButton { pressed: true, .. }
                )
            })
        });
        if elapsed >= AUTO_FINISH || (pressed && elapsed >= MIN_SHOW) {
            return true;
        }

        let reduced = reduced_motion();
        let fade = if reduced {
            1.0
        } else {
            let t = (elapsed.as_secs_f32() / 0.24).clamp(0.0, 1.0);
            cubic_bezier(0.0, 0.0, 0.58, 1.0, t)
        };
        let bar_t = ((elapsed.as_secs_f32() - 0.06) / 1.12).clamp(0.0, 1.0);
        let bar = if reduced {
            1.0
        } else {
            cubic_bezier(0.3, 0.1, 0.2, 1.0, bar_t)
        };

        let ctx = ui.ctx().clone();
        egui::CentralPanel::default()
            .frame(egui::Frame::new().fill(theme::c_bg()))
            .show(ui, |ui| {
                self.paint(ui, fade, bar);
            });
        ctx.request_repaint_after(Duration::from_millis(16));
        false
    }

    fn paint(&self, ui: &mut Ui, fade: f32, bar: f32) {
        let rect = ui.max_rect();
        let painter = ui.painter().with_clip_rect(rect);

        // linear-gradient(180deg, #0d1016 0%, #07080a 72%)
        let split = rect.top() + rect.height() * 0.72;
        let mut mesh = Mesh::default();
        let base = mesh.vertices.len() as u32;
        mesh.colored_vertex(rect.left_top(), faded(BG_TOP, fade));
        mesh.colored_vertex(rect.right_top(), faded(BG_TOP, fade));
        mesh.colored_vertex(egui::pos2(rect.right(), split), faded(theme::c_bg(), fade));
        mesh.colored_vertex(egui::pos2(rect.left(), split), faded(theme::c_bg(), fade));
        mesh.add_triangle(base, base + 1, base + 2);
        mesh.add_triangle(base, base + 2, base + 3);
        painter.add(Shape::mesh(mesh));

        // radial-gradient(440px 240px at 50% -12%, rgba(198,242,78,.13), transparent 68%)
        paint_glow(&painter, rect, fade);

        let center = rect.center();
        let mark = pos2(center.x, center.y - 43.0);
        paint_mark(&painter, mark, fade);

        // Wordmark: 42px bold, 0.15em tracking, line-height 1.
        let word_font = FontId::new(42.0, self.fonts.bold.clone());
        let mut word_job = egui::text::LayoutJob::default();
        word_job.wrap.max_width = f32::INFINITY;
        word_job.append(
            "LOCKIN",
            0.0,
            egui::TextFormat {
                font_id: word_font,
                color: faded(WORD, fade),
                extra_letter_spacing: 42.0 * 0.15,
                line_height: Some(42.0),
                ..Default::default()
            },
        );
        let word = painter.layout_job(word_job);
        let word_top = mark.y + 42.0 + 16.0;
        let visible_w = word.size().x - 42.0 * 0.15;
        painter.galley(
            pos2(center.x - visible_w * 0.5, word_top),
            word,
            faded(WORD, fade),
        );

        // Tagline: "Hold the ring." muted + "Keep the minutes." lime bold.
        let tag_font = FontId::new(13.5, self.fonts.ui.clone());
        let tag_bold = FontId::new(13.5, self.fonts.bold.clone());
        let mut tag_job = egui::text::LayoutJob::default();
        tag_job.wrap.max_width = f32::INFINITY;
        tag_job.append(
            "Hold the ring. ",
            0.0,
            egui::TextFormat {
                font_id: tag_font,
                color: faded(theme::c_muted(), fade),
                extra_letter_spacing: 13.5 * 0.02,
                line_height: Some(17.0),
                ..Default::default()
            },
        );
        tag_job.append(
            "Keep the minutes.",
            0.0,
            egui::TextFormat {
                font_id: tag_bold,
                color: faded(theme::c_accent(), fade),
                extra_letter_spacing: 13.5 * 0.02,
                line_height: Some(17.0),
                ..Default::default()
            },
        );
        let tag = painter.layout_job(tag_job);
        painter.galley(
            pos2(center.x - tag.size().x * 0.5, word_top + 42.0 + 12.0),
            tag,
            faded(theme::c_muted(), fade),
        );

        // Loading bar: 148x3, bottom 26, centered.
        let bar_bg = Rect::from_center_size(
            pos2(center.x, rect.bottom() - 26.0 - 1.5),
            Vec2::new(148.0, 3.0),
        );
        painter.rect_filled(
            bar_bg,
            egui::CornerRadius::same(2),
            Color32::from_rgba_unmultiplied(255, 255, 255, (0.08 * 255.0 * fade) as u8),
        );
        let fill_w = 148.0 * bar.clamp(0.0, 1.0);
        if fill_w > 0.5 {
            let fill = Rect::from_min_size(bar_bg.min, Vec2::new(fill_w, 3.0));
            let mut bar_mesh = Mesh::default();
            let b = bar_mesh.vertices.len() as u32;
            let left = faded(theme::VIOLET, fade);
            let right = faded(c_accent2(), fade);
            bar_mesh.colored_vertex(fill.left_top(), left);
            bar_mesh.colored_vertex(fill.right_top(), right);
            bar_mesh.colored_vertex(fill.right_bottom(), right);
            bar_mesh.colored_vertex(fill.left_bottom(), left);
            bar_mesh.add_triangle(b, b + 1, b + 2);
            bar_mesh.add_triangle(b, b + 2, b + 3);
            painter.add(Shape::mesh(bar_mesh));
        }

        // Version: bottom right, mono 10px, 0.14em tracking, uppercase.
        let ver_text = format!("v{} \u{00b7} windows", env!("CARGO_PKG_VERSION")).to_uppercase();
        let ver_font = FontId::new(10.0, self.fonts.mono.clone());
        let mut ver_job = egui::text::LayoutJob::default();
        ver_job.wrap.max_width = f32::INFINITY;
        ver_job.append(
            &ver_text,
            0.0,
            egui::TextFormat {
                font_id: ver_font,
                color: faded(VERSION, fade),
                extra_letter_spacing: 10.0 * 0.14,
                ..Default::default()
            },
        );
        let ver = painter.layout_job(ver_job);
        let ver_pos = pos2(
            rect.right() - 18.0 - ver.size().x,
            rect.bottom() - 16.0 - ver.size().y,
        );
        painter.galley(ver_pos, ver, faded(VERSION, fade));
    }
}

fn pos2(x: f32, y: f32) -> Pos2 {
    Pos2::new(x, y)
}

fn faded(c: Color32, fade: f32) -> Color32 {
    Color32::from_rgba_unmultiplied(c.r(), c.g(), c.b(), (fade.clamp(0.0, 1.0) * 255.0) as u8)
}

/// Horizontal linear blend between two opaque colors.
fn mix(a: Color32, b: Color32, t: f32) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    let lerp = |x: u8, y: u8| (x as f32 + (y as f32 - x as f32) * t).round() as u8;
    Color32::from_rgb(lerp(a.r(), b.r()), lerp(a.g(), b.g()), lerp(a.b(), b.b()))
}

fn paint_glow(painter: &Painter, rect: Rect, fade: f32) {
    let center = pos2(rect.center().x, rect.top() - 0.12 * rect.height());
    let rx = 220.0;
    let ry = 120.0;
    let edge = 0.68;
    let core = Color32::from_rgba_unmultiplied(198, 242, 78, (0.13 * 255.0 * fade) as u8);
    let clear = Color32::from_rgba_unmultiplied(198, 242, 78, 0);
    let mut mesh = Mesh::default();
    mesh.texture_id = TextureId::default();
    let c = mesh.vertices.len() as u32;
    mesh.colored_vertex(center, core);
    let n = 48u32;
    for i in 0..=n {
        let a = i as f32 / n as f32 * std::f32::consts::TAU;
        let p = pos2(
            center.x + a.cos() * rx * edge,
            center.y + a.sin() * ry * edge,
        );
        mesh.colored_vertex(p, clear);
    }
    for i in 0..n {
        mesh.add_triangle(c, c + 1 + i, c + 2 + i);
    }
    painter.add(Shape::mesh(mesh));
}

fn paint_mark(painter: &Painter, center: Pos2, fade: f32) {
    let s = 84.0 / 120.0;
    let r = 46.0 * s;
    let half = 9.0 * s * 0.5;

    painter.circle_stroke(
        center,
        r,
        Stroke::new(
            9.0 * s,
            Color32::from_rgba_unmultiplied(255, 255, 255, (0.09 * 255.0 * fade) as u8),
        ),
    );

    // 80% arc from 12 o'clock, clockwise. The SVG gradient runs across the
    // mark's bounding box (#d9ff6e -> #c6f24e at 65% -> #8b7cff), so the
    // colour at a point follows 0.5 + (x + y) / 4 in unit-circle space.
    let start = -std::f32::consts::FRAC_PI_2;
    let sweep = 0.80 * std::f32::consts::TAU;
    let arc_color = |dir: Vec2| -> Color32 {
        let t = (0.5 + (dir.x + dir.y) * 0.25).clamp(0.0, 1.0);
        let c = if t < 0.65 {
            mix(c_accent2(), theme::c_accent(), t / 0.65)
        } else {
            mix(theme::c_accent(), theme::VIOLET, (t - 0.65) / 0.35)
        };
        faded(c, fade)
    };
    let n = 64u32;
    let mut mesh = Mesh::default();
    for i in 0..=n {
        let t = i as f32 / n as f32;
        let a = start + sweep * t;
        let dir = Vec2::new(a.cos(), a.sin());
        let col = arc_color(dir);
        mesh.colored_vertex(center + dir * (r - half), col);
        mesh.colored_vertex(center + dir * (r + half), col);
        if i > 0 {
            let prev = (i - 1) * 2;
            let cur = i * 2;
            mesh.add_triangle(prev, prev + 1, cur + 1);
            mesh.add_triangle(prev, cur + 1, cur);
        }
    }
    painter.add(Shape::mesh(mesh));
    // Round caps.
    for angle in [start, start + sweep] {
        let dir = Vec2::new(angle.cos(), angle.sin());
        painter.circle_filled(center + dir * r, half, arc_color(dir));
    }

    // Center dot with its ink hole, then the bead at 12 o'clock.
    painter.circle_filled(center, 10.5 * s, faded(theme::c_accent(), fade));
    painter.circle_filled(center, 4.0 * s, faded(theme::c_bg(), fade));
    painter.circle_filled(
        pos2(center.x, center.y - 46.0 * s),
        5.5 * s,
        faded(c_accent2(), fade),
    );
}

/// CSS cubic-bezier(x1, y1, x2, y2) evaluated at time fraction `t`.
pub(crate) fn cubic_bezier(x1: f32, y1: f32, x2: f32, y2: f32, t: f32) -> f32 {
    let t = t.clamp(0.0, 1.0);
    if t <= 0.0 {
        return 0.0;
    }
    if t >= 1.0 {
        return 1.0;
    }
    let sample = |c1: f32, c2: f32, u: f32| {
        let v = 1.0 - u;
        3.0 * v * v * u * c1 + 3.0 * v * u * u * c2 + u * u * u
    };
    let (mut lo, mut hi) = (0.0f32, 1.0f32);
    for _ in 0..20 {
        let mid = (lo + hi) * 0.5;
        if sample(x1, x2, mid) < t {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    sample(y1, y2, (lo + hi) * 0.5)
}

fn reduced_motion() -> bool {
    // Windows exposes the animation preference; egui does not surface it, so
    // check the setting only when the environment asks us to (cheap default).
    std::env::var("LOCKIN_REDUCED_MOTION")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

fn font_dir() -> PathBuf {
    match std::env::var_os("WINDIR") {
        Some(dir) if !dir.is_empty() => Path::new(&dir).join("Fonts"),
        _ => PathBuf::from(r"C:\Windows\Fonts"),
    }
}

fn install_font(ctx: &egui::Context, name: &str, file: &str, fallback: FontFamily) -> FontFamily {
    let path = font_dir().join(file);
    let Ok(bytes) = std::fs::read(&path) else {
        return fallback;
    };
    let family = FontFamily::Name(name.into());
    ctx.add_font(FontInsert::new(
        name,
        FontData::from_owned(bytes),
        vec![InsertFontFamily {
            family: family.clone(),
            priority: FontPriority::Highest,
        }],
    ));
    family
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bezier_hits_endpoints_and_stays_monotonic() {
        let ease = |t| cubic_bezier(0.3, 0.1, 0.2, 1.0, t);
        assert!((ease(0.0) - 0.0).abs() < 1e-4);
        assert!((ease(1.0) - 1.0).abs() < 1e-4);
        let mut prev = 0.0;
        for i in 1..=20 {
            let v = ease(i as f32 / 20.0);
            assert!(v >= prev - 1e-4, "not monotonic at {i}: {prev} -> {v}");
            assert!((0.0..=1.0).contains(&v));
            prev = v;
        }
        assert!((ease(0.5) - 0.83).abs() < 0.08, "midpoint {}", ease(0.5));
    }
}

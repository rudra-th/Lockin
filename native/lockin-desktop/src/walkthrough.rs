//! First-run walkthrough: a four-scene film in the same ink-and-lime language
//! as the mobile app. Each scene rises in, breathes with soft glow, and writes
//! into the same core state as the Settings page.

use std::f32::consts::TAU;
use std::time::{Duration, Instant};

use chrono::{Local, NaiveDate};
use eframe::egui::{
    self, Align, Align2, Color32, CornerRadius, FontId, Key, Layout, Margin, Pos2, Rect, Sense,
    Stroke, Ui, UiBuilder, Vec2,
};
use lockin_core::State;

use crate::audio::{self, Chime};
use crate::theme::*;
use crate::widgets;

const SCENES: usize = 4;
const WIDTH: f32 = 660.0;

pub struct Walkthrough {
    pub step: usize,
    dir: i8,
    entered: Instant,
}

impl Walkthrough {
    pub fn new(step: usize) -> Self {
        Self {
            step: step.min(SCENES - 1),
            dir: 1,
            entered: Instant::now(),
        }
    }

    pub fn reset(&mut self, step: usize) {
        self.step = step.min(SCENES - 1);
        self.dir = 1;
        self.entered = Instant::now();
    }

    fn go(&mut self, to: usize) {
        let to = to.min(SCENES - 1);
        if to != self.step {
            self.dir = if to > self.step { 1 } else { -1 };
            self.step = to;
            self.entered = Instant::now();
            audio::chime(Chime::Soft, 0.4);
        }
    }
}

/// Render the full-window walkthrough. Returns `Some(skip)` when the user
/// finishes (`skip == false`) or skips.
pub fn show(
    ctx: &egui::Context,
    walk: &mut Walkthrough,
    st: &mut State,
    error: &mut String,
) -> Option<bool> {
    let screen = ctx.content_rect();
    let time = ctx.input(|i| i.time) as f32;
    let reduced = reduced_motion();
    let step = walk.step;
    let t_in = if reduced {
        1.0
    } else {
        widgets::ease_out((walk.entered.elapsed().as_secs_f32() / 0.36).clamp(0.0, 1.0))
    };
    let accent = match step {
        0 => LIME,
        1 => BLUE,
        2 => AMBER,
        _ => LIME,
    };

    let mut result: Option<bool> = None;
    let mut advance = false;

    egui::Area::new(egui::Id::unique("lockin-walkthrough"))
        .order(egui::Order::Foreground)
        .fixed_pos(screen.min)
        .interactable(true)
        .show(ctx, |ui| {
            let rect = Rect::from_min_size(screen.min, screen.size());
            ui.set_min_size(rect.size());
            // Swallow clicks aimed at the app underneath while the film is open.
            let _ = ui.interact(rect, ui.scope_id().with("walk-block"), Sense::click());
            let p = ui.painter().clone();
            paint_backdrop(&p, rect, step, time, reduced);

            // ---------------- top bar ----------------
            let top_rect = Rect::from_min_max(
                Pos2::new(rect.left() + 30.0, rect.top() + 8.0),
                Pos2::new(rect.right() - 30.0, rect.top() + 58.0),
            );
            let mut top = ui.new_child(
                UiBuilder::new()
                    .max_rect(top_rect)
                    .layout(Layout::left_to_right(Align::Center)),
            );
            top.spacing_mut().item_spacing.x = 10.0;
            {
                let (mark_rect, _) =
                    top.allocate_exact_size(Vec2::new(34.0, 34.0), Sense::hover());
                paint_brand_mark(top.painter(), mark_rect.center(), time, reduced);
            }
            top.label(strong("Lockin", 15.5, TEXT));
            {
                let (pill_rect, _) =
                    top.allocate_exact_size(Vec2::new(104.0, 22.0), Sense::hover());
                let pp = top.painter();
                pp.rect_filled(pill_rect, CornerRadius::same(99), alpha(LIME, 16));
                pp.rect_stroke(
                    pill_rect,
                    CornerRadius::same(99),
                    Stroke::new(1.0, alpha(LIME, 60)),
                    egui::StrokeKind::Inside,
                );
                pp.text(
                    pill_rect.center(),
                    Align2::CENTER_CENTER,
                    "WALKTHROUGH",
                    FontId::new(9.5, bold_family()),
                    alpha(LIME, 220),
                );
            }
            top.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if widgets::ghost(ui, "Skip tour").clicked() {
                    result = Some(true);
                }
                ui.add_space(8.0);
                ui.label(label(
                    &format!("{:02} / {:02}", step + 1, SCENES),
                    12.0,
                    MUTED,
                ));
            });

            // ---------------- progress segments ----------------
            let seg_w = 116.0;
            let seg_gap = 8.0;
            let total_w = SCENES as f32 * seg_w + (SCENES - 1) as f32 * seg_gap;
            let x0 = rect.center().x - total_w / 2.0;
            let bar_y = rect.top() + 68.0;
            for i in 0..SCENES {
                let seg_rect = Rect::from_min_size(
                    Pos2::new(x0 + i as f32 * (seg_w + seg_gap), bar_y),
                    Vec2::new(seg_w, 4.0),
                );
                let id = ui.scope_id().with(("walk-seg", i));
                let active = ui
                    .ctx()
                    .animate_value_with_time(id, if i == step { 1.0 } else { 0.0 }, 0.24);
                let h = 4.0 + 2.0 * active;
                let r = Rect::from_center_size(
                    seg_rect.center(),
                    Vec2::new(seg_rect.width(), h),
                );
                let fill = if i < step {
                    alpha(LIME, 110)
                } else if i == step {
                    mix(alpha(LIME, 90), LIME, active)
                } else {
                    Color32::from_rgb(32, 37, 47)
                };
                if i == step && active > 0.02 {
                    p.add(widgets::blurred_rect(r, 3, alpha(LIME, 90), 10.0));
                }
                p.rect_filled(r, CornerRadius::same(3), fill);
            }

            // ---------------- footer ----------------
            let foot_rect = Rect::from_min_max(
                Pos2::new(rect.left() + 34.0, rect.bottom() - 68.0),
                Pos2::new(rect.right() - 34.0, rect.bottom() - 12.0),
            );
            let mut foot = ui.new_child(
                UiBuilder::new()
                    .max_rect(foot_rect)
                    .layout(Layout::left_to_right(Align::Center)),
            );
            if step > 0 {
                if widgets::ghost(&mut foot, "Back").clicked() {
                    walk.go(step - 1);
                    error.clear();
                }
            } else {
                foot.label(label("About thirty seconds", 11.5, DIM));
            }
            p.text(
                foot_rect.center(),
                Align2::CENTER_CENTER,
                "Everything stays on this machine.",
                FontId::proportional(11.5),
                DIM,
            );
            foot.with_layout(Layout::right_to_left(Align::Center), |ui| {
                let last = step == SCENES - 1;
                let label_text = if last { "Start using Lockin" } else { "Continue" };
                if widgets::primary(ui, label_text, true).clicked() {
                    advance = true;
                }
            });

            // ---------------- scene card ----------------
            let dx = if reduced { 0.0 } else { (1.0 - t_in) * walk.dir as f32 * 26.0 };
            let body_rect = Rect::from_min_max(
                Pos2::new(rect.left(), rect.top() + 80.0),
                Pos2::new(rect.right(), rect.bottom() - 76.0),
            )
            .translate(egui::vec2(dx, 0.0));
            let mut body = ui.new_child(
                UiBuilder::new()
                    .max_rect(body_rect)
                    .layout(Layout::top_down(Align::Center)),
            );
            body.multiply_opacity(0.2 + 0.8 * t_in);
            body.add_space(((1.0 - t_in) * 12.0) + top_pad(step, rect.bottom() - 76.0 - rect.top() - 80.0));
            body.allocate_ui_with_layout(
                Vec2::new(WIDTH, body_rect.height()),
                Layout::top_down(Align::Min),
                |ui| {
                    ui.set_width(WIDTH);
                    widgets::panel(ui, 24, Margin::same(28), CARD, |ui| {
                        ui.set_width(WIDTH - 56.0);
                        paint_emblem_row(ui, step, accent, time, reduced);
                        ui.add_space(10.0);
                        match step {
                            0 => scene_welcome(ui, st),
                            1 => scene_aim(ui, st, error),
                            2 => scene_goal(ui, st),
                            _ => scene_ready(ui, st, error),
                        }
                    });
                },
            );
        });

    if result.is_some() {
        return result;
    }

    // Enter / NumpadEnter advances when no field is mid-edit or on Continue.
    let enter = ctx.input(|i| i.key_pressed(Key::Enter));
    if enter {
        advance = true;
    }
    if advance {
        if step == SCENES - 1 {
            return Some(false);
        }
        walk.go(step + 1);
        error.clear();
    }

    if !reduced || t_in < 1.0 {
        ctx.request_repaint_after(Duration::from_millis(if reduced { 16 } else { 33 }));
    }
    None
}

fn top_pad(step: usize, height: f32) -> f32 {
    let card_h = match step {
        0 => 352.0,
        1 => 470.0,
        2 => 436.0,
        _ => 505.0,
    };
    ((height - card_h) * 0.35).clamp(0.0, 26.0)
}

// ---------------------------------------------------------------------------
// Painting
// ---------------------------------------------------------------------------

fn paint_backdrop(p: &egui::Painter, rect: Rect, step: usize, time: f32, reduced: bool) {
    p.rect_filled(rect, CornerRadius::ZERO, BG);
    let breath = if reduced {
        0.0
    } else {
        (time * 0.6).sin() * 0.5 + 0.5
    };
    // Ambient aurora, drifting at a lazy pace.
    widgets::radial_glow(
        p,
        Pos2::new(rect.left() + rect.width() * 0.16, rect.top() - rect.height() * 0.05),
        rect.width() * 0.62,
        rect.height() * 0.85,
        LIME,
        0.125 + 0.02 * breath,
    );
    widgets::radial_glow(
        p,
        Pos2::new(rect.right() - rect.width() * 0.05, rect.bottom() + rect.height() * 0.02),
        rect.width() * 0.55,
        rect.height() * 0.72,
        if step == 1 { LIME } else { BLUE },
        0.075 + 0.015 * breath,
    );
    widgets::radial_glow(
        p,
        Pos2::new(rect.center().x + rect.width() * 0.06, rect.center().y + rect.height() * 0.1),
        rect.width() * 0.34,
        rect.height() * 0.4,
        match step {
            1 => BLUE,
            2 => AMBER,
            _ => LIME,
        },
        0.055,
    );
    // Faint dot grid for texture.
    let mut y = rect.top() + 40.0;
    while y < rect.bottom() {
        let mut x = rect.left() + 40.0;
        while x < rect.right() {
            p.circle_filled(Pos2::new(x, y), 1.05, Color32::from_white_alpha(13));
            x += 46.0;
        }
        y += 46.0;
    }
    // Vignette: darken the outer edges with four soft gradients.
    let edge = Color32::from_black_alpha(135);
    let clear = Color32::from_black_alpha(0);
    for (c, rx, ry) in [
        (Pos2::new(rect.left(), rect.center().y), 0.32 * rect.width(), rect.height() * 0.8),
        (Pos2::new(rect.right(), rect.center().y), 0.32 * rect.width(), rect.height() * 0.8),
    ] {
        let mut mesh = egui::Mesh::default();
        mesh.texture_id = egui::TextureId::default();
        let base = mesh.vertices.len() as u32;
        mesh.colored_vertex(c, edge);
        let n = 28u32;
        for i in 0..=n {
            let a = i as f32 / n as f32 * TAU;
            mesh.colored_vertex(
                Pos2::new(c.x + a.cos() * rx, c.y + a.sin() * ry),
                clear,
            );
        }
        for i in 0..n {
            mesh.add_triangle(base, base + 1 + i, base + 2 + i);
        }
        p.add(egui::Shape::mesh(mesh));
    }
}

fn paint_brand_mark(p: &egui::Painter, c: Pos2, time: f32, reduced: bool) {
    let wave = if reduced {
        0.5
    } else {
        (time * 1.1).sin() * 0.5 + 0.5
    };
    widgets::radial_glow(p, c, 20.0, 20.0, LIME, 0.22 + 0.06 * wave);
    widgets::ring_glow(p, c, 10.0, 2.8, 0.72, LIME, 0.9);
    p.circle_filled(c, 2.6, LIME);
}

fn arc_stroke(
    p: &egui::Painter,
    center: Pos2,
    radius: f32,
    start: f32,
    sweep: f32,
    color: Color32,
    width: f32,
) -> Pos2 {
    let n = (sweep.abs() * 26.0).ceil().max(2.0) as usize;
    let mut pts = Vec::with_capacity(n + 1);
    for i in 0..=n {
        let a = start + sweep * (i as f32 / n as f32);
        pts.push(Pos2::new(
            center.x + a.cos() * radius,
            center.y + a.sin() * radius,
        ));
    }
    for w in pts.windows(2) {
        p.line_segment([w[0], w[1]], Stroke::new(width, color));
    }
    *pts.last().unwrap_or(&center)
}

fn paint_emblem_row(ui: &mut Ui, step: usize, accent: Color32, time: f32, reduced: bool) {
    ui.horizontal(|ui| {
        let (rect, _) = ui.allocate_exact_size(Vec2::new(58.0, 58.0), Sense::hover());
        let c = rect.center();
        let p = ui.painter();
        let spin = if reduced { 0.4 } else { time * 0.55 };
        let breath = if reduced {
            0.5
        } else {
            (time * 1.35).sin() * 0.5 + 0.5
        };
        widgets::radial_glow(p, c, 34.0, 34.0, accent, 0.20 + 0.07 * breath);
        // Quiet orbit track + rotating bright arc with a bead.
        p.circle_stroke(c, 25.0, Stroke::new(1.2, alpha(accent, 42)));
        let start = spin;
        let end = arc_stroke(p, c, 25.0, start, 2.0, alpha(accent, 230), 2.6);
        arc_stroke(p, c, 25.0, start, 2.0, alpha(accent, 40), 7.0);
        widgets::radial_glow(p, end, 12.0, 12.0, accent, 0.55);
        p.circle_filled(end, 3.1, mix(accent, Color32::WHITE, 0.35));
        // Rotating tiny satellite opposite the arc.
        let sat = start + 3.7;
        p.circle_filled(
            Pos2::new(c.x + sat.cos() * 25.0, c.y + sat.sin() * 25.0),
            1.7,
            alpha(MUTED, 170),
        );
        // Center icon per scene.
        match step {
            0 => {
                widgets::ring_glow(p, c, 11.5, 3.4, 0.72, accent, 0.8);
                p.circle_filled(c, 3.1, accent);
            }
            1 => {
                p.circle_stroke(c, 12.0, Stroke::new(1.8, accent));
                p.circle_stroke(c, 5.4, Stroke::new(1.6, alpha(accent, 190)));
                p.circle_filled(c, 2.3, accent);
                for (dx, dy) in [(0.0, -15.0), (0.0, 15.0), (-15.0, 0.0), (15.0, 0.0)] {
                    let dir = Vec2::new(dx, dy).normalized();
                    p.line_segment(
                        [c + dir * 13.0, c + dir * 15.8],
                        Stroke::new(1.6, alpha(accent, 200)),
                    );
                }
            }
            2 => {
                for (i, h) in [9.0_f32, 15.0, 21.0].iter().enumerate() {
                    let x = c.x - 8.0 + i as f32 * 8.0;
                    let r = Rect::from_min_max(
                        Pos2::new(x - 2.6, c.y + 10.0 - h),
                        Pos2::new(x + 2.6, c.y + 10.0),
                    );
                    p.rect_filled(r, CornerRadius::same(2), accent);
                }
            }
            _ => {
                p.circle_filled(c, 12.5, alpha(accent, 34));
                p.circle_stroke(c, 12.5, Stroke::new(1.6, alpha(accent, 190)));
                let a = Pos2::new(c.x - 5.0, c.y + 0.2);
                let b = Pos2::new(c.x - 1.4, c.y + 3.8);
                let d = Pos2::new(c.x + 5.6, c.y - 3.6);
                p.line_segment([a, b], Stroke::new(2.4, accent));
                p.line_segment([b, d], Stroke::new(2.4, accent));
            }
        }
    });
}

fn paint_kicker_title(ui: &mut Ui, kicker: &str, a: &str, b: &str) {
    ui.label(
        egui::RichText::new(kicker.to_uppercase())
            .size(10.5)
            .color(alpha(LIME, 210))
            .family(bold_family()),
    );
    ui.add_space(2.0);
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 0.0;
        ui.label(strong(a, 34.0, TEXT));
        ui.label(strong(b, 34.0, LIME));
    });
    ui.add_space(2.0);
}

fn lead(ui: &mut Ui, text: &str) {
    ui.label(label(text, 13.5, MUTED));
}

// ---------------------------------------------------------------------------
// Scenes
// ---------------------------------------------------------------------------

fn scene_welcome(ui: &mut Ui, st: &mut State) {
    paint_kicker_title(ui, "Scene 01 · The shape of a day", "Study has ", "a shape.");
    lead(
        ui,
        "Lockin turns your exam, your goal and your week into one quiet rhythm — a focus clock, a plan you can paint, and a guard that closes everything else.",
    );
    ui.add_space(16.0);
    ui.label(label("What should we call you?", 12.0, MUTED));
    ui.add_space(2.0);
    let _ = widgets::text_input_sized(ui, &mut st.profile.name, "Your name", WIDTH - 56.0);
    ui.add_space(6.0);
    ui.label(label(
        "Optional — you can change it later, and nothing leaves this machine.",
        11.5,
        DIM,
    ));
}

fn scene_aim(ui: &mut Ui, st: &mut State, error: &mut String) {
    paint_kicker_title(ui, "Scene 02 · Your aim", "What are you ", "aiming at?");
    lead(
        ui,
        "Pick an exam and the rough month. Home keeps the countdown; you can change it anytime.",
    );
    ui.add_space(12.0);
    let presets = ["JEE Advanced", "NEET", "CUET", "UPSC", "Board finals"];
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = Vec2::new(8.0, 8.0);
        for name in presets {
            let on = st.profile.exam.trim().eq_ignore_ascii_case(name);
            if widgets::chip(ui, name, on, LIME).clicked() {
                st.profile.exam = name.to_string();
                error.clear();
            }
        }
    });
    ui.add_space(8.0);
    ui.label(label("Exam or goal", 11.5, MUTED));
    ui.add_space(2.0);
    if widgets::text_input_sized(ui, &mut st.profile.exam, "e.g. JEE Advanced", WIDTH - 56.0)
        .changed()
    {
        error.clear();
    }
    ui.add_space(6.0);
    ui.label(label("Exam date (optional, YYYY-MM-DD)", 11.5, MUTED));
    ui.add_space(2.0);
    if widgets::text_input_sized(ui, &mut st.profile.exam_date, "2027-05-01", WIDTH - 56.0)
        .changed()
    {
        error.clear();
    }
    ui.add_space(8.0);
    let date = st.profile.exam_date.trim().to_string();
    if !error.is_empty() {
        ui.label(label(error, 12.0, RED));
    } else if date.is_empty() {
        ui.label(label(
            "Add a date to see the countdown on Today — or leave it for later.",
            11.5,
            DIM,
        ));
    } else if let Ok(d) = NaiveDate::parse_from_str(&date, "%Y-%m-%d") {
        let days = (d - Local::now().date_naive()).num_days();
        let (num, tail) = if days > 0 {
            (days.to_string(), format!("day{} to go", if days == 1 { "" } else { "s" }))
        } else if days == 0 {
            ("Today".to_string(), "is the day. Good luck.".to_string())
        } else {
            (format!("{}", days.abs()), "days since — check the date?".to_string())
        };
        widgets::panel(ui, R_MD, Margin::symmetric(14, 10), CARD_HI, |ui| {
            ui.horizontal(|ui| {
                ui.label(strong(&num, 23.0, if days >= 0 { LIME } else { WARM }));
                ui.add_space(2.0);
                ui.label(label(&tail, 12.0, MUTED));
                widgets::right(ui, |ui| {
                    ui.label(kicker("Countdown"));
                });
            });
        });
    } else {
        ui.label(label("Use YYYY-MM-DD for the exam date, or leave it blank.", 12.0, RED));
    }
}

fn scene_goal(ui: &mut Ui, st: &mut State) {
    paint_kicker_title(ui, "Scene 03 · The daily bar", "How much is ", "a good day?");
    lead(
        ui,
        "Set a daily focus target. It becomes the bar on Today — real, not a fantasy.",
    );
    ui.add_space(14.0);
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 18.0;
        ui.vertical(|ui| {
            ui.set_width(360.0);
            ui.label(strong(&lockin_core::fmt_hm(st.settings.goal_min), 46.0, LIME));
            ui.label(label(
                if st.settings.goal_min <= 60 {
                    "a gentle bar"
                } else {
                    "a real bar, not a fantasy"
                },
                12.0,
                MUTED,
            ));
            ui.add_space(12.0);
            ui.horizontal_wrapped(|ui| {
                ui.spacing_mut().item_spacing = Vec2::new(8.0, 8.0);
                for h in [1i64, 2, 3, 4, 6] {
                    let on = st.settings.goal_min == h * 60;
                    if widgets::chip(ui, &format!("{h}h"), on, LIME).clicked() {
                        st.settings.goal_min = h * 60;
                    }
                }
            });
            ui.add_space(8.0);
            let mut goal_f = st.settings.goal_min as f32;
            widgets::slider(ui, &mut goal_f, 15.0, 720.0, 15.0);
            st.settings.goal_min = goal_f.round() as i64;
            ui.label(label(
                &format!("{} to {} · about {:.1} h a day", lockin_core::fmt_hm(15), lockin_core::fmt_hm(720), st.settings.goal_min as f32 / 60.0),
                11.5,
                DIM,
            ));
        });
        let (rect, _) = ui.allocate_exact_size(Vec2::new(180.0, 132.0), Sense::hover());
        paint_week_preview(ui, rect, st.settings.goal_min);
    });
}

fn paint_week_preview(ui: &mut Ui, rect: Rect, goal_min: i64) {
    let p = ui.painter();
    p.rect_filled(rect, CornerRadius::same(R_MD), CARD_HI);
    p.rect_stroke(
        rect,
        CornerRadius::same(R_MD),
        Stroke::new(1.0, BORDER),
        egui::StrokeKind::Inside,
    );
    widgets::radial_glow(
        p,
        Pos2::new(rect.center().x, rect.top() + 8.0),
        rect.width() * 0.6,
        rect.height() * 0.5,
        LIME,
        0.07,
    );
    let fill = widgets::smooth((goal_min as f32 / 360.0).clamp(0.0, 1.0));
    let base_y = rect.bottom() - 24.0;
    let top_y = rect.top() + 12.0;
    let max_h = base_y - top_y;
    let days = ["M", "T", "W", "T", "F", "S", "S"];
    let shape = [0.62_f32, 0.82, 0.7, 0.94, 0.78, 0.46, 0.34];
    let col_w = rect.width() / 7.0;
    for i in 0..7 {
        let x = rect.left() + col_w * (i as f32 + 0.5);
        let h = max_h * (0.35 + 0.65 * fill) * shape[i];
        let track = Rect::from_min_max(Pos2::new(x - 5.0, top_y), Pos2::new(x + 5.0, base_y));
        p.rect_filled(track, CornerRadius::same(5), Color32::from_white_alpha(10));
        let bar = Rect::from_min_max(Pos2::new(x - 5.0, base_y - h), Pos2::new(x + 5.0, base_y));
        let accent = if i == 3 { LIME2 } else { alpha(LIME, 205) };
        if i == 3 {
            p.add(widgets::blurred_rect(bar, 5, alpha(LIME, 90), 10.0));
        }
        p.rect_filled(bar, CornerRadius::same(5), accent);
        p.text(
            Pos2::new(x, base_y + 13.0),
            Align2::CENTER_CENTER,
            days[i],
            FontId::new(10.5, bold_family()),
            if i == 3 { LIME } else { DIM },
        );
    }
}

fn scene_ready(ui: &mut Ui, st: &mut State, error: &mut String) {
    let name = st.profile.name.trim().to_string();
    let first = name.split_whitespace().next().unwrap_or("");
    let tail = if first.is_empty() {
        "set.".to_string()
    } else {
        format!("{first}.")
    };
    paint_kicker_title(ui, "Scene 04 · Ready", "You're set, ", &tail);
    lead(
        ui,
        "Here's the shape of your setup. Every piece can be changed later in Settings.",
    );
    ui.add_space(12.0);
    widgets::panel(ui, R_MD, Margin::symmetric(16, 10), CARD_HI, |ui| {
        ui.spacing_mut().item_spacing.y = 4.0;
        let exam = if st.profile.exam.trim().is_empty() {
            "Not set yet".to_string()
        } else {
            st.profile.exam.trim().to_string()
        };
        let date = st.profile.exam_date.trim().to_string();
        let countdown = if date.is_empty() {
            "Later".to_string()
        } else if let Ok(d) = NaiveDate::parse_from_str(&date, "%Y-%m-%d") {
            let days = (d - Local::now().date_naive()).num_days();
            if days >= 0 {
                format!("{days} day{}", if days == 1 { "" } else { "s" })
            } else {
                date.clone()
            }
        } else {
            date.clone()
        };
        summary_row(ui, LIME, "Name", if name.is_empty() { "Student" } else { &name });
        summary_row(ui, BLUE, "Aim", &exam);
        summary_row(ui, AMBER, "Countdown", &countdown);
        summary_row(ui, VIOLET, "Daily bar", &lockin_core::fmt_hm(st.settings.goal_min));
    });
    if !error.is_empty() {
        ui.add_space(6.0);
        ui.label(label(error, 12.0, RED));
    }
    ui.add_space(12.0);
    let gap = 10.0;
    let tile_w = (WIDTH - 56.0 - gap * 2.0) / 3.0;
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = gap;
        feature_tile(ui, tile_w, 0, LIME, "Focus clock", "Timer, pomodoro, stopwatch");
        feature_tile(ui, tile_w, 1, BLUE, "Paint your week", "Brush, drag, resize blocks");
        feature_tile(ui, tile_w, 2, VIOLET, "Guard", "Close sites and apps on cue");
    });
    ui.add_space(10.0);
    ui.label(label(
        "We'll sketch a starter week — Deep work, Revision and Sleep — that you can repaint on Plan.",
        11.5,
        DIM,
    ));
}

fn summary_row(ui: &mut Ui, accent: Color32, key: &str, value: &str) {
    ui.horizontal(|ui| {
        let (r, _) = ui.allocate_exact_size(Vec2::new(10.0, 22.0), Sense::hover());
        ui.painter()
            .circle_filled(r.center(), 3.0, accent);
        ui.label(label(key, 12.0, MUTED));
        widgets::right(ui, |ui| {
            ui.label(strong(value, 12.5, TEXT));
        });
    });
    ui.add_space(1.0);
}

fn feature_tile(ui: &mut Ui, w: f32, kind: usize, accent: Color32, title: &str, sub: &str) {
    ui.allocate_ui_with_layout(
        Vec2::new(w, 86.0),
        Layout::top_down(Align::Min),
        |ui| {
            ui.set_width(w);
            widgets::panel(ui, R_MD, Margin::symmetric(12, 10), CARD_HI, |ui| {
                let (rect, _) = ui.allocate_exact_size(Vec2::new(22.0, 22.0), Sense::hover());
                let p = ui.painter();
                let c = rect.center();
                widgets::radial_glow(p, c, 15.0, 15.0, accent, 0.25);
                match kind {
                    0 => {
                        widgets::ring_glow(p, c, 8.0, 2.4, 0.72, accent, 0.7);
                        p.circle_filled(c, 2.0, accent);
                    }
                    1 => {
                        let r = Rect::from_center_size(c, Vec2::new(15.0, 13.0));
                        p.rect_stroke(
                            r,
                            CornerRadius::same(3),
                            Stroke::new(1.5, accent),
                            egui::StrokeKind::Inside,
                        );
                        p.line_segment(
                            [
                                Pos2::new(r.left() + 1.0, r.top() + 4.0),
                                Pos2::new(r.right() - 1.0, r.top() + 4.0),
                            ],
                            Stroke::new(1.4, accent),
                        );
                    }
                    _ => {
                        let pts = vec![
                            Pos2::new(c.x, c.y - 9.0),
                            Pos2::new(c.x + 7.2, c.y - 6.0),
                            Pos2::new(c.x + 6.6, c.y + 1.8),
                            Pos2::new(c.x, c.y + 8.4),
                            Pos2::new(c.x - 6.6, c.y + 1.8),
                            Pos2::new(c.x - 7.2, c.y - 6.0),
                        ];
                        p.add(egui::Shape::convex_polygon(
                            pts,
                            alpha(accent, 36),
                            Stroke::new(1.5, accent),
                        ));
                    }
                }
                ui.add_space(4.0);
                ui.label(strong(title, 12.5, TEXT));
                ui.label(label(sub, 10.5, MUTED));
            });
        },
    );
}

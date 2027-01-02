//! Settings ("You"): appearance, profile, rhythm, protection, desktop behaviour, data and about.

use chrono::Datelike;
use eframe::egui::{self, Align2, Color32, CornerRadius, Frame, Margin, Stroke, Ui, Vec2};
use lockin_core::*;

use crate::app::{App, View};
use crate::store;
use crate::theme::*;
use crate::widgets;

const CARD_GAP: f32 = 16.0;

struct ExamEntry {
    id: &'static str,
    name: &'static str,
    short: &'static str,
    /// 0-based month.
    month: u32,
    day: u32,
}

const EXAMS: [ExamEntry; 11] = [
    ExamEntry { id: "jee-both", name: "JEE (Mains + Advanced)", short: "JEE", month: 0, day: 24 },
    ExamEntry { id: "jee-main", name: "JEE (Mains)", short: "JEE Main", month: 0, day: 24 },
    ExamEntry { id: "neet", name: "NEET", short: "NEET", month: 4, day: 4 },
    ExamEntry { id: "boards", name: "Boards", short: "Boards", month: 1, day: 15 },
    ExamEntry { id: "mhtcet", name: "MHT-CET", short: "MHT-CET", month: 3, day: 20 },
    ExamEntry { id: "cuet", name: "CUET", short: "CUET", month: 4, day: 15 },
    ExamEntry { id: "gate", name: "GATE", short: "GATE", month: 1, day: 1 },
    ExamEntry { id: "upsc", name: "UPSC", short: "UPSC", month: 4, day: 25 },
    ExamEntry { id: "cat", name: "CAT", short: "CAT", month: 10, day: 30 },
    ExamEntry { id: "clat", name: "CLAT", short: "CLAT", month: 11, day: 1 },
    ExamEntry { id: "ssc", name: "SSC", short: "SSC", month: 8, day: 15 },
];

/// Preview colors mirroring `theme::accent_colors` (private there).
fn accent_preview(name: &str) -> Color32 {
    match name {
        "brass" => Color32::from_rgb(213, 164, 78),
        "violet" => Color32::from_rgb(183, 166, 255),
        "amber" => Color32::from_rgb(255, 157, 77),
        "cyan" => Color32::from_rgb(105, 230, 255),
        "rose" => Color32::from_rgb(255, 143, 163),
        _ => Color32::from_rgb(198, 242, 78),
    }
}

/// Next occurrence of a month/day (0-based month) as YYYY-MM-DD.
fn exam_date_for(month0: u32, day: u32) -> String {
    let today = today_date();
    let month = (month0 + 1).clamp(1, 12);
    let build = |year: i32| -> chrono::NaiveDate {
        let first = chrono::NaiveDate::from_ymd_opt(year, month, 1).unwrap_or(today);
        let next_month = if month == 12 {
            chrono::NaiveDate::from_ymd_opt(year + 1, 1, 1)
        } else {
            chrono::NaiveDate::from_ymd_opt(year, month + 1, 1)
        };
        let last_day = next_month
            .and_then(|d| d.pred_opt())
            .map(|d| d.day())
            .unwrap_or(28);
        chrono::NaiveDate::from_ymd_opt(year, month, day.clamp(1, last_day)).unwrap_or(first)
    };
    let year = today.year();
    let mut date = build(year);
    if date < today {
        date = build(year + 1);
    }
    date_key(date)
}

fn section_head(ui: &mut Ui, kicker_text: &str, title: &str) {
    ui.vertical(|ui| {
        ui.spacing_mut().item_spacing.y = 2.0;
        ui.label(kicker(kicker_text));
        ui.label(strong(title, 18.0, c_text()));
    });
    ui.add_space(6.0);
}

fn field_label(ui: &mut Ui, text: &str, hint: Option<&str>) {
    ui.horizontal(|ui| {
        ui.label(strong(text, 12.0, mix(c_text(), c_muted(), 0.28)));
        if let Some(h) = hint {
            widgets::right(ui, |ui| {
                ui.label(label(h, 11.0, c_dim()));
            });
        }
    });
}

/// A hairline between setting rows inside a card.
fn row_rule(ui: &mut Ui) {
    let y = ui.cursor().min.y - 6.5;
    let rect = egui::Rect::from_min_max(
        egui::Pos2::new(ui.max_rect().left(), y),
        egui::Pos2::new(ui.max_rect().right(), y + 1.0),
    );
    ui.painter()
        .rect_filled(rect, CornerRadius::same(1), alpha(c_border(), 160));
}

/// A settings row with a leading icon tile, title + description, and a right
/// control sized to about `control_w` points.
fn setting_row_w(
    ui: &mut Ui,
    icon: &str,
    title: &str,
    sub: &str,
    accent: Color32,
    control_w: f32,
    add_control: impl FnOnce(&mut Ui),
) {
    ui.horizontal(|ui| {
        widgets::tile(ui, icon, accent, 36.0);
        let text_w = (ui.available_width() - control_w - 12.0).max(80.0);
        ui.vertical(|ui| {
            ui.spacing_mut().item_spacing.y = 2.0;
            ui.set_width(text_w);
            ui.label(strong(title, 13.0, c_text()));
            ui.label(label(sub, 11.5, c_muted()));
        });
        widgets::right(ui, add_control);
    });
    ui.add_space(2.0);
}

/// A settings row with a leading icon tile, title + description and a pill
/// toggle on the right. Returns true when the toggle was clicked.
fn toggle_row(
    ui: &mut Ui,
    icon: &str,
    title: &str,
    sub: &str,
    on: bool,
    accent: Color32,
) -> bool {
    let mut clicked = false;
    setting_row_w(ui, icon, title, sub, accent, 58.0, |ui| {
        if widgets::switch(ui, on, accent).clicked() {
            clicked = true;
        }
    });
    clicked
}

/// A colored accent swatch chip: dot + name, selected state tinted to the swatch.
fn accent_swatch(ui: &mut Ui, label: &str, color: Color32, selected: bool) -> egui::Response {
    let fg = if selected { c_text() } else { c_muted() };
    let galley = ui
        .painter()
        .layout_no_wrap(label.to_owned(), widgets::font_id(12.5, selected), fg);
    let w = (12.0 + 7.0 + galley.size().x + 26.0).max(76.0);
    let (rect, resp) = ui.allocate_exact_size(Vec2::new(w, 32.0), egui::Sense::click());
    let hovered = resp.hovered();
    if hovered {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    let fill = if selected {
        alpha(color, 22)
    } else if hovered {
        alpha(Color32::WHITE, 15)
    } else {
        alpha(Color32::WHITE, 8)
    };
    let stroke = if selected {
        Stroke::new(1.0, alpha(color, 150))
    } else if hovered {
        Stroke::new(1.0, c_border_hi())
    } else {
        Stroke::new(1.0, c_border())
    };
    let p = ui.painter();
    p.rect_filled(rect, CornerRadius::same(99), fill);
    p.rect_stroke(rect, CornerRadius::same(99), stroke, egui::StrokeKind::Inside);
    let dot = egui::Pos2::new(rect.left() + 13.0, rect.center().y);
    p.circle_filled(dot, 4.5, color);
    if selected {
        p.circle_stroke(dot, 6.5, Stroke::new(1.0, alpha(color, 150)));
    }
    p.galley(
        egui::Pos2::new(rect.left() + 25.0, rect.center().y - galley.size().y * 0.5),
        galley,
        fg,
    );
    resp
}

/// A stepper row for a minutes value (e.g. sleep or study floor).
fn minimum_row(
    ui: &mut Ui,
    icon: &str,
    title: &str,
    sub: &str,
    value: i64,
    min: i64,
    max: i64,
    enabled: bool,
    accent: Color32,
) -> Option<i64> {
    let mut next = None;
    let shown_accent = if enabled { accent } else { c_dim() };
    setting_row_w(ui, icon, title, sub, shown_accent, 156.0, |ui| {
        ui.horizontal(|ui| {
            ui.spacing_mut().item_spacing.x = 8.0;
            if widgets::step_button(ui, "-", enabled && value > min).clicked() {
                next = Some((value - 30).clamp(min, max));
            }
            ui.label(strong(
                &fmt_hm(value),
                14.0,
                if enabled { accent } else { c_dim() },
            ));
            if widgets::step_button(ui, "+", enabled && value < max).clicked() {
                next = Some((value + 30).clamp(min, max));
            }
        });
    });
    next
}

fn sync_time_label(ms: i64) -> String {
    if ms <= 0 {
        return "Not synced yet".into();
    }
    let secs = ((now_ms() - ms) / 1000).max(0);
    if secs < 45 {
        "Synced just now".into()
    } else if secs < 3600 {
        format!("Synced {} min ago", (secs / 60).max(1))
    } else if secs < 86_400 {
        format!("Synced {} h ago", secs / 3600)
    } else {
        format!("Synced {}", key_of_ms(ms))
    }
}

fn time_ago_short(ms: i64) -> String {
    if ms <= 0 {
        return String::new();
    }
    let secs = ((now_ms() - ms) / 1000).max(0);
    if secs < 60 {
        "Just now".into()
    } else if secs < 3600 {
        format!("{}m ago", secs / 60)
    } else if secs < 86_400 {
        format!("{}h ago", secs / 3600)
    } else {
        format!("{}d ago", secs / 86_400)
    }
}

fn device_label(d: &crate::sync::Device) -> String {
    let name = d.name.trim();
    if !name.is_empty() && name != "Desktop" {
        return name.to_string();
    }
    match d.kind.as_str() {
        "desktop" => "Desktop".into(),
        "phone" | "android" => "Phone".into(),
        "extension" | "browser" => "Browser".into(),
        _ if !name.is_empty() => name.to_string(),
        _ => "Device".into(),
    }
}

fn device_kind(kind: &str) -> (&'static str, Color32, &'static str) {
    match kind {
        "desktop" => ("focus", c_accent(), "Desktop"),
        "phone" | "android" => ("app", TEAL, "Phone"),
        "extension" | "browser" => ("globe", VIOLET, "Browser"),
        _ => ("app", c_muted(), "Device"),
    }
}

fn device_row(ui: &mut Ui, d: &crate::sync::Device) {
    let (icon, accent, kind) = device_kind(&d.kind);
    widgets::panel(ui, 10, Margin::symmetric(10, 7), c_card_hi(), |ui| {
        ui.horizontal(|ui| {
            widgets::tile(ui, icon, accent, 24.0);
            ui.label(strong(&device_label(d), 12.0, c_text()));
            widgets::right(ui, |ui| {
                if d.last_seen > 0 {
                    ui.label(label(&time_ago_short(d.last_seen), 10.5, c_dim()));
                }
                widgets::badge(ui, kind, accent);
            });
        });
    });
}

fn note_box(ui: &mut Ui, icon: &str, text: &str) {
    widgets::panel(ui, R_MD, Margin::symmetric(11, 9), c_card_hi(), |ui| {
        ui.horizontal(|ui| {
            let (rect, _) = ui.allocate_exact_size(Vec2::splat(16.0), egui::Sense::hover());
            widgets::paint_icon(ui.painter(), icon, rect.center(), 13.0, c_accent());
            let w = (ui.available_width() - 2.0).max(60.0);
            ui.vertical(|ui| {
                ui.set_width(w);
                ui.label(label(text, 11.5, c_muted()));
            });
        });
    });
}

fn avatar_circle(ui: &mut Ui, initial: Option<char>, icon: &str, color: Color32) {
    let (rect, _) = ui.allocate_exact_size(Vec2::splat(46.0), egui::Sense::hover());
    let c = rect.center();
    let p = ui.painter();
    p.circle_filled(c, 23.0, c_card_hi());
    p.circle_stroke(c, 23.0, Stroke::new(1.0, c_border_hi()));
    if let Some(ch) = initial {
        p.text(
            c,
            Align2::CENTER_CENTER,
            ch.to_uppercase().to_string(),
            widgets::font_id(18.0, true),
            color,
        );
    } else {
        widgets::paint_icon(p, icon, c, 21.0, color);
    }
}

fn meta_item(ui: &mut Ui, icon: &str, text: &str) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 5.0;
        let (rect, _) = ui.allocate_exact_size(Vec2::splat(14.0), egui::Sense::hover());
        widgets::paint_icon(ui.painter(), icon, rect.center(), 12.0, fade(c_accent(), 0.78));
        ui.label(label(text, 11.5, c_muted()));
    });
}

fn shortcut_cell(ui: &mut Ui, keys: &str, desc: &str) {
    ui.horizontal_wrapped(|ui| {
        ui.spacing_mut().item_spacing = Vec2::new(4.0, 3.0);
        if keys == "1-6" {
            widgets::mini_keycap(ui, "1");
            ui.label(label("-", 10.0, c_dim()));
            widgets::mini_keycap(ui, "6");
        } else if keys.contains('+') {
            for part in keys.split('+') {
                widgets::mini_keycap(ui, part.trim());
            }
        } else {
            widgets::keycap(ui, keys);
        }
        ui.add_space(2.0);
        ui.label(label(desc, 11.0, c_muted()));
    });
}

impl App {
    pub fn view_settings(&mut self, ui: &mut Ui) {
        let mut do_backup = false;
        let mut do_copy = false;
        let mut do_import = false;
        let mut do_reset = false;
        let mut go_blocking = false;
        let mut do_ai_setup = false;
        let mut do_sign_in = false;
        let mut do_cancel_sign_in = false;
        let mut do_reopen_browser = false;
        let mut do_sign_out = false;
        let mut do_sync_now = false;
        let mut do_walkthrough = false;

        widgets::scroll(ui, |ui| {
            widgets::page_header_full(
                ui,
                Some("You"),
                "Make it yours.",
                "Everything stays on this machine in one local record - sync only if you choose to.",
            );

            // ----- Appearance
            widgets::card(ui, |ui| {
                section_head(ui, "Look", "Appearance");
                field_label(ui, "Theme", None);
                ui.add_space(2.0);
                let current_look = self.st.settings.look.clone();
                let mut next_look: Option<&'static str> = None;
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
                    for (value, label_text) in [
                        ("study", "Study"),
                        ("warm", "Warm"),
                        ("nocturne", "Nocturne"),
                        ("momentum", "Momentum"),
                    ] {
                        if widgets::chip(ui, label_text, current_look == value, c_accent()).clicked() {
                            next_look = Some(value);
                        }
                    }
                });
                if let Some(look) = next_look {
                    if self.st.settings.look != look {
                        self.st.settings.look = look.to_string();
                        self.save();
                        crate::theme::set_appearance(ui.ctx(), &self.st.settings.look, &self.st.settings.accent, self.st.settings.dim);
                        ui.ctx().request_repaint();
                    }
                }
                ui.add_space(12.0);
                field_label(ui, "Accent", None);
                ui.add_space(2.0);
                let current_accent = self.st.settings.accent.clone();
                let mut next_accent: Option<&'static str> = None;
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
                    for (value, label_text) in [
                        ("lime", "Lime"),
                        ("brass", "Brass"),
                        ("violet", "Violet"),
                        ("amber", "Amber"),
                        ("cyan", "Cyan"),
                        ("rose", "Rose"),
                    ] {
                        if accent_swatch(
                            ui,
                            label_text,
                            accent_preview(value),
                            current_accent == value,
                        )
                        .clicked()
                        {
                            next_accent = Some(value);
                        }
                    }
                });
                if let Some(accent) = next_accent {
                    if self.st.settings.accent != accent {
                        self.st.settings.accent = accent.to_string();
                        self.save();
                        crate::theme::set_appearance(ui.ctx(), &self.st.settings.look, &self.st.settings.accent, self.st.settings.dim);
                        ui.ctx().request_repaint();
                    }
                }
                ui.add_space(10.0);
                if toggle_row(
                    ui,
                    "sun",
                    "Dim",
                    "Lower the contrast for late sessions and dim rooms.",
                    self.st.settings.dim,
                    c_accent(),
                ) {
                    self.st.settings.dim = !self.st.settings.dim;
                    self.save();
                    crate::theme::set_appearance(ui.ctx(), &self.st.settings.look, &self.st.settings.accent, self.st.settings.dim);
                    ui.ctx().request_repaint();
                }
            });
            ui.add_space(CARD_GAP);

            // ----- Profile
            widgets::card(ui, |ui| {
                section_head(ui, "You", "Profile");
                field_label(ui, "Name", None);
                if widgets::text_input(ui, &mut self.st.profile.name, "What should Lockin call you?")
                    .changed()
                {
                    self.save();
                }
                ui.add_space(4.0);
                field_label(ui, "Exam countdown", Some("quick pick"));
                ui.label(label(
                    "Pick the exam and the countdown date fills in.",
                    11.5,
                    c_dim(),
                ));
                ui.add_space(6.0);
                let current_exam = self.st.profile.exam.clone();
                let more_id = ui.make_persistent_id("settings_more_exams");
                let mut more_open = ui.ctx().data_mut(|d| *d.get_temp_mut_or(more_id, false));
                let active_more = EXAMS[5..]
                    .iter()
                    .find(|e| current_exam == e.name || current_exam == e.id);
                let mut picked: Option<&'static str> = None;
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
                    for e in &EXAMS[..5] {
                        let selected = current_exam == e.name || current_exam == e.id;
                        if widgets::small_chip(ui, e.short, selected).clicked() {
                            picked = Some(e.id);
                        }
                    }
                    if !more_open {
                        if let Some(e) = active_more {
                            if widgets::small_chip(ui, e.short, true).clicked() {
                                picked = Some(e.id);
                            }
                        }
                    }
                });
                if more_open {
                    ui.add_space(6.0);
                    ui.horizontal_wrapped(|ui| {
                        ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
                        for e in &EXAMS[5..] {
                            let selected = current_exam == e.name || current_exam == e.id;
                            if widgets::small_chip(ui, e.short, selected).clicked() {
                                picked = Some(e.id);
                            }
                        }
                    });
                }
                ui.add_space(6.0);
                let more_label = if more_open { "Fewer exams" } else { "More exams" };
                if widgets::small_chip(ui, more_label, more_open).clicked() {
                    more_open = !more_open;
                    ui.ctx().data_mut(|d| d.insert_temp(more_id, more_open));
                }
                if let Some(id) = picked {
                    if let Some(e) = EXAMS.iter().find(|e| e.id == id) {
                        self.st.profile.exam = e.name.to_string();
                        self.st.profile.exam_date = exam_date_for(e.month, e.day);
                        self.save();
                    }
                }
                ui.add_space(8.0);
                field_label(ui, "Exam or goal", Some("optional"));
                if widgets::text_input(ui, &mut self.st.profile.exam, "e.g. JEE Advanced, Finals")
                    .changed()
                {
                    self.save();
                }
                ui.add_space(2.0);
                field_label(ui, "Countdown date", Some("optional - YYYY-MM-DD"));
                let date_resp = widgets::text_input(ui, &mut self.st.profile.exam_date, "Optional");
                if date_resp.changed() {
                    let v = self.st.profile.exam_date.trim().to_string();
                    if v.is_empty() || parse_date(&v).is_some() {
                        self.st.profile.exam_date = v;
                        self.save();
                    }
                }
                let dv = self.st.profile.exam_date.trim().to_string();
                if !dv.is_empty() && parse_date(&dv).is_none() {
                    ui.label(label(
                        "Use YYYY-MM-DD for the countdown date, or leave it blank.",
                        11.5,
                        RED,
                    ));
                } else if let Some(d) = parse_date(&dv) {
                    let days = (d - today_date()).num_days();
                    let msg = if days > 0 {
                        format!("{days} day{} to go.", if days == 1 { "" } else { "s" })
                    } else if days == 0 {
                        "That's today. Good luck.".to_string()
                    } else {
                        "That date is in the past.".to_string()
                    };
                    ui.label(label(
                        &msg,
                        11.5,
                        if days >= 0 { c_accent() } else { c_dim() },
                    ));
                }
            });
            ui.add_space(CARD_GAP);

            // ----- Rhythm
            widgets::card(ui, |ui| {
                section_head(ui, "Rhythm", "Daily target");
                let mut goal = self.st.settings.goal_min;
                ui.horizontal(|ui| {
                    if widgets::step_button(ui, "-", goal > 15).clicked() {
                        goal = (goal - 15).max(15);
                    }
                    let mid_w = (ui.available_width() - 44.0).max(80.0);
                    ui.vertical(|ui| {
                        ui.set_width(mid_w);
                        ui.vertical_centered(|ui| {
                            ui.label(num(&format!("{goal}"), 38.0, c_text()));
                            ui.label(label("min / day", 11.5, c_muted()));
                        });
                    });
                    widgets::right(ui, |ui| {
                        if widgets::step_button(ui, "+", goal < 720).clicked() {
                            goal = (goal + 15).min(720);
                        }
                    });
                });
                ui.add_space(2.0);
                let mut goal_f = goal as f32;
                widgets::slider(ui, &mut goal_f, 15.0, 720.0, 15.0);
                let next_goal = (goal_f.round() as i64).clamp(15, 720);
                if next_goal != self.st.settings.goal_min {
                    self.st.settings.goal_min = next_goal;
                    self.save();
                }
                ui.horizontal(|ui| {
                    ui.label(label("15m", 11.0, c_dim()));
                    widgets::right(ui, |ui| {
                        ui.spacing_mut().item_spacing.x = 4.0;
                        ui.label(label("- up to 12h", 11.0, c_dim()));
                        ui.label(strong(&format!("{} a day", fmt_hm(goal)), 11.0, c_accent()));
                    });
                });
                ui.add_space(2.0);
                ui.label(label(
                    "The target drives the ring on Today, the goal line on Progress and your streak.",
                    11.5,
                    c_dim(),
                ));
            });
            ui.add_space(CARD_GAP);

            // ----- Daily minimums
            widgets::card(ui, |ui| {
                section_head(ui, "Rhythm", "Daily minimums");
                let on = self.st.settings.minimums.on;
                if toggle_row(
                    ui,
                    "target",
                    "Daily minimums",
                    "Set a floor for the sleep and study blocks in your plan.",
                    on,
                    c_accent(),
                ) {
                    self.st.settings.minimums.on = !self.st.settings.minimums.on;
                    self.save();
                }
                row_rule(ui);
                let active = self.st.settings.minimums.on;
                let sleep = self.st.settings.minimums.sleep;
                if let Some(next) = minimum_row(
                    ui,
                    "moon",
                    "Sleep floor",
                    "Hours of sleep blocks planned each day.",
                    sleep,
                    360,
                    600,
                    active,
                    VIOLET,
                ) {
                    self.st.settings.minimums.sleep = next;
                    self.save();
                }
                row_rule(ui);
                let study = self.st.settings.minimums.study;
                if let Some(next) = minimum_row(
                    ui,
                    "book",
                    "Study floor",
                    "Hours of study blocks planned each day.",
                    study,
                    60,
                    600,
                    active,
                    c_accent(),
                ) {
                    self.st.settings.minimums.study = next;
                    self.save();
                }
                ui.add_space(4.0);
                ui.label(label(
                    "Counts the blocks you tag as Sleep or Study. A floor, not a target.",
                    11.5,
                    c_dim(),
                ));
            });
            ui.add_space(CARD_GAP);

            // ----- Protection
            widgets::card(ui, |ui| {
                section_head(ui, "Protection", "Guard & apps");
                if toggle_row(
                    ui,
                    "shield-check",
                    "System guard",
                    "Closes listed sites during focus, plan blocks and manual locks.",
                    self.st.settings.guard_on,
                    c_accent(),
                ) {
                    self.st.settings.guard_on = !self.st.settings.guard_on;
                    self.save();
                }
                row_rule(ui);
                if toggle_row(
                    ui,
                    "moon",
                    "Total blackout",
                    "During focus, plan blocks and manual locks, close everything that is not local.",
                    self.st.settings.blackout,
                    AMBER,
                ) {
                    self.st.settings.blackout = !self.st.settings.blackout;
                    self.save();
                }
                row_rule(ui);
                if toggle_row(
                    ui,
                    "app",
                    "App watchdog",
                    "End listed desktop apps while a focus session or plan block runs.",
                    self.st.settings.block_apps,
                    VIOLET,
                ) {
                    self.st.settings.block_apps = !self.st.settings.block_apps;
                    self.save();
                }
                ui.add_space(4.0);
                note_box(
                    ui,
                    "spark",
                    "Manage the site list, allowances and app names on the Blocking page. The guard never needs administrator rights.",
                );
                ui.add_space(6.0);
                if widgets::ghost(ui, "Open Blocking ->").clicked() {
                    go_blocking = true;
                }
            });
            ui.add_space(CARD_GAP);

            // ----- Account
            widgets::card(ui, |ui| {
                section_head(ui, "Sync", "Account");
                if let Some(user) = &self.account.user {
                    let display = if user.display_name.trim().is_empty() {
                        user.email.clone()
                    } else {
                        user.display_name.clone()
                    };
                    let initial = display.trim().chars().next().unwrap_or('?');
                    ui.horizontal(|ui| {
                        avatar_circle(ui, Some(initial), "user", c_accent());
                        ui.vertical(|ui| {
                            ui.set_width((ui.available_width() - 2.0).max(80.0));
                            ui.spacing_mut().item_spacing.y = 2.0;
                            ui.label(strong(&display, 14.0, c_text()));
                            if !user.email.trim().is_empty() && display != user.email {
                                ui.label(label(&user.email, 11.5, c_muted()));
                            }
                            if !self.account.error.is_empty() {
                                ui.label(label(&self.account.error, 11.5, RED));
                            } else if self.account.syncing {
                                ui.label(label("Syncing...", 12.0, c_muted()));
                            } else {
                                ui.label(label(
                                    &sync_time_label(self.account.last_sync_at),
                                    12.0,
                                    if self.account.last_sync_at > 0 { c_accent() } else { c_muted() },
                                ));
                            }
                        });
                    });
                    if !self.account.devices.is_empty() {
                        ui.add_space(8.0);
                        let mut devices: Vec<&crate::sync::Device> =
                            self.account.devices.iter().collect();
                        devices.sort_by(|a, b| b.last_seen.cmp(&a.last_seen));
                        for (i, d) in devices.into_iter().take(4).enumerate() {
                            if i > 0 {
                                ui.add_space(-4.0);
                            }
                            device_row(ui, d);
                        }
                    }
                    ui.add_space(8.0);
                    ui.horizontal_wrapped(|ui| {
                        let sync_text = if self.account.syncing { "Syncing..." } else { "Sync now" };
                        if widgets::ghost(ui, sync_text).clicked() {
                            do_sync_now = true;
                        }
                        if widgets::ghost(ui, "Sign out").clicked() {
                            do_sign_out = true;
                        }
                    });
                    ui.add_space(6.0);
                    note_box(
                        ui,
                        "lock",
                        "Your plan, focus history and daily total travel between devices. You can sign out here anytime.",
                    );
                } else {
                    ui.horizontal(|ui| {
                        avatar_circle(ui, None, "user", c_dim());
                        ui.vertical(|ui| {
                            ui.set_width((ui.available_width() - 6.0).max(80.0));
                            ui.label(strong("Sync across phone, browser and desktop", 13.5, c_text()));
                            ui.add_space(1.0);
                            ui.label(label(
                                "Optional. Sign in with Google to share your plan, focus history and daily total across phone, browser and desktop.",
                                12.0,
                                c_muted(),
                            ));
                        });
                    });
                    if !self.account.error.is_empty() {
                        ui.add_space(6.0);
                        ui.label(label(&self.account.error, 11.5, RED));
                    }
                    ui.add_space(8.0);
                    if self.account.signing_in {
                        ui.horizontal_wrapped(|ui| {
                            if widgets::ghost(ui, "Open browser again").clicked() {
                                do_reopen_browser = true;
                            }
                            if widgets::ghost(ui, "Cancel").clicked() {
                                do_cancel_sign_in = true;
                            }
                        });
                        ui.add_space(4.0);
                        ui.label(label(
                            "Finish signing in in the browser tab that opened. It comes back here on its own.",
                            11.0,
                            c_dim(),
                        ));
                    } else {
                        if widgets::ghost(ui, "Sign in with Google").clicked() {
                            do_sign_in = true;
                        }
                        ui.add_space(4.0);
                        ui.label(label(
                            "Everything stays on this machine unless you sign in.",
                            11.0,
                            c_dim(),
                        ));
                    }
                }
            });
            ui.add_space(CARD_GAP);

            // ----- AI provider
            widgets::card(ui, |ui| {
                section_head(ui, "Plan with AI", "AI provider");
                let cfg = crate::ai::load_config();
                let ready = ai_config_problem(&cfg).is_empty();
                let setup_label = if ready { "Manage key" } else { "Set up AI" };
                setting_row_w(
                    ui,
                    "spark",
                    "Bring your own key",
                    "Bring your own key to draft a day plan. The key stays on this device and is sent only to the provider you choose.",
                    VIOLET,
                    104.0,
                    |ui| {
                        if widgets::ghost(ui, setup_label).clicked() {
                            do_ai_setup = true;
                        }
                    },
                );
                row_rule(ui);
                let status = if ready {
                    format!("{} - {}", ai_provider(&cfg.provider).name, cfg.model)
                } else {
                    "Not configured".to_string()
                };
                ui.horizontal(|ui| {
                    ui.label(label("Status", 11.5, c_dim()));
                    widgets::right(ui, |ui| {
                        ui.label(strong(&status, 13.0, if ready { c_accent() } else { c_text() }));
                    });
                });
            });
            ui.add_space(CARD_GAP);

            // ----- Desktop behaviour
            widgets::card(ui, |ui| {
                section_head(ui, "System", "Desktop behaviour");
                if toggle_row(
                    ui,
                    "grid",
                    "Mini widget",
                    "A compact always-on-top card for today's progress, streak and what's next. Tray menu or Ctrl+Shift+M also toggles it.",
                    self.mini.open,
                    c_accent(),
                ) {
                    let on = !self.mini.open;
                    self.set_mini(on);
                }
                row_rule(ui);
                if toggle_row(
                    ui,
                    "focus",
                    "Immersive stage",
                    "Focus sessions take over the whole window with a giant clock.",
                    self.st.settings.immersive,
                    c_accent(),
                ) {
                    self.st.settings.immersive = !self.st.settings.immersive;
                    self.save();
                }
                row_rule(ui);
                if toggle_row(
                    ui,
                    "grid",
                    "Auto full screen",
                    "Enter full screen when a focus session starts, leave it on breaks.",
                    self.st.settings.auto_fullscreen,
                    c_accent(),
                ) {
                    self.st.settings.auto_fullscreen = !self.st.settings.auto_fullscreen;
                    self.save();
                }
                row_rule(ui);
                let auto_start = crate::guard::autostart_enabled();
                if toggle_row(
                    ui,
                    "bolt",
                    "Start with Windows",
                    "Open Lockin quietly when you sign in, so the guard is up from the first minute.",
                    auto_start,
                    c_accent(),
                ) {
                    let ok = crate::guard::set_autostart(!auto_start);
                    if ok {
                        self.toast(if !auto_start {
                            "Lockin starts with Windows."
                        } else {
                            "Start with Windows turned off."
                        });
                    } else {
                        self.toast("Couldn't update the startup entry.");
                    }
                }
                row_rule(ui);
                if toggle_row(
                    ui,
                    "sun",
                    "Chimes",
                    "Soft tones when a round starts, a break begins or a session completes.",
                    self.st.settings.sound,
                    c_accent(),
                ) {
                    self.st.settings.sound = !self.st.settings.sound;
                    self.save();
                }
                row_rule(ui);
                setting_row_w(
                    ui,
                    "spark",
                    "Chime voice",
                    "Which voice sounds when a round starts or ends.",
                    TEAL,
                    176.0,
                    |ui| {
                        for (v, l) in [("bell", "Bell"), ("soft", "Soft"), ("pulse", "Pulse")] {
                            if widgets::small_chip(ui, l, self.st.settings.alarm_tone == v).clicked() {
                                self.st.settings.alarm_tone = v.to_string();
                                self.save();
                                crate::audio::preview(crate::audio::Chime::from_name(v));
                            }
                        }
                    },
                );
                row_rule(ui);
                if toggle_row(
                    ui,
                    "target",
                    "Tactile taps",
                    "A barely-there tick under buttons, chips and drags.",
                    self.st.settings.tactile,
                    c_accent(),
                ) {
                    self.st.settings.tactile = !self.st.settings.tactile;
                    self.save();
                }
                row_rule(ui);
                if toggle_row(
                    ui,
                    "flag",
                    "Desktop notifications",
                    "A system notification for session ends, breaks and plan blocks.",
                    self.st.settings.notify,
                    c_accent(),
                ) {
                    self.st.settings.notify = !self.st.settings.notify;
                    self.save();
                }
                ui.add_space(4.0);
                widgets::hline(ui);
                setting_row_w(
                    ui,
                    "calendar",
                    "Week starts on",
                    "The first day of the week on Progress and in the plan.",
                    BLUE,
                    156.0,
                    |ui| {
                        for (v, l) in [(1u8, "Monday"), (0u8, "Sunday")] {
                            if widgets::small_chip(ui, l, self.st.settings.week_start == v).clicked() {
                                self.st.settings.week_start = v;
                                self.save();
                            }
                        }
                    },
                );
                row_rule(ui);
                setting_row_w(
                    ui,
                    "clock",
                    "Heads-up before a block",
                    "A nudge before a scheduled block starts.",
                    c_accent(),
                    76.0,
                    |ui| {
                        ui.label(strong(
                            &if self.st.settings.remind_before <= 0 {
                                "Off".to_string()
                            } else {
                                format!("{} min", self.st.settings.remind_before)
                            },
                            12.5,
                            c_accent(),
                        ));
                    },
                );
                let mut rem_f = self.st.settings.remind_before as f32;
                widgets::slider(ui, &mut rem_f, 0.0, 30.0, 5.0);
                let rem = (rem_f.round() as i64).clamp(0, 30);
                if rem != self.st.settings.remind_before {
                    self.st.settings.remind_before = rem;
                    self.save();
                }
                ui.horizontal(|ui| {
                    ui.label(label("Off", 11.0, c_dim()));
                    widgets::right(ui, |ui| {
                        ui.label(label("30 min", 11.0, c_dim()));
                    });
                });
            });
            ui.add_space(CARD_GAP);

            // ----- Shortcuts & tips
            widgets::card(ui, |ui| {
                section_head(ui, "Handy", "Shortcuts & tips");
                let shortcuts: [(&str, &str); 11] = [
                    ("Ctrl+Shift+F", "Show Lockin and start focus"),
                    ("Ctrl+Shift+L", "Bring Lockin back from the tray"),
                    ("Ctrl+Shift+M", "Show or hide the mini widget"),
                    ("Ctrl+K", "Command palette"),
                    ("1-6", "Jump between pages"),
                    ("Esc", "Close the open dialog"),
                    ("Enter", "Add the task, site or app in the field"),
                    ("Drag grid", "Paint a block with the active brush"),
                    ("Drag edges", "Resize a Plan block - drag middle to move"),
                    ("Click block", "Open the block editor"),
                    ("Close window", "Hides Lockin to the tray; quit from the tray menu"),
                ];
                widgets::hline(ui);
                for (i, (keys, desc)) in shortcuts.iter().enumerate() {
                    if i > 0 {
                        ui.add_space(7.0);
                    }
                    shortcut_cell(ui, keys, desc);
                }
            });
            ui.add_space(CARD_GAP);

            // ----- Data
            widgets::card(ui, |ui| {
                section_head(ui, "Data", "Your record");
                ui.label(label(
                    "Sessions, plan, sites and settings live in one local file. Move them to another machine or keep a copy before resetting.",
                    12.0,
                    c_muted(),
                ));
                ui.add_space(4.0);
                ui.horizontal_wrapped(|ui| {
                    if widgets::ghost(ui, "Export backup").clicked() {
                        do_backup = true;
                    }
                    if widgets::ghost(ui, "Copy JSON").clicked() {
                        do_copy = true;
                    }
                    if widgets::ghost(ui, "Import backup").clicked() {
                        do_import = true;
                    }
                    if !self.confirm_reset {
                        if widgets::danger(ui, "Reset everything").clicked() {
                            self.confirm_reset = true;
                            self.settings_msg.clear();
                        }
                    }
                });
                if self.confirm_reset {
                    ui.add_space(6.0);
                    Frame::new()
                        .fill(alpha(RED, 14))
                        .stroke(Stroke::new(1.0, alpha(RED, 70)))
                        .corner_radius(CornerRadius::same(10))
                        .inner_margin(Margin::same(12))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.label(label(
                                "This erases sessions, plan, sites, apps and settings on this machine. It cannot be undone.",
                                12.0,
                                c_text(),
                            ));
                            ui.add_space(4.0);
                            ui.horizontal(|ui| {
                                if widgets::danger(ui, "Yes, reset everything").clicked() {
                                    do_reset = true;
                                }
                                if widgets::ghost(ui, "Cancel").clicked() {
                                    self.confirm_reset = false;
                                }
                            });
                        });
                }
                if !self.settings_msg.is_empty() {
                    ui.add_space(6.0);
                    ui.label(label(&self.settings_msg, 11.5, c_accent()));
                }
                ui.add_space(6.0);
                note_box(ui, "download", &format!("Backup folder: {}", store::data_dir().display()));
            });
            ui.add_space(CARD_GAP);

            // ----- About
            widgets::card(ui, |ui| {
                ui.horizontal(|ui| {
                    let (rect, _) = ui.allocate_exact_size(Vec2::splat(50.0), egui::Sense::hover());
                    let p = ui.painter();
                    p.rect_filled(rect, CornerRadius::same(14), c_panel3());
                    p.rect_stroke(
                        rect,
                        CornerRadius::same(14),
                        Stroke::new(1.0, c_border()),
                        egui::StrokeKind::Inside,
                    );
                    let c = rect.center();
                    widgets::ring(p, c, 15.5, 4.2, 0.72, c_accent());
                    p.circle_filled(c, 4.0, c_accent());
                    ui.vertical(|ui| {
                        ui.spacing_mut().item_spacing.y = 2.0;
                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 8.0;
                            ui.label(strong("Lockin", 19.0, c_text()));
                            widgets::badge(
                                ui,
                                &format!("v{}", env!("CARGO_PKG_VERSION")),
                                c_accent(),
                            );
                        });
                        ui.label(label("Windows native desktop", 11.5, c_muted()));
                    });
                });
                ui.add_space(8.0);
                ui.label(label(
                    "A focus clock that locks in the web. The same rule engine as the Lockin PWA, extension and Android app - now in a native Rust shell.",
                    12.0,
                    c_muted(),
                ));
                ui.add_space(6.0);
                ui.horizontal_wrapped(|ui| {
                    ui.spacing_mut().item_spacing = Vec2::new(14.0, 4.0);
                    meta_item(ui, "bolt", "Native Rust desktop");
                    meta_item(ui, "lock", "Local-first");
                    meta_item(ui, "globe", "Optional Google sync");
                });
                ui.add_space(2.0);
                ui.label(label(
                    &format!(
                        "Core: shared Rust crate - {} schedules - {} sessions - {} sites",
                        self.st.schedules.len(),
                        self.st.sessions.len(),
                        self.st.sites.len()
                    ),
                    11.0,
                    c_dim(),
                ));
                widgets::hline(ui);
                setting_row_w(
                    ui,
                    "book",
                    "Setup walkthrough",
                    "Name, aim, daily bar and a starter week - replay it anytime.",
                    c_accent(),
                    84.0,
                    |ui| {
                        if widgets::ghost(ui, "Replay").clicked() {
                            do_walkthrough = true;
                        }
                    },
                );
            });
            ui.add_space(10.0);
        });

        if go_blocking {
            self.go(View::Blocking);
        }
        if do_sign_in {
            self.account_sign_in();
        }
        if do_reopen_browser {
            self.account_reopen_browser();
        }
        if do_cancel_sign_in {
            self.account_cancel_sign_in();
        }
        if do_sign_out {
            self.account_sign_out();
        }
        if do_sync_now {
            self.account_sync_now();
        }
        if do_walkthrough {
            self.open_walkthrough();
        }
        if do_ai_setup {
            self.ai_state.open_setup();
        }
        if do_backup {
            match store::write_backup(&self.st) {
                Ok(p) => {
                    self.settings_msg = format!("Backup written to {}", p.display());
                    self.toast("Backup exported.");
                }
                Err(e) => {
                    self.settings_msg = format!("Could not write backup: {e}");
                }
            }
        }
        if do_copy {
            ui.ctx().copy_text(self.st.to_json_pretty());
            self.settings_msg = "State JSON copied to the clipboard.".into();
            self.toast("Copied JSON to clipboard.");
        }
        if do_import {
            let now = now_ms();
            match store::read_backup(now) {
                Ok(st) => {
                    self.st = st;
                    self.focus_tab = if matches!(self.st.ui.last_mode.as_str(), "timer" | "pomo" | "stop") {
                        self.st.ui.last_mode.clone()
                    } else {
                        "timer".into()
                    };
                    self.save();
                    self.settings_msg = "Backup imported and saved.".into();
                    self.toast("Backup imported.");
                }
                Err(e) => {
                    self.settings_msg = e;
                }
            }
        }
        if do_reset {
            let now = now_ms();
            let mut fresh = State::new(now);
            fresh.flags.onboarded = false;
            self.st = fresh;
            self.confirm_reset = false;
            self.onboard_open = true;
            self.onboard_error.clear();
            self.focus_tab = "timer".into();
            self.label_input.clear();
            self.pick_tasks.clear();
            self.hold_start = None;
            self.brush_id = None;
            self.edit = None;
            self.show_activity = false;
            self.save();
            self.settings_msg = "Everything was reset.".into();
            self.toast("Reset complete.");
        }
    }
}

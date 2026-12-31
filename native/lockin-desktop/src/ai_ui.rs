//! AI setup and "Plan with AI" dialogs. Network work runs on worker threads
//! so the egui frame loop never blocks; results come back over a channel.

use std::sync::mpsc::{self, Receiver};
use std::thread;

use eframe::egui::{self, Align2, Color32, CornerRadius, Frame, Margin, RichText, Stroke, TextEdit, Ui, Vec2};
use lockin_core::*;

use crate::ai;
use crate::app::App;
use crate::theme::*;
use crate::widgets;

const MONTHS: [&str; 12] = [
    "January", "February", "March", "April", "May", "June", "July", "August",
    "September", "October", "November", "December",
];
const DAY_ORDER: [u8; 7] = [1, 2, 3, 4, 5, 6, 0]; // Mon .. Sun
const WEEKDAY_LABELS: [&str; 7] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

pub struct AiUiState {
    pub show_setup: bool,
    pub show_plan: bool,
    // Setup config/draft
    pub setup_cfg: AiConfig,
    pub setup_msg: String,
    pub setup_bad: bool,
    pub setup_busy: bool,
    pub setup_models: Vec<String>,
    fetch_tx: u64,
    fetch_rx: Option<Receiver<(u64, Result<Vec<String>, String>)>>,
    // Plan modal
    pub plan_week: i64,
    pub day_idx: usize,
    pub description: String,
    pub weekdays: [bool; 7],
    pub raw: Vec<AiBlock>,
    pub fitted: Vec<AiBlock>,
    pub plan_busy: bool,
    pub plan_error: String,
    pub plan_note: String,
    pub show_config: bool,
    pub cfg: AiConfig,
    gen_tx: u64,
    gen_rx: Option<Receiver<(u64, Result<Vec<AiBlock>, String>)>>,
}

impl AiUiState {
    pub fn new() -> Self {
        let cfg = ai::load_config();
        Self {
            show_setup: false,
            show_plan: false,
            setup_cfg: cfg.clone(),
            setup_msg: String::new(),
            setup_bad: false,
            setup_busy: false,
            setup_models: Vec::new(),
            fetch_tx: 0,
            fetch_rx: None,
            plan_week: 0,
            day_idx: 0,
            description: String::new(),
            weekdays: [false; 7],
            raw: Vec::new(),
            fitted: Vec::new(),
            plan_busy: false,
            plan_error: String::new(),
            plan_note: String::new(),
            show_config: false,
            cfg,
            gen_tx: 0,
            gen_rx: None,
        }
    }

    pub fn open_setup(&mut self) {
        self.setup_cfg = ai::load_config();
        self.setup_msg.clear();
        self.setup_bad = false;
        self.setup_busy = false;
        self.setup_models.clear();
        self.show_setup = true;
    }

    pub fn open_plan(&mut self, plan_week: i64, week_start: u8) {
        use chrono::Datelike;
        let today = today_date();
        self.cfg = ai::load_config();
        self.setup_cfg = self.cfg.clone();
        self.setup_models.clear();
        self.setup_busy = false;
        self.setup_msg.clear();
        self.setup_bad = false;
        self.plan_week = plan_week;
        let dates = week_dates_for(plan_week, week_start);
        self.day_idx = dates.iter().position(|d| *d == today).unwrap_or(0);
        self.description.clear();
        self.weekdays = [false; 7];
        let wd = dates[self.day_idx].weekday().num_days_from_sunday() as usize;
        self.weekdays[wd] = true;
        self.raw.clear();
        self.fitted.clear();
        self.plan_busy = false;
        self.plan_error.clear();
        self.plan_note.clear();
        self.show_config = false;
        self.show_plan = true;
    }
}

/// Week dates matching the Plan grid (honours the user's week start).
pub fn week_dates_for(plan_week: i64, week_start: u8) -> Vec<chrono::NaiveDate> {
    let today = today_date();
    let ws = week_start_date(today, week_start);
    let week0 = ws + chrono::Duration::days(plan_week * 7);
    (0..7).map(|i| week0 + chrono::Duration::days(i)).collect()
}

fn modal_frame() -> Frame {
    Frame::new()
        .fill(CARD)
        .stroke(Stroke::new(1.0, BORDER_HI))
        .corner_radius(CornerRadius::same(18))
        .inner_margin(Margin::same(22))
        .shadow(egui::Shadow {
            offset: [0, 18],
            blur: 50,
            spread: 0,
            color: Color32::from_black_alpha(160),
        })
}

fn backdrop(ctx: &egui::Context, id: &str) {
    let screen = ctx.input(|i| i.viewport_rect());
    egui::Area::new(egui::Id::unique(id))
        .order(egui::Order::Middle)
        .fixed_pos(screen.min)
        .interactable(true)
        .show(ctx, |ui| {
            let (rect, _) = ui.allocate_exact_size(screen.size(), egui::Sense::click());
            ui.painter().rect_filled(rect, CornerRadius::ZERO, Color32::from_black_alpha(165));
        });
}

fn naive_ms(dt: chrono::NaiveDateTime) -> i64 {
    dt.and_local_timezone(chrono::Local)
        .single()
        .map(|d| d.timestamp_millis())
        .unwrap_or(0)
}

fn field_label(ui: &mut Ui, text: &str) {
    ui.label(label(text, 11.5, MUTED));
    ui.add_space(3.0);
}

fn password_input(ui: &mut Ui, value: &mut String, hint: &str) -> egui::Response {
    Frame::new()
        .fill(CARD_HI)
        .stroke(Stroke::new(1.0, BORDER))
        .corner_radius(CornerRadius::same(10))
        .inner_margin(Margin::symmetric(12, 9))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            ui.add(
                TextEdit::singleline(value)
                    .password(true)
                    .hint_text(RichText::new(hint).color(DIM))
                    .frame(Frame::NONE)
                    .desired_width(f32::INFINITY)
                    .text_color(TEXT),
            )
        })
        .inner
}

fn open_url(url: &str) {
    if url.is_empty() {
        return;
    }
    let _ = std::process::Command::new("cmd")
        .args(["/C", "start", "", url])
        .spawn();
}

/// Config block shared by the setup dialog and the Plan modal. Returns true
/// when the user picked a different provider (caller clears messages).
fn config_ui(
    ui: &mut Ui,
    cfg: &mut AiConfig,
    models: &[String],
    busy: bool,
    fetch: &mut bool,
    open_link: &mut String,
) {
    let bw = 76.0;
    let total = ui.available_width();
    let gap = 8.0;
    let provider_w = 232.0_f32.min((total * 0.4).max(160.0));
    let model_w = (total - provider_w - bw - gap * 2.0).max(130.0);
    ui.horizontal(|ui| {
        ui.allocate_ui(Vec2::new(provider_w, 60.0), |ui| {
            ui.set_width(provider_w);
            field_label(ui, "Provider");
            let before = cfg.provider.clone();
            egui::ComboBox::from_id_salt("ai-provider")
                .selected_text(ai_provider(&cfg.provider).name)
                .width(provider_w - 6.0)
                .show_ui(ui, |ui| {
                    for p in AI_PROVIDERS {
                        if ui.selectable_label(cfg.provider == p.id, p.name).clicked() {
                            cfg.provider = p.id.to_string();
                        }
                    }
                });
            if cfg.provider != before {
                let p = ai_provider(&cfg.provider);
                cfg.base_url = p.base_url.to_string();
                cfg.model = p.model.to_string();
            }
        });
        ui.add_space(gap);
        ui.allocate_ui(Vec2::new(model_w, 60.0), |ui| {
            ui.set_width(model_w);
            field_label(ui, "Model");
            widgets::text_input_sized(ui, &mut cfg.model, "model name", model_w);
        });
        ui.add_space(gap);
        ui.allocate_ui(Vec2::new(bw, 60.0), |ui| {
            ui.set_width(bw);
            ui.add_space(19.0);
            let btn = egui::Button::new(RichText::new(if busy { "..." } else { "Fetch" }).color(TEXT).size(12.0))
                .fill(CARD_HI)
                .stroke(Stroke::new(1.0, BORDER))
                .corner_radius(CornerRadius::same(10))
                .min_size(Vec2::new(bw, 35.0));
            if ui.add_enabled(!busy, btn).clicked() {
                *fetch = true;
            }
        });
    });
    ui.add_space(8.0);
    field_label(ui, "Endpoint");
    widgets::text_input(ui, &mut cfg.base_url, "https://…");
    ui.add_space(8.0);
    let p = ai_provider(&cfg.provider);
    ui.horizontal(|ui| {
        ui.label(label("API key", 11.5, MUTED));
        if !p.key_url.is_empty() {
            if ui.link(RichText::new("Get a key ->").color(LIME).size(11.5)).clicked() {
                *open_link = p.key_url.to_string();
            }
        }
    });
    ui.add_space(3.0);
    password_input(ui, &mut cfg.api_key, "Stored only on this machine");
    let hint = if !p.key_hint.is_empty() {
        p.key_hint
    } else if cfg.provider == "custom" {
        "Any OpenAI-compatible chat completions endpoint."
    } else {
        ""
    };
    if !hint.is_empty() {
        ui.add_space(4.0);
        ui.label(label(hint, 11.5, DIM));
    }
    if !models.is_empty() {
        ui.add_space(6.0);
        ui.label(label("Models", 11.0, DIM));
        egui::ComboBox::from_id_salt("ai-models")
            .selected_text(if cfg.model.is_empty() { "Pick a model" } else { cfg.model.as_str() })
            .width(ui.available_width())
            .show_ui(ui, |ui| {
                for m in models {
                    ui.selectable_value(&mut cfg.model, m.clone(), m);
                }
            });
    }
}

fn start_fetch(app: &mut App, ctx: &egui::Context) {
    let s = &mut app.ai_state;
    let cfg = s.setup_cfg.clean();
    let problem = ai_config_problem(&cfg);
    if !problem.is_empty() {
        s.setup_msg = problem;
        s.setup_bad = true;
        return;
    }
    s.fetch_tx += 1;
    let id = s.fetch_tx;
    s.setup_busy = true;
    s.setup_msg = "Fetching models…".into();
    s.setup_bad = false;
    let (tx, rx) = mpsc::channel();
    s.fetch_rx = Some(rx);
    let ctx = ctx.clone();
    thread::spawn(move || {
        let res = ai::list_models(&cfg);
        let _ = tx.send((id, res));
        ctx.request_repaint();
    });
}

fn poll_channels(app: &mut App) {
    let mut generated = false;
    let s = &mut app.ai_state;
    if let Some(rx) = &s.fetch_rx {
        if let Ok((id, res)) = rx.try_recv() {
            if id == s.fetch_tx {
                s.setup_busy = false;
                match res {
                    Ok(models) => {
                        let picked = prefer_model(&models, &s.setup_cfg.model, &s.setup_cfg.provider);
                        if !picked.is_empty() {
                            s.setup_cfg.model = picked;
                        }
                        s.setup_msg = format!(
                            "Found {} model{} — pick one from the list.",
                            models.len(),
                            if models.len() == 1 { "" } else { "s" }
                        );
                        s.setup_bad = false;
                        s.setup_models = models;
                    }
                    Err(e) => {
                        s.setup_msg = e;
                        s.setup_bad = true;
                    }
                }
            }
            s.fetch_rx = None;
        }
    }
    if let Some(rx) = &s.gen_rx {
        if let Ok((id, res)) = rx.try_recv() {
            if id == s.gen_tx {
                s.plan_busy = false;
                match res {
                    Ok(raw) => {
                        s.raw = raw;
                        s.plan_error.clear();
                        s.plan_note.clear();
                        generated = true;
                    }
                    Err(e) => {
                        s.plan_error = e;
                        s.raw.clear();
                        s.fitted.clear();
                    }
                }
            }
            s.gen_rx = None;
        }
    }
    if generated {
        refit(app);
    }
}

pub fn dialogs(app: &mut App, ctx: &egui::Context) {
    poll_channels(app);
    if app.ai_state.show_setup {
        setup_dialog(app, ctx);
    }
    if app.ai_state.show_plan {
        plan_dialog(app, ctx);
    }
}

fn setup_dialog(app: &mut App, ctx: &egui::Context) {
    backdrop(ctx, "ai-setup-backdrop");
    let mut open = app.ai_state.show_setup;
    let mut do_fetch = false;
    let mut do_save = false;
    let mut do_clear = false;
    let mut open_link = String::new();
    egui::Window::new("lockin-ai-setup")
        .title_bar(false)
        .open(&mut open)
        .collapsible(false)
        .resizable(false)
        .anchor(Align2::CENTER_CENTER, [0.0, 0.0])
        .frame(modal_frame())
        .show(ctx, |ui| {
            ui.set_width(560.0);
            ui.label(kicker("Bring your own key"));
            ui.label(strong("AI provider", 20.0, TEXT));
            ui.add_space(4.0);
            ui.label(label(
                "Connect a provider you already use (or a free key) and Lockin can draft a day plan in Plan > Plan with AI. Your key stays on this device and is sent only to the provider you choose.",
                12.0,
                MUTED,
            ));
            ui.add_space(12.0);
            config_ui(
                ui,
                &mut app.ai_state.setup_cfg,
                &app.ai_state.setup_models,
                app.ai_state.setup_busy,
                &mut do_fetch,
                &mut open_link,
            );
            if !app.ai_state.setup_msg.is_empty() {
                ui.add_space(8.0);
                let color = if app.ai_state.setup_bad { RED } else { LIME };
                ui.label(label(&app.ai_state.setup_msg, 12.0, color));
            }
            ui.add_space(14.0);
            ui.horizontal(|ui| {
                if widgets::ghost(ui, "Remove key").clicked() {
                    do_clear = true;
                }
                widgets::right(ui, |ui| {
                    if widgets::ghost(ui, "Close").clicked() {
                        app.ai_state.show_setup = false;
                    }
                    if widgets::primary(ui, "Save provider", true).clicked() {
                        do_save = true;
                    }
                });
            });
        });
    if !open {
        app.ai_state.show_setup = false;
    }
    if !open_link.is_empty() {
        open_url(&open_link);
    }
    if do_fetch {
        start_fetch(app, ctx);
    }
    if do_clear {
        app.ai_state.setup_cfg.api_key.clear();
        let cfg = app.ai_state.setup_cfg.clone();
        if let Ok(saved) = ai::save_config(&cfg) {
            app.ai_state.setup_cfg = saved;
            app.ai_state.cfg = app.ai_state.setup_cfg.clone();
        }
        app.ai_state.setup_msg = "Key removed from this device.".into();
        app.ai_state.setup_bad = false;
    }
    if do_save {
        let cfg = app.ai_state.setup_cfg.clean();
        let problem = ai_config_problem(&cfg);
        if !problem.is_empty() {
            app.ai_state.setup_msg = problem;
            app.ai_state.setup_bad = true;
        } else {
            match ai::save_config(&cfg) {
                Ok(saved) => {
                    app.ai_state.setup_cfg = saved.clone();
                    app.ai_state.cfg = saved;
                    app.ai_state.setup_msg = "Saved on this device.".into();
                    app.ai_state.setup_bad = false;
                    app.toast("AI provider saved");
                }
                Err(e) => {
                    app.ai_state.setup_msg = format!("Could not save: {e}");
                    app.ai_state.setup_bad = true;
                }
            }
        }
    }
    if ctx.input(|i| i.key_pressed(egui::Key::Escape)) {
        app.ai_state.show_setup = false;
    }
}

fn existing_on(st: &State, date: chrono::NaiveDate) -> Vec<AiBlock> {
    let start_dt = date.and_hms_opt(0, 0, 0).unwrap();
    let next = date + chrono::Duration::days(1);
    let end_dt = next.and_hms_opt(0, 0, 0).unwrap();
    let day_start = naive_ms(start_dt);
    let day_end = naive_ms(end_dt);
    let occs = occurrences_between(&st.schedules, start_dt, end_dt);
    let mut out = Vec::new();
    for occ in occs {
        if occ.end <= occ.start {
            continue;
        }
        let s = naive_ms(occ.start).max(day_start);
        let e = naive_ms(occ.end).min(day_end);
        if e <= s {
            continue;
        }
        out.push(AiBlock {
            name: occ.name,
            kind: occ.kind,
            start: (s - day_start) / 60_000,
            end: (e - day_start) / 60_000,
        });
    }
    out.sort_by_key(|b| b.start);
    out
}

fn day_label(d: chrono::NaiveDate) -> String {
    use chrono::Datelike;
    format!("{} {} {}", d.format("%A"), d.day(), MONTHS[d.month0() as usize])
}

fn refit(app: &mut App) {
    let dates = week_dates_for(app.ai_state.plan_week, app.st.settings.week_start);
    let d = dates[app.ai_state.day_idx];
    let busy = existing_on(&app.st, d);
    let fitted = fit_blocks_to_gaps(&app.ai_state.raw, &busy);
    if fitted.is_empty() && !app.ai_state.raw.is_empty() {
        app.ai_state.plan_note = format!(
            "No free time for those blocks on {}. Try a shorter ask or clear some blocks first.",
            day_label(d)
        );
    } else {
        app.ai_state.plan_note.clear();
    }
    app.ai_state.fitted = fitted;
}

fn start_generate(app: &mut App, ctx: &egui::Context) {
    use chrono::Timelike;
    let dates = week_dates_for(app.ai_state.plan_week, app.st.settings.week_start);
    let day = dates[app.ai_state.day_idx];
    let label = day_label(day);
    let dkey = day.format("%Y-%m-%d").to_string();
    let now_label = if day == today_date() {
        let now = chrono::Local::now().time();
        format!("{:02}:{:02}", now.hour(), now.minute())
    } else {
        String::new()
    };
    let ctx_prompt = PlanPromptCtx {
        day_label: label,
        date: dkey,
        now_label,
        description: app.ai_state.description.trim().to_string(),
        existing: existing_on(&app.st, day),
        activities: Vec::new(),
        minimums: None,
    };
    let prompt = build_plan_prompt(&ctx_prompt);
    let cfg = app.ai_state.cfg.clean();
    app.ai_state.plan_busy = true;
    app.ai_state.plan_error.clear();
    app.ai_state.plan_note.clear();
    app.ai_state.raw.clear();
    app.ai_state.fitted.clear();
    app.ai_state.gen_tx += 1;
    let id = app.ai_state.gen_tx;
    let (tx, rx) = mpsc::channel();
    app.ai_state.gen_rx = Some(rx);
    let ctx = ctx.clone();
    thread::spawn(move || {
        let res = ai::request_plan(&cfg, &prompt);
        let _ = tx.send((id, res));
        ctx.request_repaint();
    });
}

fn apply_plan(app: &mut App) {
    use chrono::Datelike;
    let dates = week_dates_for(app.ai_state.plan_week, app.st.settings.week_start);
    let raw = app.ai_state.raw.clone();
    let mut added = 0usize;
    let now = now_ms();
    for (i, d) in dates.iter().enumerate() {
        let wd = d.weekday().num_days_from_sunday() as u8;
        let selected = app.ai_state.weekdays.iter().enumerate().any(|(idx, on)| {
            *on && DAY_ORDER[idx] == wd
        });
        if !selected {
            continue;
        }
        let busy = existing_on(&app.st, *d);
        let fitted = fit_blocks_to_gaps(&raw, &busy);
        for b in &fitted {
            let s = Schedule {
                id: String::new(),
                name: b.name.clone(),
                start: to_hm(b.start),
                end: to_hm(b.end),
                days: vec![wd],
                enabled: true,
                alarm: true,
                end_alert: false,
                remind: 5,
                date: None,
                kind: kind_of(&b.kind).to_string(),
                created_at: now,
                lock: "off".into(),
            };
            if app.st.add_schedule(s, now).is_some() {
                added += 1;
            }
        }
        let _ = i;
    }
    if added == 0 {
        app.ai_state.plan_error =
            "No free time for those blocks on the selected days. Pick another day or clear some blocks first.".into();
    } else {
        app.ai_state.show_plan = false;
        app.save();
        app.toast(format!(
            "{} block{} added to the week",
            added,
            if added == 1 { "" } else { "s" }
        ));
    }
}

fn plan_dialog(app: &mut App, ctx: &egui::Context) {
    backdrop(ctx, "ai-plan-backdrop");
    let dates = week_dates_for(app.ai_state.plan_week, app.st.settings.week_start);
    let mut open = app.ai_state.show_plan;
    let mut do_fetch = false;
    let mut do_generate = false;
    let mut do_apply = false;
    let mut open_link = String::new();
    let mut day_changed = false;
    let ctrl_enter = ctx.input(|i| i.modifiers.ctrl && i.key_pressed(egui::Key::Enter));
    egui::Window::new("lockin-ai-plan")
        .title_bar(false)
        .open(&mut open)
        .collapsible(false)
        .resizable(false)
        .anchor(Align2::CENTER_CENTER, [0.0, 0.0])
        .frame(modal_frame())
        .show(ctx, |ui| {
            ui.set_width(620.0);
            ui.label(kicker("Bring your own key"));
            ui.label(strong("Plan with AI", 20.0, TEXT));
            ui.add_space(8.0);

            ui.label(label("Day to plan", 11.5, MUTED));
            ui.add_space(3.0);
            let day_text = day_label(dates[app.ai_state.day_idx]);
            egui::ComboBox::from_id_salt("ai-plan-day")
                .selected_text(day_text)
                .width(ui.available_width())
                .show_ui(ui, |ui| {
                    for (i, d) in dates.iter().enumerate() {
                        if ui
                            .selectable_label(app.ai_state.day_idx == i, day_label(*d))
                            .clicked()
                            && app.ai_state.day_idx != i
                        {
                            app.ai_state.day_idx = i;
                            day_changed = true;
                        }
                    }
                });
            ui.add_space(8.0);
            ui.label(label("What should this day look like?", 11.5, MUTED));
            ui.add_space(3.0);
            Frame::new()
                .fill(CARD_HI)
                .stroke(Stroke::new(1.0, BORDER))
                .corner_radius(CornerRadius::same(10))
                .inner_margin(Margin::symmetric(12, 9))
                .show(ui, |ui| {
                    ui.set_width(ui.available_width());
                    let resp = ui.add(
                        TextEdit::multiline(&mut app.ai_state.description)
                            .hint_text(RichText::new("e.g. Plan my day around coaching 5–7pm. Four hours of physics, a real lunch break, and asleep by 11.").color(DIM))
                            .frame(Frame::NONE)
                            .desired_width(f32::INFINITY)
                            .desired_rows(4)
                            .text_color(TEXT),
                    );
                    if resp.changed() && app.ai_state.description.chars().count() > 700 {
                        let trimmed: String = app.ai_state.description.chars().take(700).collect();
                        app.ai_state.description = trimmed;
                    }
                });
            ui.add_space(8.0);
            ui.horizontal(|ui| {
                ui.label(label("Add to", 11.5, MUTED));
                for (i, wd) in DAY_ORDER.iter().enumerate() {
                    let idx = *wd as usize;
                    let on = app.ai_state.weekdays[idx];
                    if widgets::small_chip(ui, WEEKDAY_LABELS[i], on).clicked() {
                        app.ai_state.weekdays[idx] = !on;
                    }
                }
            });
            ui.add_space(8.0);
            if ui
                .selectable_label(
                    app.ai_state.show_config,
                    RichText::new(if app.ai_state.show_config { "- Provider & key" } else { "+ Provider & key" }).color(MUTED).size(12.0),
                )
                .clicked()
            {
                app.ai_state.show_config = !app.ai_state.show_config;
            }
            if app.ai_state.show_config {
                ui.add_space(6.0);
                config_ui(
                    ui,
                    &mut app.ai_state.setup_cfg,
                    &app.ai_state.setup_models,
                    app.ai_state.setup_busy,
                    &mut do_fetch,
                    &mut open_link,
                );
            }
            if !app.ai_state.plan_error.is_empty() {
                ui.add_space(8.0);
                ui.label(label(&app.ai_state.plan_error, 12.0, RED));
            }
            if !app.ai_state.plan_note.is_empty() {
                ui.add_space(8.0);
                ui.label(label(&app.ai_state.plan_note, 12.0, RED));
            }
            if !app.ai_state.fitted.is_empty() {
                ui.add_space(10.0);
                Frame::new()
                    .fill(alpha(TEXT, 6))
                    .stroke(Stroke::new(1.0, BORDER))
                    .corner_radius(CornerRadius::same(12))
                    .inner_margin(Margin::same(12))
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        let day = dates[app.ai_state.day_idx];
                        let fitted_here = fit_blocks_to_gaps(
                            &app.ai_state.raw,
                            &existing_on(&app.st, day),
                        );
                        let changed = fitted_here.len() != app.ai_state.raw.len();
                        ui.label(label(
                            &format!(
                                "Drafted for {}.{} Review it, then add to your week.",
                                day_label(day),
                                if changed { " Fitted around your existing blocks." } else { "" }
                            ),
                            12.0,
                            LIME,
                        ));
                        ui.add_space(6.0);
                        ui.horizontal(|ui| {
                            ui.label(label("Proposed plan", 11.0, DIM));
                            widgets::right(ui, |ui| {
                                ui.label(label(&format!("{} blocks", app.ai_state.fitted.len()), 11.0, DIM));
                            });
                        });
                        for b in &app.ai_state.fitted {
                            ui.horizontal(|ui| {
                                ui.label(strong(&format!("{}–{}", to_hm(b.start), to_hm(b.end)), 12.0, TEXT));
                                ui.add_space(6.0);
                                ui.label(label(&b.name, 12.0, TEXT));
                                widgets::right(ui, |ui| {
                                    ui.label(label(&b.kind, 11.0, crate::theme::kind_color(&b.kind)));
                                });
                            });
                        }
                    });
            }
            ui.add_space(14.0);
            ui.horizontal(|ui| {
                if widgets::ghost(ui, "Cancel").clicked() {
                    app.ai_state.show_plan = false;
                }
                widgets::right(ui, |ui| {
                    let gen_label = if app.ai_state.plan_busy { "Planning…" } else { "Generate plan" };
                    if widgets::primary(ui, gen_label, !app.ai_state.plan_busy).clicked() {
                        do_generate = true;
                    }
                    let apply_label = if app.ai_state.fitted.is_empty() {
                        "Add blocks".to_string()
                    } else {
                        let days = app.ai_state.weekdays.iter().filter(|v| **v).count();
                        format!("Add {} blocks → {} days", app.ai_state.fitted.len(), days)
                    };
                    let can_apply = !app.ai_state.fitted.is_empty() && app.ai_state.weekdays.iter().any(|v| *v);
                    if widgets::primary(ui, &apply_label, can_apply).clicked() {
                        do_apply = true;
                    }
                });
            });
        });
    if !open {
        app.ai_state.show_plan = false;
    }
    if !open_link.is_empty() {
        open_url(&open_link);
    }
    if day_changed {
        refit(app);
    }
    if do_fetch {
        start_fetch(app, ctx);
    }
    if ctrl_enter && !app.ai_state.plan_busy {
        do_generate = true;
    }
    if do_generate {
        let cfg = app.ai_state.setup_cfg.clean();
        let problem = ai_config_problem(&cfg);
        if !problem.is_empty() {
            app.ai_state.show_config = true;
            app.ai_state.plan_error = problem;
        } else if app.ai_state.description.trim().is_empty() {
            app.ai_state.plan_error = "Describe the day you want first.".into();
        } else if !app.ai_state.weekdays.iter().any(|v| *v) {
            app.ai_state.plan_error = "Pick at least one day to add the plan to.".into();
        } else {
            if let Err(e) = ai::save_config(&cfg) {
                eprintln!("[lockin] could not save AI config: {e}");
            }
            app.ai_state.setup_cfg = cfg.clone();
            app.ai_state.cfg = cfg;
            start_generate(app, ctx);
        }
    }
    if do_apply {
        let dates = week_dates_for(app.ai_state.plan_week, app.st.settings.week_start);
        let d = dates[app.ai_state.day_idx];
        let fitted = fit_blocks_to_gaps(&app.ai_state.raw, &existing_on(&app.st, d));
        app.ai_state.fitted = fitted;
        apply_plan(app);
    }
    if ctx.input(|i| i.key_pressed(egui::Key::Escape)) {
        app.ai_state.show_plan = false;
    }
}

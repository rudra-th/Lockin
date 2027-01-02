//! Blocking: the site list, app watchdog, and the guard status board.

use std::f32::consts::TAU;

use eframe::egui::{
    self, Color32, CornerRadius, Frame, Margin, Sense, Stroke, Ui, Vec2,
};
use lockin_core::*;

use crate::app::App;
use crate::theme::*;
use crate::widgets;

fn site_accent(index: usize) -> Color32 {
    let accents = [c_accent(), BLUE, VIOLET, TEAL, AMBER];
    accents[index % accents.len()]
}

/// Small articulated row container: subtle fill and hairline border, no shadow.
/// A `tint` shifts the fill and border toward the row's state colour.
fn row_frame(ui: &mut Ui, tint: Option<Color32>, add: impl FnOnce(&mut Ui)) {
    let (fill, stroke) = match tint {
        Some(c) => (alpha(c, 10), alpha(c, 52)),
        None => (alpha(Color32::WHITE, 6), alpha(c_border(), 190)),
    };
    Frame::new()
        .fill(fill)
        .stroke(Stroke::new(1.0, stroke))
        .corner_radius(CornerRadius::same(12))
        .inner_margin(Margin::symmetric(10, 8))
        .show(ui, |ui| {
            ui.set_width(ui.available_width());
            add(ui);
        });
}

/// Compact remove control using the shared vector trash icon.
fn trash_button(ui: &mut Ui) -> egui::Response {
    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(26.0), Sense::click());
    let hov = widgets::anim_to(
        ui,
        resp.id.with("trash_h"),
        if resp.hovered() { 1.0 } else { 0.0 },
        0.13,
    );
    if resp.hovered() {
        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
    }
    let p = ui.painter();
    if hov > 0.01 {
        p.rect_filled(rect, CornerRadius::same(8), alpha(RED, (28.0 * hov) as u8));
    }
    widgets::paint_icon(p, "trash", rect.center(), 14.5, mix(c_dim(), RED, hov));
    resp
}

/// Tiny inline icon + label used in meta rows, with an optional coloured tail.
fn meta_item_full(ui: &mut Ui, icon_name: &str, text: &str, suffix: Option<(&str, Color32)>) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 5.0;
        let (rect, _) = ui.allocate_exact_size(Vec2::splat(15.0), Sense::hover());
        widgets::paint_icon(ui.painter(), icon_name, rect.center(), 14.0, c_dim());
        if !text.is_empty() {
            ui.label(label(text, 11.5, c_dim()));
        }
        if let Some((tail, color)) = suffix {
            ui.label(strong(tail, 11.5, color));
        }
    });
}

fn meta_item(ui: &mut Ui, icon_name: &str, text: &str) {
    meta_item_full(ui, icon_name, text, None);
}

/// A wrapped explanatory line with a leading icon.
fn note_row(ui: &mut Ui, icon_name: &str, accent: Color32, text: &str) {
    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = 7.0;
        ui.add_space(1.0);
        let (rect, _) = ui.allocate_exact_size(Vec2::splat(16.0), Sense::hover());
        widgets::paint_icon(ui.painter(), icon_name, rect.center(), 13.0, accent);
        ui.vertical(|ui| {
            ui.label(label(text, 11.0, c_dim()));
        });
    });
}

fn rule_row(ui: &mut Ui, icon_name: &str, accent: Color32, text: &str) {
    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = 8.0;
        ui.add_space(1.0);
        let (rect, _) = ui.allocate_exact_size(Vec2::new(18.0, 18.0), Sense::hover());
        widgets::paint_icon(ui.painter(), icon_name, rect.center(), 14.0, accent);
        ui.vertical(|ui| {
            ui.label(label(text, 12.0, c_muted()));
        });
    });
    ui.add_space(3.0);
}

fn empty_state(ui: &mut Ui, icon_name: &str, accent: Color32, title: &str, sub: &str) {
    ui.vertical_centered(|ui| {
        ui.add_space(10.0);
        let _ = widgets::tile(ui, icon_name, accent, 40.0);
        ui.add_space(6.0);
        ui.label(strong(title, 14.0, c_text()));
        ui.label(label(sub, 12.0, c_muted()));
        ui.add_space(10.0);
    });
}

/// Calm radar visual for the guard hero: thin concentric stroked rings and a
/// quiet sweep while live. No blurred halo — the core is a crisp disc.
fn paint_radar(ui: &mut Ui, active: bool, guard_on: bool) {
    let (rect, _) = ui.allocate_exact_size(Vec2::splat(184.0), Sense::hover());
    let p = ui.painter_at(rect);
    let c = rect.center();
    let accent = if guard_on { c_accent() } else { c_muted() };
    let outer_r = 86.0;

    let rings: [(f32, u8); 3] = [
        (outer_r, if active { 72 } else { 36 }),
        (64.0, if active { 56 } else { 28 }),
        (42.0, if active { 88 } else { 42 }),
    ];
    for (radius, a) in rings {
        let col = if guard_on {
            alpha(accent, a)
        } else {
            alpha(c_border_hi(), a.saturating_add(16))
        };
        p.circle_stroke(c, radius, Stroke::new(1.0, col));
    }

    if active {
        let t = widgets::time(ui);
        let ang = if reduced_motion() { 0.6 } else { (t * 1.15) % TAU };
        // Thin trailing wedge, kept translucent.
        let span = 0.85_f32;
        let mut pts = vec![c];
        for i in 0..=14 {
            let a = ang - span + span * (i as f32 / 14.0);
            pts.push(c + Vec2::new(a.cos(), a.sin()) * (outer_r - 1.0));
        }
        p.add(egui::Shape::convex_polygon(
            pts,
            alpha(c_accent(), 16),
            Stroke::NONE,
        ));
        let tip = c + Vec2::new(ang.cos(), ang.sin()) * (outer_r - 1.0);
        p.line_segment([c, tip], Stroke::new(1.25, alpha(c_accent(), 118)));
        // Single outward pulse ring.
        let wave = widgets::pulse(ui, 0.45);
        let pr = 48.0 + 34.0 * (1.0 - wave);
        p.circle_stroke(c, pr, Stroke::new(1.0, alpha(c_accent(), (wave * 64.0) as u8)));
        // One faint blip.
        let ba = ang - 0.55;
        let bp = c + Vec2::new(ba.cos(), ba.sin()) * 56.0;
        p.circle_filled(bp, 2.4, alpha(c_accent(), 175));
        if !reduced_motion() {
            ui.ctx()
                .request_repaint_after(std::time::Duration::from_millis(40));
        }
    }

    // Core disc with vector icon: a crisp dark rim gives it lift without glow.
    let core_r = 34.0;
    p.circle_filled(c, core_r + 4.0, alpha(Color32::BLACK, 70));
    p.circle_filled(c, core_r, if active { c_accent() } else { c_panel2() });
    let core_stroke = if active {
        alpha(c_accent2(), 200)
    } else if guard_on {
        alpha(c_accent(), 80)
    } else {
        c_border_hi()
    };
    p.circle_stroke(c, core_r, Stroke::new(1.0, core_stroke));
    if active {
        p.circle_stroke(c, core_r + 5.0, Stroke::new(1.0, alpha(c_accent(), 36)));
    }
    let icon = if active {
        "lock"
    } else if guard_on {
        "shield-check"
    } else {
        "shield"
    };
    let icon_col = if active {
        c_ink()
    } else if guard_on {
        c_accent()
    } else {
        c_muted()
    };
    widgets::paint_icon(&p, icon, c, 30.0, icon_col);
}

impl App {
    pub fn view_blocking(&mut self, ui: &mut Ui) {
        let now = now_ms();

        widgets::scroll(ui, |ui| {
            // ----- Derived guard state (cloned so UI closures stay borrow-free)
            let gs = self.guard_status.clone();
            let guard_on = self.st.settings.guard_on;
            let blackout = self.st.settings.blackout;
            let block_apps = self.st.settings.block_apps;
            let manual_until = self.st.manual_until;

            let now_dt = chrono::DateTime::from_timestamp_millis(now)
                .map(|d| d.with_timezone(&chrono::Local).naive_local())
                .unwrap_or_else(|| today_date().and_hms_opt(0, 0, 0).unwrap());
            let active_occ = occurrences_between(
                &self.st.schedules,
                now_dt,
                now_dt + chrono::Duration::minutes(1),
            )
            .into_iter()
            .next();
            let session_focus = self
                .st
                .session
                .as_ref()
                .filter(|s| s.phase == "focus" && s.paused_at == 0)
                .cloned();
            let manual = manual_until > now && session_focus.is_none() && active_occ.is_none();
            let state_active = guard_on && (session_focus.is_some() || manual || active_occ.is_some());
            let active = gs.as_ref().map(|g| g.active).unwrap_or(state_active);

            let (title, copy): (String, String) = if !guard_on {
                (
                    "Guard is off".into(),
                    "Turn the guard on and daily limits, plan blocks and the app watchdog come back online.".into(),
                )
            } else if let Some(sess) = &session_focus {
                let why = if sess.label.trim().is_empty() {
                    mode_name(&sess.mode).to_string()
                } else {
                    sess.label.clone()
                };
                (
                    if blackout { "Total blackout is on".into() } else { "Sites are locked".into() },
                    format!("Focus session running — {why}."),
                )
            } else if let Some(occ) = &active_occ {
                (
                    if blackout { "Total blackout is on".into() } else { "Sites are locked".into() },
                    format!("Plan block running — {}.", occ.name),
                )
            } else if manual {
                (
                    if blackout { "Total blackout is on".into() } else { "Sites are locked by you".into() },
                    format!(
                        "Manual lock lifts in {}.",
                        fmt_clock_secs(((manual_until - now) / 1000).max(0))
                    ),
                )
            } else if self.st.sites.is_empty() {
                (
                    "Standing by".into(),
                    "Add a site to the list and the guard starts watching it during focus and plan blocks.".into(),
                )
            } else {
                (
                    "Standing by".into(),
                    "Everything is set. The moment a focus session, a plan block or a manual lock starts, listed sites close.".into(),
                )
            };

            // Where the lock lifts (if it will on its own).
            let lifts: Option<i64> = if let Some(sess) = &session_focus {
                if sess.mode != "stop" && sess.planned_end > 0 {
                    Some(sess.planned_end)
                } else {
                    None
                }
            } else if let Some(occ) = &active_occ {
                occ.end
                    .and_local_timezone(chrono::Local)
                    .single()
                    .map(|d| d.timestamp_millis())
            } else if manual_until > now {
                Some(manual_until)
            } else {
                None
            };

            let mut sites: Vec<(String, Site)> = self
                .st
                .sites
                .iter()
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            // Newest first, matching the webview's site list.
            sites.sort_by(|a, b| {
                b.1.added_at
                    .cmp(&a.1.added_at)
                    .then_with(|| a.0.cmp(&b.0))
            });
            let apps: Vec<String> = self.st.apps.clone();

            let listed = sites.len();
            let spent = sites.iter().filter(|(_, s)| s.min > 0).count();
            let blocked_now = if let Some(g) = &gs {
                if g.active && g.enabled {
                    if g.blackout {
                        listed.max(1)
                    } else {
                        g.blocked.len() + g.limit_spent.len()
                    }
                } else {
                    0
                }
            } else if active {
                if blackout {
                    listed.max(1)
                } else {
                    sites.iter().filter(|(_, s)| s.on).count()
                }
            } else {
                0
            };
            let apps_n = apps.len();

            let mut toggle_guard = false;
            let mut toggle_blackout = false;
            let mut toggle_block_apps = false;
            let mut lift_manual = false;
            let mut manual_lock: Option<i64> = None;
            let mut add_site: Option<String> = None;
            let mut site_limit_edits: Vec<(String, i64)> = Vec::new();
            let mut site_block_click: Option<String> = None;
            let mut site_remove: Option<String> = None;
            let mut site_toggle: Option<String> = None;
            let mut add_app: Option<String> = None;
            let mut remove_app: Option<String> = None;
            let mut open_release = false;

            // ----- Page header + master guard switch
            widgets::page_header_full(
                ui,
                Some("Phone"),
                "Make the internet say no for you.",
                "One guard for this PC: listed sites close during focus and plan blocks, daily allowances are metered, and watched apps step away.",
            );

            widgets::panel(ui, R_MD, Margin::symmetric(16, 11), c_card(), |ui| {
                ui.horizontal(|ui| {
                    widgets::tile(
                        ui,
                        if guard_on { "shield-check" } else { "shield" },
                        if guard_on { c_accent() } else { c_muted() },
                        30.0,
                    );
                    ui.vertical(|ui| {
                        ui.horizontal(|ui| {
                            ui.label(strong("Guard", 13.5, c_text()));
                            widgets::badge(
                                ui,
                                if guard_on { "On" } else { "Off" },
                                if guard_on { c_accent() } else { c_muted() },
                            );
                        });
                        ui.label(label(
                            if guard_on {
                                "Sites close on focus sessions, plan blocks and manual locks."
                            } else {
                                "Blocking is disabled across the system."
                            },
                            11.5,
                            c_muted(),
                        ));
                    });
                    widgets::right(ui, |ui| {
                        if widgets::switch(ui, guard_on, c_accent()).clicked() {
                            toggle_guard = true;
                        }
                    });
                });
            });

            ui.add_space(12.0);

            // ----- Guard hero
            let guard_glow = if active {
                0.8
            } else if guard_on {
                0.25
            } else {
                0.0
            };
            widgets::glow_card(
                ui,
                if active { c_accent() } else { c_muted() },
                guard_glow,
                |ui| {
                    ui.vertical_centered(|ui| {
                        paint_radar(ui, active, guard_on);
                    });
                    ui.add_space(4.0);
                    {
                        {
                            ui.horizontal(|ui| {
                                ui.spacing_mut().item_spacing.x = 7.0;
                                widgets::live_dot(ui, if active { c_accent() } else { c_dim() }, active);
                                ui.label(kicker("System-wide guard"));
                                widgets::badge(
                                    ui,
                                    if !guard_on {
                                        "Off"
                                    } else if active {
                                        "Active"
                                    } else {
                                        "Standby"
                                    },
                                    if !guard_on {
                                        c_dim()
                                    } else if active {
                                        c_accent()
                                    } else {
                                        c_muted()
                                    },
                                );
                            });
                            ui.add_space(2.0);
                            ui.label(strong(
                                &title,
                                26.0,
                                if guard_on { c_text() } else { c_muted() },
                            ));
                            ui.add_space(2.0);
                            ui.label(label(&copy, 13.0, c_muted()));

                            if let Some(end_ms) = lifts {
                                ui.add_space(6.0);
                                let secs = ((end_ms - now) / 1000).max(0);
                                ui.horizontal(|ui| {
                                    ui.spacing_mut().item_spacing.x = 7.0;
                                    widgets::badge(ui, "Lifts in", c_accent());
                                    ui.label(num(&fmt_clock_secs(secs), 13.0, c_accent()));
                                });
                            } else if active
                                && session_focus
                                    .as_ref()
                                    .map(|s| s.mode == "stop")
                                    .unwrap_or(false)
                            {
                                ui.add_space(6.0);
                                ui.label(label("Lifts when you end the session", 12.0, c_muted()));
                            }

                            ui.add_space(10.0);
                            ui.horizontal_wrapped(|ui| {
                                ui.spacing_mut().item_spacing = Vec2::new(8.0, 6.0);
                                if widgets::primary(ui, "Lock everything · 25m", true).clicked() {
                                    manual_lock = Some(25);
                                }
                                if widgets::ghost(ui, "45m").clicked() {
                                    manual_lock = Some(45);
                                }
                                if widgets::ghost(ui, "90m").clicked() {
                                    manual_lock = Some(90);
                                }
                                if manual_until > now
                                    && widgets::ghost(ui, "Lift manual lock").clicked()
                                {
                                    lift_manual = true;
                                }
                            });

                            ui.add_space(10.0);
                            widgets::hline(ui);
                            ui.horizontal_wrapped(|ui| {
                                ui.spacing_mut().item_spacing = Vec2::new(16.0, 4.0);
                                if let Some(g) = &gs {
                                    let proxy_text = format!("Local proxy 127.0.0.1:{}", g.port);
                                    if g.enabled {
                                        meta_item(ui, "globe", &proxy_text);
                                        meta_item_full(
                                            ui,
                                            "bolt",
                                            "PAC auto-config",
                                            Some((
                                                if g.proxy_set { "active" } else { "idle" },
                                                if g.proxy_set { c_accent() } else { c_muted() },
                                            )),
                                        );
                                    } else {
                                        meta_item_full(
                                            ui,
                                            "globe",
                                            &proxy_text,
                                            Some(("guard off", c_muted())),
                                        );
                                        meta_item_full(
                                            ui,
                                            "bolt",
                                            "PAC auto-config",
                                            Some(("idle", c_dim())),
                                        );
                                    }
                                } else {
                                    meta_item(ui, "globe", "Local proxy starting…");
                                }
                                meta_item(ui, "clock", "Resets at local midnight");
                            });
                        }
                    }
                },
            );

            ui.add_space(12.0);

            // ----- Stats row
            let avail = ui.available_width();
            let gap = 16.0;
            let stats: [(&str, String, &str, Color32, &str); 4] = [
                ("Sites listed", format!("{listed}"), "on the close list", c_accent(), "globe"),
                ("Apps watched", format!("{apps_n}"), "process watchdog", VIOLET, "app"),
                ("Limits set", format!("{spent}"), "daily allowances", BLUE, "clock"),
                (
                    "Blocked now",
                    format!("{blocked_now}"),
                    if blocked_now > 0 {
                        "guard is closing sites"
                    } else {
                        "nothing blocked"
                    },
                    if blocked_now > 0 { AMBER } else { c_muted() },
                    "shield-check",
                ),
            ];
            widgets::card(ui, |ui| {
                ui.label(kicker("At a glance"));
                ui.add_space(4.0);
                for (i, s) in stats.iter().enumerate() {
                    if i > 0 {
                        ui.add_space(6.0);
                        widgets::hline(ui);
                        ui.add_space(6.0);
                    }
                    ui.horizontal(|ui| {
                        ui.spacing_mut().item_spacing.x = 12.0;
                        widgets::tile(ui, s.4, s.3, 34.0);
                        ui.vertical(|ui| {
                            ui.spacing_mut().item_spacing.y = 1.0;
                            ui.horizontal(|ui| {
                                ui.spacing_mut().item_spacing.x = 6.0;
                                ui.label(label(s.0, 11.5, c_muted()));
                                ui.label(num(&s.1, 20.0, c_text()));
                            });
                            ui.label(label(s.2, 11.5, c_dim()));
                        });
                    });
                }
            });

            ui.add_space(14.0);

            // ----- Sites list
            {
                    let not_added: Vec<&str> = SITE_PRESETS
                        .iter()
                        .copied()
                        .filter(|p| !sites.iter().any(|(k, _)| k == p))
                        .collect();

                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.label(kicker("The list"));
                                ui.horizontal(|ui| {
                                    ui.spacing_mut().item_spacing.x = 8.0;
                                    ui.label(strong("Sites that close", 17.0, c_text()));
                                    widgets::badge(
                                        ui,
                                        &format!("{}", sites.len()),
                                        if active && !sites.is_empty() {
                                            c_accent()
                                        } else {
                                            c_muted()
                                        },
                                    );
                                });
                            });
                            widgets::right(ui, |ui| {
                                let _ = widgets::tile(
                                    ui,
                                    "globe",
                                    if active && !sites.is_empty() { c_accent() } else { c_muted() },
                                    28.0,
                                );
                            });
                        });
                        ui.add_space(4.0);

                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 8.0;
                            let (rect, _) =
                                ui.allocate_exact_size(Vec2::splat(18.0), Sense::hover());
                            widgets::paint_icon(
                                ui.painter(),
                                "globe",
                                rect.center(),
                                17.0,
                                c_muted(),
                            );
                            let input_w = (ui.available_width() - 100.0).max(140.0);
                            let resp = widgets::text_input_sized(
                                ui,
                                &mut self.site_input,
                                "Add a site — e.g. youtube.com",
                                input_w,
                            );
                            let enter =
                                resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                            if widgets::primary(ui, "Add site", true).clicked() || enter {
                                add_site = Some(std::mem::take(&mut self.site_input));
                            }
                        });

                        if !not_added.is_empty() {
                            ui.add_space(2.0);
                            ui.horizontal_wrapped(|ui| {
                                ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
                                ui.label(kicker_col("Quick add", c_dim()));
                                for h in not_added {
                                    let short = h.strip_prefix("www.").unwrap_or(h);
                                    if widgets::small_chip(ui, &format!("+ {short}"), false)
                                        .clicked()
                                    {
                                        add_site = Some(h.to_string());
                                    }
                                }
                            });
                        }
                        ui.add_space(4.0);

                        if sites.is_empty() {
                            empty_state(
                                ui,
                                "globe",
                                c_accent(),
                                "No sites on the list yet",
                                "Add the places you drift to. They close whenever focus, a plan block or a manual lock is on.",
                            );
                        } else {
                            for (idx, (host, site)) in sites.iter().enumerate() {
                                if idx > 0 {
                                    ui.add_space(6.0);
                                }
                                let accent = if site.on {
                                    site_accent(idx)
                                } else {
                                    c_dim()
                                };
                                let used_m = gs
                                    .as_ref()
                                    .and_then(|g| g.usage.get(host))
                                    .map(|s| (s / 60.0).round() as i64)
                                    .unwrap_or(0);
                                let limit = site.min.max(0);
                                let pct = if limit > 0 {
                                    (used_m as f32 / limit as f32).clamp(0.0, 1.0)
                                } else {
                                    0.0
                                };
                                let limit_spent = gs
                                    .as_ref()
                                    .map(|g| g.limit_spent.iter().any(|h| h == host))
                                    .unwrap_or(false);
                                let blocked_by_you = site.until > now;
                                let blocked_reason: Option<(&str, Color32)> = if !site.on {
                                    None
                                } else if blocked_by_you {
                                    Some(("Locked by you", AMBER))
                                } else if limit_spent {
                                    Some(("Limit spent", AMBER))
                                } else if active {
                                    let reason = if gs
                                        .as_ref()
                                        .map(|g| g.blackout)
                                        .unwrap_or(blackout)
                                    {
                                        "Blackout"
                                    } else {
                                        "Locked"
                                    };
                                    Some((reason, RED))
                                } else {
                                    None
                                };

                                let mark_accent = if !site.on {
                                    c_dim()
                                } else if let Some((_, color)) = blocked_reason {
                                    color
                                } else {
                                    accent
                                };
                                let tint = if site.on {
                                    blocked_reason.map(|(_, color)| color)
                                } else {
                                    None
                                };
                                row_frame(ui, tint, |ui| {
                                    ui.horizontal(|ui| {
                                        ui.spacing_mut().item_spacing.x = 10.0;
                                        widgets::letter_mark(ui, host, mark_accent, 34.0);

                                        let actions_w = 256.0;
                                        let copy_w = (ui.available_width() - actions_w).max(110.0);
                                        ui.vertical(|ui| {
                                            ui.set_width(copy_w);
                                            ui.horizontal_wrapped(|ui| {
                                                ui.spacing_mut().item_spacing = Vec2::new(6.0, 4.0);
                                                ui.label(strong(
                                                    host,
                                                    13.0,
                                                    if site.on { c_text() } else { c_muted() },
                                                ));
                                                if !site.on {
                                                    widgets::badge(ui, "Paused", c_dim());
                                                } else if let Some((reason, color)) = blocked_reason {
                                                    widgets::badge(ui, reason, color);
                                                } else if limit > 0 {
                                                    widgets::badge(
                                                        ui,
                                                        &format!("{used_m} / {limit}m today"),
                                                        if pct > 0.85 { AMBER } else { c_accent() },
                                                    );
                                                } else {
                                                    widgets::badge(ui, "Allowed", c_accent());
                                                }
                                            });
                                            let detail = if limit > 0 {
                                                format!(
                                                    "Daily allowance {limit} min · {used_m} min used"
                                                )
                                            } else {
                                                "No daily limit".to_string()
                                            };
                                            ui.label(label(&detail, 11.5, c_dim()));
                                            if limit > 0 {
                                                ui.add_space(1.0);
                                                ui.scope(|ui| {
                                                    ui.set_max_width(copy_w.min(300.0));
                                                    let bar_col = if !site.on {
                                                        c_dim()
                                                    } else if let Some((_, color)) = blocked_reason {
                                                        color
                                                    } else if pct > 0.85 {
                                                        AMBER
                                                    } else {
                                                        c_accent()
                                                    };
                                                    widgets::thin_bar(ui, pct, bar_col, 4.0);
                                                });
                                            }
                                        });

                                        widgets::right(ui, |ui| {
                                            ui.spacing_mut().item_spacing.x = 6.0;
                                            if trash_button(ui)
                                                .on_hover_text("Remove site")
                                                .clicked()
                                            {
                                                site_remove = Some(host.clone());
                                            }
                                            if widgets::switch(ui, site.on, accent)
                                                .on_hover_text(if site.on {
                                                    "Watching this site"
                                                } else {
                                                    "Paused"
                                                })
                                                .clicked()
                                            {
                                                site_toggle = Some(host.clone());
                                            }
                                            let label_txt = if blocked_by_you {
                                                format!(
                                                    "{} left",
                                                    fmt_duration(((site.until - now) / 1000).max(0))
                                                )
                                            } else {
                                                "Block 25m".to_string()
                                            };
                                            if widgets::small_chip(ui, &label_txt, blocked_by_you)
                                                .clicked()
                                            {
                                                site_block_click = Some(host.clone());
                                            }
                                            let mut mins = site.min;
                                            let resp = ui
                                                .add(
                                                    egui::DragValue::new(&mut mins)
                                                        .range(0..=1440)
                                                        .speed(1.0)
                                                        .suffix(" min"),
                                                )
                                                .on_hover_text(
                                                    "Daily limit in minutes (0 = no limit)",
                                                );
                                            if resp.changed() {
                                                site_limit_edits.push((host.clone(), mins));
                                            }
                                        });
                                    });
                                });
                            }
                        }

                        ui.add_space(8.0);
                        note_row(
                            ui,
                            "spark",
                            c_dim(),
                            "Subdomains are covered automatically — listing youtube.com also closes music.youtube.com. A limit of 0 means block outright while active.",
                        );
                    });

            ui.add_space(12.0);

            // ----- Blackout, apps watchdog, companion note, rules
                    // Total blackout setting
                    widgets::panel(ui, R_LG, Margin::symmetric(16, 13), c_card(), |ui| {
                        ui.horizontal_top(|ui| {
                            ui.spacing_mut().item_spacing.x = 11.0;
                            let _ = widgets::tile(
                                ui,
                                "lock",
                                if blackout { AMBER } else { c_muted() },
                                32.0,
                            );
                            let copy_w = (ui.available_width() - 66.0).max(120.0);
                            ui.vertical(|ui| {
                                ui.set_width(copy_w);
                                ui.label(strong("Total blackout", 13.5, c_text()));
                                ui.add_space(1.0);
                                ui.label(label(
                                    "While a focus session, plan block or manual lock runs, close every non-local site — not just the list.",
                                    11.0,
                                    c_muted(),
                                ));
                            });
                            widgets::right(ui, |ui| {
                                if widgets::switch(ui, blackout, AMBER).clicked() {
                                    toggle_blackout = true;
                                }
                            });
                        });
                    });

                    ui.add_space(12.0);

                    // Apps watchdog
                    let not_added: Vec<&str> = APP_PRESETS
                        .iter()
                        .copied()
                        .filter(|p| !apps.iter().any(|a| a.eq_ignore_ascii_case(p)))
                        .collect();
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.label(kicker("Watchdog"));
                                ui.horizontal(|ui| {
                                    ui.spacing_mut().item_spacing.x = 8.0;
                                    ui.label(strong("Apps that step away", 17.0, c_text()));
                                });
                            });
                            widgets::right(ui, |ui| {
                                if widgets::switch(ui, block_apps, VIOLET).clicked() {
                                    toggle_block_apps = true;
                                }
                                widgets::badge(
                                    ui,
                                    if block_apps { "Watching" } else { "Paused" },
                                    if block_apps { VIOLET } else { c_muted() },
                                );
                            });
                        });
                        ui.add_space(2.0);
                        ui.label(label(
                            if block_apps {
                                "These processes are ended while a focus session or plan block is running."
                            } else {
                                "App blocking is off — processes are left alone."
                            },
                            12.0,
                            c_muted(),
                        ));
                        if let Some(g) = &gs {
                            if g.apps_blocked > 0 || g.killed > 0 {
                                ui.add_space(4.0);
                                meta_item(
                                    ui,
                                    "app",
                                    &format!(
                                        "Watching {} app(s)  ·  {} closed this run",
                                        g.apps_blocked, g.killed
                                    ),
                                );
                            }
                        }
                        ui.add_space(6.0);

                        ui.horizontal(|ui| {
                            ui.spacing_mut().item_spacing.x = 8.0;
                            let (rect, _) =
                                ui.allocate_exact_size(Vec2::splat(18.0), Sense::hover());
                            widgets::paint_icon(
                                ui.painter(),
                                "app",
                                rect.center(),
                                16.0,
                                c_muted(),
                            );
                            let input_w = (ui.available_width() - 76.0).max(110.0);
                            let resp = widgets::text_input_sized(
                                ui,
                                &mut self.app_input,
                                "App name, e.g. Steam",
                                input_w,
                            );
                            let enter =
                                resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                            if widgets::primary(ui, "Add", true).clicked() || enter {
                                add_app = Some(std::mem::take(&mut self.app_input));
                            }
                        });

                        if !not_added.is_empty() {
                            ui.add_space(2.0);
                            ui.horizontal_wrapped(|ui| {
                                ui.spacing_mut().item_spacing = Vec2::new(6.0, 6.0);
                                ui.label(kicker_col("Suggestions", c_dim()));
                                for name in not_added {
                                    if widgets::small_chip(ui, &format!("+ {name}"), false)
                                        .clicked()
                                    {
                                        add_app = Some(name.to_string());
                                    }
                                }
                            });
                        }
                        ui.add_space(4.0);

                        if apps.is_empty() {
                            empty_state(
                                ui,
                                "app",
                                VIOLET,
                                "No apps guarded",
                                "Steam, Discord, a game launcher — anything by process name.",
                            );
                        } else {
                            for (idx, name) in apps.iter().enumerate() {
                                if idx > 0 {
                                    ui.add_space(5.0);
                                }
                                row_frame(ui, None, |ui| {
                                    ui.horizontal(|ui| {
                                        ui.spacing_mut().item_spacing.x = 10.0;
                                        widgets::letter_mark(ui, name, VIOLET, 30.0);
                                        let copy_w =
                                            (ui.available_width() - 44.0).max(80.0);
                                        ui.vertical(|ui| {
                                            ui.set_width(copy_w);
                                            ui.horizontal(|ui| {
                                                ui.spacing_mut().item_spacing.x = 4.0;
                                                ui.label(strong(name, 13.0, c_text()));
                                                if !name.to_lowercase().ends_with(".exe") {
                                                    ui.label(label(".exe", 11.5, c_muted()));
                                                }
                                            });
                                            ui.label(label(
                                                "Matched by process name",
                                                11.0,
                                                c_dim(),
                                            ));
                                        });
                                        widgets::right(ui, |ui| {
                                            if trash_button(ui)
                                                .on_hover_text("Remove app")
                                                .clicked()
                                            {
                                                remove_app = Some(name.clone());
                                            }
                                        });
                                    });
                                });
                            }
                        }
                        ui.add_space(8.0);
                        note_row(
                            ui,
                            "spark",
                            VIOLET,
                            "Matched by process name, case-insensitive. System processes and Lockin itself are never touched.",
                        );
                    });

                    ui.add_space(12.0);

                    // Companion note (browser extension)
                    widgets::card(ui, |ui| {
                        ui.horizontal_top(|ui| {
                            ui.spacing_mut().item_spacing.x = 12.0;
                            let _ = widgets::tile(ui, "bolt", VIOLET, 36.0);
                            let copy_w = ui.available_width().max(120.0);
                            ui.vertical(|ui| {
                                ui.set_width(copy_w);
                                ui.label(strong("Shorts & Quiet feeds", 14.0, c_text()));
                                ui.add_space(2.0);
                                ui.label(label(
                                    "Blocking individual Shorts or hidden feeds happens inside the page, so it lives in the Lockin browser extension for Chrome and Edge. Host blocking above works without it.",
                                    11.5,
                                    c_muted(),
                                ));
                                ui.add_space(6.0);
                                if widgets::ghost(ui, "Get the extension").clicked() {
                                    open_release = true;
                                }
                            });
                        });
                    });

                    ui.add_space(12.0);

                    // How the guard decides
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.label(kicker("Good to know"));
                            widgets::right(ui, |ui| {
                                let _ = widgets::tile(ui, "spark", TEAL, 24.0);
                            });
                        });
                        ui.label(strong("How the guard decides", 15.0, c_text()));
                        ui.add_space(4.0);
                        rule_row(
                            ui,
                            "focus",
                            c_accent(),
                            "Focus session running → listed sites close.",
                        );
                        rule_row(
                            ui,
                            "calendar",
                            BLUE,
                            "A plan block is live → listed sites close.",
                        );
                        rule_row(
                            ui,
                            "lock",
                            AMBER,
                            "Manual lock → listed sites close for 25 minutes.",
                        );
                        rule_row(
                            ui,
                            "shield",
                            VIOLET,
                            "Total blackout → every non-local site closes while active.",
                        );
                    });
            }

            // ----- Apply interactions
            if toggle_guard {
                self.st.settings.guard_on = !self.st.settings.guard_on;
                self.save();
            }
            if toggle_blackout {
                self.st.settings.blackout = !self.st.settings.blackout;
                self.save();
            }
            if toggle_block_apps {
                self.st.settings.block_apps = !self.st.settings.block_apps;
                self.save();
            }
            if lift_manual {
                self.st.manual_until = 0;
                self.save();
                self.toast("Manual lock lifted.");
            }
            if let Some(mins) = manual_lock {
                self.st.manual_until = now_ms() + mins * 60_000;
                self.save();
                if mins == 25 {
                    self.toast("Manual lock up for 25 minutes.");
                } else {
                    self.toast(&format!("Manual lock up for {mins} minutes."));
                }
            }
            if let Some(h) = add_site {
                let raw = h.trim().to_string();
                if raw.is_empty() {
                    // ignore
                } else if self.st.add_site(&raw, 0, now_ms()).is_some() {
                    self.save();
                    self.toast("Site added.");
                } else if self.st.add_site(&format!("{raw}.com"), 0, now_ms()).is_some() {
                    self.save();
                    self.toast("Site added.");
                } else {
                    self.toast("That doesn't look like a site address.");
                }
            }
            for (host, mins) in site_limit_edits {
                if let Some(site) = self.st.sites.get_mut(&host) {
                    site.min = mins.clamp(0, 1440);
                }
                self.save();
            }
            if let Some(host) = site_block_click {
                if let Some(site) = self.st.sites.get_mut(&host) {
                    if site.until > now_ms() {
                        site.until = 0;
                        self.toast("Site lock cleared.");
                    } else {
                        site.until = now_ms() + 25 * 60_000;
                        self.toast(&format!("{host} locked for 25 minutes."));
                    }
                }
                self.save();
            }
            if let Some(h) = site_toggle {
                self.st.toggle_site(&h);
                self.save();
            }
            if let Some(h) = site_remove {
                self.st.remove_site(&h);
                self.save();
            }
            if let Some(name) = add_app {
                let raw = name.trim().to_string();
                if !raw.is_empty() && self.st.add_app(&raw).is_some() {
                    self.save();
                    self.toast("App added.");
                }
            }
            if let Some(name) = remove_app {
                self.st.remove_app(&name);
                self.save();
            }
            if open_release {
                let _ = crate::auth::open_in_browser(&format!(
                    "https://github.com/rudra-th/Lockin/releases/tag/v{}",
                    env!("CARGO_PKG_VERSION")
                ));
                self.toast("Opening the Lockin release page.");
            }

            ui.add_space(8.0);
        });
    }
}

fn mode_name(mode: &str) -> &'static str {
    match mode {
        "pomo" => "Pomodoro",
        "stop" => "Stopwatch",
        _ => "Timer",
    }
}

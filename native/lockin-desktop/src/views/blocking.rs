//! Blocking: the site list, app watchdog, and the guard status board.

use eframe::egui::{self, Color32, Sense, Stroke, Ui, Vec2};
use lockin_core::*;

use crate::app::App;
use crate::theme::*;
use crate::views::{column, dot, empty, pill};
use crate::widgets;

impl App {
    pub fn view_blocking(&mut self, ui: &mut Ui) {
        let now = now_ms();
        widgets::scroll(ui, |ui| {
            widgets::page_header(
                ui,
                "Make the internet say no for you.",
                "One guard, enforced below the browser. A local PAC and HTTP proxy close listed sites during focus and plan blocks, meter daily allowances and stop watched apps.",
            );

            // ----- Guard status board
            let gs = self.guard_status.clone();
            let st = &self.st;
            let guard_on = st.settings.guard_on;
            let now_dt = chrono::DateTime::from_timestamp_millis(now)
                .map(|d| d.with_timezone(&chrono::Local).naive_local())
                .unwrap_or_else(|| today_date().and_hms_opt(0, 0, 0).unwrap());
            let active_occ = occurrences_between(&st.schedules, now_dt, now_dt + chrono::Duration::minutes(1))
                .into_iter()
                .next();
            let session_focus = st
                .session
                .as_ref()
                .filter(|s| s.phase == "focus" && s.paused_at == 0)
                .cloned();
            let manual = st.manual_until > now && session_focus.is_none() && active_occ.is_none();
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
                    if st.settings.blackout { "Total blackout is on".into() } else { "Sites are locked".into() },
                    format!("Focus session running — {why}."),
                )
            } else if let Some(occ) = &active_occ {
                (
                    if st.settings.blackout { "Total blackout is on".into() } else { "Sites are locked".into() },
                    format!("Plan block running — {}.", occ.name),
                )
            } else if manual {
                (
                    if st.settings.blackout { "Total blackout is on".into() } else { "Sites are locked by you".into() },
                    format!("Manual lock lifts in {}.", fmt_clock_secs(((st.manual_until - now) / 1000).max(0))),
                )
            } else if st.sites.is_empty() {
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
            } else if st.manual_until > now {
                Some(st.manual_until)
            } else {
                None
            };

            let listed = st.sites.len();
            let spent = st.sites.values().filter(|s| s.min > 0).count();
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
                if st.settings.blackout {
                    listed.max(1)
                } else {
                    st.sites.values().filter(|s| s.on).count()
                }
            } else {
                0
            };
            let apps_n = st.apps.len();

            let mut toggle_guard = false;
            let mut toggle_blackout = false;
            let mut toggle_block_apps = false;
            let mut lift_manual = false;

            widgets::card(ui, |ui| {
                ui.horizontal_top(|ui| {
                    ui.vertical(|ui| {
                        ui.horizontal(|ui| {
                            dot(ui, if active { LIME } else { DIM }, 12.0);
                            ui.label(kicker("Guard"));
                            if !guard_on {
                                pill(ui, "OFF", DIM);
                            } else if active {
                                pill(ui, "ACTIVE", LIME);
                            } else {
                                pill(ui, "STANDBY", MUTED);
                            }
                        });
                        ui.label(strong(&title, 22.0, if active { LIME } else { TEXT }));
                        ui.label(label(&copy, 13.0, MUTED));
                        if let Some(g) = &gs {
                            let line = if g.enabled {
                                format!(
                                    "Local proxy 127.0.0.1:{}  ·  system proxy {}",
                                    g.port,
                                    if g.proxy_set { "set" } else { "not set" }
                                )
                            } else {
                                format!("Local proxy 127.0.0.1:{}  ·  guard off", g.port)
                            };
                            ui.label(label(&line, 11.0, DIM));
                        }
                    });
                    widgets::right(ui, |ui| {
                        ui.vertical(|ui| {
                            ui.horizontal(|ui| {
                                if widgets::toggle_chip(ui, if guard_on { "Guard on" } else { "Guard off" }, guard_on, LIME).clicked() {
                                    toggle_guard = true;
                                }
                                if widgets::toggle_chip(ui, "Total blackout", self.st.settings.blackout, AMBER).clicked() {
                                    toggle_blackout = true;
                                }
                            });
                            if let Some(end_ms) = lifts {
                                let secs = ((end_ms - now) / 1000).max(0);
                                ui.label(label(&format!("Lifts in {}", fmt_clock_secs(secs)), 12.0, MUTED));
                            } else if active && session_focus.as_ref().map(|s| s.mode == "stop").unwrap_or(false) {
                                ui.label(label("Lifts when you end the session", 12.0, MUTED));
                            }
                        });
                    });
                });
                ui.add_space(8.0);
                widgets::hline(ui);
                ui.horizontal(|ui| {
                    let item = |ui: &mut Ui, value: String, lbl: &str| {
                        ui.vertical(|ui| {
                            ui.label(strong(&value, 19.0, TEXT));
                            ui.label(label(lbl, 11.0, MUTED));
                        });
                    };
                    item(ui, format!("{listed}"), "sites listed");
                    ui.add_space(18.0);
                    item(ui, format!("{apps_n}"), "apps watched");
                    ui.add_space(18.0);
                    item(ui, format!("{spent}"), "limits set");
                    ui.add_space(18.0);
                    item(ui, format!("{blocked_now}"), "blocked now");
                    widgets::right(ui, |ui| {
                        if manual && widgets::ghost(ui, "Lift manual lock").clicked() {
                            lift_manual = true;
                        }
                    });
                });
            });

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

            ui.add_space(14.0);

            let avail = ui.available_width();
            let gap = 16.0;
            let left_w = ((avail - gap) * 0.62).max(420.0);
            let right_w = (avail - gap - left_w).max(260.0);
            let mut add_site: Option<String> = None;
            let mut site_limit_edits: Vec<(String, i64)> = Vec::new();
            let mut site_block_click: Option<String> = None;
            let mut site_remove: Option<String> = None;
            let mut site_toggle: Option<String> = None;
            let mut add_app: Option<String> = None;
            let mut remove_app: Option<String> = None;
            let mut manual_25 = false;
            let mut manual_clear = false;

            ui.horizontal_top(|ui| {
                ui.spacing_mut().item_spacing.x = gap;

                // ----- Sites list
                column(ui, left_w, |ui| {
                    let sites: Vec<(String, Site)> = self.st.sites.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
                    let not_added: Vec<&str> = SITE_PRESETS
                        .iter()
                        .copied()
                        .filter(|p| !sites.iter().any(|(k, _)| k == p))
                        .collect();
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.label(kicker("The list"));
                                ui.label(strong(&format!("Sites that close  ·  {}", sites.len()), 17.0, TEXT));
                            });
                            widgets::right(ui, |ui| {
                                if self.st.manual_until > now {
                                    if widgets::ghost(ui, "Clear lock").clicked() {
                                        manual_clear = true;
                                    }
                                } else if widgets::ghost(ui, "Lock all 25m").clicked() {
                                    manual_25 = true;
                                }
                            });
                        });
                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            let resp = widgets::text_input_sized(
                                ui,
                                &mut self.site_input,
                                "Add a site, e.g. youtube.com",
                                (ui.available_width() - 86.0).max(160.0),
                            );
                            let enter = resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                            if widgets::primary(ui, "Add", true).clicked() || enter {
                                add_site = Some(std::mem::take(&mut self.site_input));
                            }
                        });
                        if !not_added.is_empty() {
                            ui.add_space(2.0);
                            ui.horizontal_wrapped(|ui| {
                                ui.label(label("Quick add", 11.0, DIM));
                                for h in not_added {
                                    let short = h.strip_prefix("www.").unwrap_or(h);
                                    if widgets::small_chip(ui, &format!("+ {short}"), false).clicked() {
                                        add_site = Some(h.to_string());
                                    }
                                }
                            });
                        }
                        ui.add_space(4.0);
                        if sites.is_empty() {
                            empty(
                                ui,
                                "No sites on the list yet",
                                "Add the places you drift to. They close whenever focus, a plan block or a manual lock is on.",
                            );
                        } else {
                            for (host, site) in &sites {
                                ui.horizontal(|ui| {
                                    // On/off toggle dot.
                                    let (rect, resp) = ui.allocate_exact_size(Vec2::splat(22.0), Sense::click());
                                    let on = site.on;
                                    ui.painter().circle(
                                        rect.center(),
                                        7.5,
                                        if on { alpha(LIME, 50) } else { Color32::TRANSPARENT },
                                        Stroke::new(1.3, if on { LIME } else { BORDER_HI }),
                                    );
                                    if on {
                                        ui.painter().circle_filled(rect.center(), 3.5, LIME);
                                    }
                                    if resp.hovered() {
                                        ui.ctx().set_cursor_icon(egui::CursorIcon::PointingHand);
                                    }
                                    if resp.clicked() {
                                        site_toggle = Some(host.clone());
                                    }
                                    ui.label(strong(host, 13.0, if on { TEXT } else { MUTED }));
                                    if !on {
                                        pill(ui, "PAUSED", DIM);
                                    }
                                    widgets::right(ui, |ui| {
                                        if ui
                                            .add(
                                                egui::Button::new(egui::RichText::new("×").size(16.0).color(DIM))
                                                    .frame(false)
                                                    .min_size(Vec2::splat(22.0)),
                                            )
                                            .clicked()
                                        {
                                            site_remove = Some(host.clone());
                                        }
                                        let blocked_by_you = site.until > now;
                                        let label_txt = if blocked_by_you {
                                            format!("{} left", fmt_duration(((site.until - now) / 1000).max(0)))
                                        } else {
                                            "Block 25m".to_string()
                                        };
                                        if widgets::small_chip(ui, &label_txt, blocked_by_you).clicked() {
                                            site_block_click = Some(host.clone());
                                        }
                                        let mut mins = site.min;
                                        let resp = ui.add(
                                            egui::DragValue::new(&mut mins)
                                                .range(0..=1440)
                                                .speed(1.0)
                                                .suffix(" min"),
                                        );
                                        if resp.changed() {
                                            site_limit_edits.push((host.clone(), mins));
                                        }
                                        if site.min > 0 {
                                            let used_m = gs
                                                .as_ref()
                                                .and_then(|g| g.usage.get(host))
                                                .map(|s| (s / 60.0).round() as i64)
                                                .unwrap_or(0);
                                            ui.label(label(&format!("{used_m}/{}m", site.min), 10.5, DIM));
                                        } else {
                                            ui.label(label("no limit", 10.5, DIM));
                                        }
                                    });
                                });
                            }
                        }
                        ui.add_space(2.0);
                        ui.label(label(
                            "Subdomains are covered automatically — listing youtube.com also closes music.youtube.com. A limit of 0 means block outright while active.",
                            11.0,
                            DIM,
                        ));
                    });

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
                });

                // ----- Apps watchdog
                column(ui, right_w, |ui| {
                    let apps: Vec<String> = self.st.apps.clone();
                    let not_added: Vec<&str> = APP_PRESETS
                        .iter()
                        .copied()
                        .filter(|p| !apps.iter().any(|a| a.eq_ignore_ascii_case(p)))
                        .collect();
                    let block_apps = self.st.settings.block_apps;
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.label(kicker("Watchdog"));
                                ui.label(strong("Apps that step away", 17.0, TEXT));
                            });
                            widgets::right(ui, |ui| {
                                if widgets::toggle_chip(ui, if block_apps { "Watching" } else { "Paused" }, block_apps, VIOLET).clicked() {
                                    toggle_block_apps = true;
                                }
                            });
                        });
                        ui.label(label(
                            "Processes closed while focus or a plan lock is running.",
                            12.0,
                            MUTED,
                        ));
                        if let Some(g) = &gs {
                            if g.apps_blocked > 0 || g.killed > 0 {
                                ui.label(label(
                                    &format!("Watching {} app(s)  ·  {} closed this run", g.apps_blocked, g.killed),
                                    11.0,
                                    DIM,
                                ));
                            }
                        }
                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            let resp = widgets::text_input_sized(
                                ui,
                                &mut self.app_input,
                                "App name",
                                (ui.available_width() - 76.0).max(120.0),
                            );
                            let enter = resp.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                            if widgets::primary(ui, "Add", true).clicked() || enter {
                                add_app = Some(std::mem::take(&mut self.app_input));
                            }
                        });
                        if !not_added.is_empty() {
                            ui.horizontal_wrapped(|ui| {
                                for name in not_added {
                                    if widgets::small_chip(ui, &format!("+ {name}"), false).clicked() {
                                        add_app = Some(name.to_string());
                                    }
                                }
                            });
                        }
                        ui.add_space(2.0);
                        if apps.is_empty() {
                            empty(ui, "No apps guarded", "Steam, Discord, a game launcher — anything by process name.");
                        } else {
                            for name in &apps {
                                ui.horizontal(|ui| {
                                    dot(ui, VIOLET, 12.0);
                                    ui.label(strong(name, 13.0, TEXT));
                                    widgets::right(ui, |ui| {
                                        if ui
                                            .add(
                                                egui::Button::new(egui::RichText::new("×").size(16.0).color(DIM))
                                                    .frame(false)
                                                    .min_size(Vec2::splat(22.0)),
                                            )
                                            .clicked()
                                        {
                                            remove_app = Some(name.clone());
                                        }
                                    });
                                });
                            }
                        }
                    });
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
                    if toggle_block_apps {
                        self.st.settings.block_apps = !self.st.settings.block_apps;
                        self.save();
                    }

                    ui.add_space(12.0);
                    widgets::card(ui, |ui| {
                        ui.label(kicker("Good to know"));
                        ui.label(strong("How the guard decides", 15.0, TEXT));
                        ui.add_space(2.0);
                        ui.label(label(
                            "• Focus session running → listed sites close.\n• A plan block is live → listed sites close.\n• Manual lock → listed sites close for 25 minutes.\n• Total blackout → every non-local site closes while active.",
                            12.0,
                            MUTED,
                        ));
                    });
                });
            });

            if manual_25 {
                self.st.manual_until = now_ms() + 25 * 60_000;
                self.save();
                self.toast("Manual lock up for 25 minutes.");
            }
            if manual_clear {
                self.st.manual_until = 0;
                self.save();
                self.toast("Manual lock lifted.");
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

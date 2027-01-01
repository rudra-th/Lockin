//! Settings: profile, rhythm, protection, desktop behaviour, data and about.

use eframe::egui::{self, Color32, CornerRadius, Frame, Margin, Stroke, Ui, Vec2};
use lockin_core::*;

use crate::app::{App, View};
use crate::store;
use crate::theme::*;
use crate::views::column;
use crate::widgets;

fn section_head(ui: &mut Ui, kicker_text: &str, title: &str) {
    ui.label(kicker(kicker_text));
    ui.label(strong(title, 18.0, TEXT));
    ui.add_space(4.0);
}

/// A settings row with title + description on the left and a pill toggle on
/// the right. Returns true when the toggle was clicked.
fn toggle_row(ui: &mut Ui, title: &str, sub: &str, on: bool, accent: Color32) -> bool {
    let mut clicked = false;
    ui.horizontal(|ui| {
        ui.vertical(|ui| {
            ui.set_width((ui.available_width() - 64.0).max(80.0));
            ui.label(strong(title, 13.0, TEXT));
            ui.label(label(sub, 11.5, MUTED));
        });
        widgets::right(ui, |ui| {
            if widgets::switch(ui, on, accent).clicked() {
                clicked = true;
            }
        });
    });
    ui.add_space(3.0);
    clicked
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

fn note_box(ui: &mut Ui, text: &str) {
    widgets::panel(ui, R_MD, Margin::symmetric(12, 9), CARD_HI, |ui| {
        ui.label(label(text, 11.5, MUTED));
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
            widgets::page_header(
                ui,
                "Make it yours. Then forget about it.",
                "Everything stays on this machine, in one local record — sync only if you choose to.",
            );

            let avail = ui.available_width();
            let gap = 16.0;
            let col_w = ((avail - gap) / 2.0).max(340.0);

            ui.horizontal_top(|ui| {
                ui.spacing_mut().item_spacing.x = gap;

                // ================= Left column =================
                column(ui, col_w, |ui| {
                    // ----- Profile
                    widgets::card(ui, |ui| {
                        section_head(ui, "You", "Profile");
                        ui.label(label("Name", 11.5, MUTED));
                        if widgets::text_input(ui, &mut self.st.profile.name, "What should Lockin call you?")
                            .changed()
                        {
                            self.save();
                        }
                        ui.add_space(4.0);
                        ui.label(label("Exam or goal", 11.5, MUTED));
                        if widgets::text_input(ui, &mut self.st.profile.exam, "e.g. JEE Advanced, Finals")
                            .changed()
                        {
                            self.save();
                        }
                        ui.add_space(4.0);
                        ui.label(label("Countdown date (YYYY-MM-DD)", 11.5, MUTED));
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
                            ui.label(label("Use YYYY-MM-DD for the countdown date, or leave it blank.", 11.5, RED));
                        } else if let Some(d) = parse_date(&dv) {
                            let days = (d - today_date()).num_days();
                            let msg = if days > 0 {
                                format!("{days} day{} to go.", if days == 1 { "" } else { "s" })
                            } else if days == 0 {
                                "That's today. Good luck.".to_string()
                            } else {
                                "That date is in the past.".to_string()
                            };
                            ui.label(label(&msg, 11.5, if days >= 0 { LIME } else { DIM }));
                        }
                    });

                    ui.add_space(12.0);

                    // ----- Account
                    widgets::card(ui, |ui| {
                        section_head(ui, "Sync", "Account");
                        if let Some(user) = &self.account.user {
                            let display = if user.display_name.trim().is_empty() {
                                user.email.clone()
                            } else {
                                user.display_name.clone()
                            };
                            ui.label(strong(&display, 14.0, TEXT));
                            if !user.email.trim().is_empty() && display != user.email {
                                ui.label(label(&user.email, 11.5, MUTED));
                            }
                            ui.add_space(4.0);
                            if !self.account.error.is_empty() {
                                ui.label(label(&self.account.error, 11.5, RED));
                            } else if self.account.syncing {
                                ui.label(label("Syncing…", 12.0, MUTED));
                            } else {
                                ui.label(label(&sync_time_label(self.account.last_sync_at), 12.0, if self.account.last_sync_at > 0 { LIME } else { MUTED }));
                            }
                            if !self.account.devices.is_empty() {
                                let names: Vec<String> = self.account.devices.iter().take(4).map(device_label).collect();
                                ui.label(label(&format!("Devices: {}", names.join(" · ")), 11.0, DIM));
                            }
                            ui.add_space(6.0);
                            ui.horizontal_wrapped(|ui| {
                                let sync_text = if self.account.syncing { "Syncing…" } else { "Sync now" };
                                if widgets::ghost(ui, sync_text).clicked() {
                                    do_sync_now = true;
                                }
                                if widgets::ghost(ui, "Sign out").clicked() {
                                    do_sign_out = true;
                                }
                            });
                            ui.add_space(4.0);
                            ui.label(label("Your plan, focus history and daily total travel between devices. You can sign out here anytime.", 11.0, DIM));
                        } else {
                            ui.label(label(
                                "Optional. Sign in with Google to share your plan, focus history and daily total across phone, browser and desktop.",
                                12.0,
                                MUTED,
                            ));
                            if !self.account.error.is_empty() {
                                ui.add_space(4.0);
                                ui.label(label(&self.account.error, 11.5, RED));
                            }
                            ui.add_space(6.0);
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
                                ui.label(label("Finish signing in in the browser tab that opened. It comes back here on its own.", 11.0, DIM));
                            } else {
                                if widgets::ghost(ui, "Sign in with Google").clicked() {
                                    do_sign_in = true;
                                }
                                ui.add_space(4.0);
                                ui.label(label("Everything stays on this machine unless you sign in.", 11.0, DIM));
                            }
                        }
                    });

                    ui.add_space(12.0);

                    // ----- AI provider
                    widgets::card(ui, |ui| {
                        section_head(ui, "Plan with AI", "AI provider");
                        let cfg = crate::ai::load_config();
                        let ready = ai_config_problem(&cfg).is_empty();
                        ui.label(label(
                            "Bring your own key to draft a day plan. The key stays on this device and is sent only to the provider you choose.",
                            12.0,
                            MUTED,
                        ));
                        ui.add_space(6.0);
                        ui.horizontal(|ui| {
                            let status = if ready {
                                format!("{} · {}", ai_provider(&cfg.provider).name, cfg.model)
                            } else {
                                "Not configured".to_string()
                            };
                            ui.label(strong(&status, 13.0, if ready { LIME } else { TEXT }));
                            widgets::right(ui, |ui| {
                                if widgets::ghost(ui, "Set up AI").clicked() {
                                    do_ai_setup = true;
                                }
                            });
                        });
                    });

                    ui.add_space(12.0);

                    // ----- Rhythm
                    widgets::card(ui, |ui| {
                        section_head(ui, "Rhythm", "Daily target");
                        let mut goal = self.st.settings.goal_min;
                        ui.horizontal(|ui| {
                            if widgets::ghost(ui, "−").clicked() {
                                goal = (goal - 15).max(15);
                            }
                            ui.vertical(|ui| {
                                ui.label(strong(&format!("{} min", goal), 22.0, LIME));
                                ui.label(label("per day", 11.0, MUTED));
                            });
                            widgets::right(ui, |ui| {
                                if widgets::ghost(ui, "+").clicked() {
                                    goal = (goal + 15).min(720);
                                }
                            });
                        });
                        let mut goal_f = goal as f32;
                        let slider = widgets::slider(ui, &mut goal_f, 15.0, 720.0, 15.0);
                        goal = goal_f.round() as i64;
                        if slider.changed() {
                            self.st.settings.goal_min = goal.clamp(15, 720);
                            self.save();
                        } else if goal != self.st.settings.goal_min {
                            self.st.settings.goal_min = goal.clamp(15, 720);
                            self.save();
                        }
                        ui.horizontal(|ui| {
                            ui.label(label("15m", 11.0, DIM));
                            widgets::right(ui, |ui| {
                                ui.label(label(&format!("{} a day · up to 12h", fmt_hm(goal)), 11.0, MUTED));
                            });
                        });
                        ui.add_space(2.0);
                        ui.label(label(
                            "The target drives the ring on Today, the goal line on Progress and your streak.",
                            11.5,
                            DIM,
                        ));
                    });

                    ui.add_space(12.0);

                    // ----- Protection
                    widgets::card(ui, |ui| {
                        section_head(ui, "Protection", "Guard & apps");
                        if toggle_row(
                            ui,
                            "System guard",
                            "Closes listed sites during focus, plan blocks and manual locks.",
                            self.st.settings.guard_on,
                            LIME,
                        ) {
                            self.st.settings.guard_on = !self.st.settings.guard_on;
                            self.save();
                        }
                        if toggle_row(
                            ui,
                            "Total blackout",
                            "During focus, plan blocks and manual locks, close everything that is not local.",
                            self.st.settings.blackout,
                            AMBER,
                        ) {
                            self.st.settings.blackout = !self.st.settings.blackout;
                            self.save();
                        }
                        if toggle_row(
                            ui,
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
                            "Manage the site list, allowances and app names on the Blocking page. The guard never needs administrator rights.",
                        );
                        ui.add_space(6.0);
                        if widgets::ghost(ui, "Open Blocking →").clicked() {
                            go_blocking = true;
                        }
                    });
                });

                // ================= Right column =================
                column(ui, col_w, |ui| {
                    // ----- Desktop behaviour
                    widgets::card(ui, |ui| {
                        section_head(ui, "System", "Desktop behaviour");
                        if toggle_row(
                            ui,
                            "Immersive stage",
                            "Focus sessions take over the whole window with a giant clock.",
                            self.st.settings.immersive,
                            LIME,
                        ) {
                            self.st.settings.immersive = !self.st.settings.immersive;
                            self.save();
                        }
                        if toggle_row(
                            ui,
                            "Auto full screen",
                            "Enter full screen when a focus session starts, leave it on breaks.",
                            self.st.settings.auto_fullscreen,
                            LIME,
                        ) {
                            self.st.settings.auto_fullscreen = !self.st.settings.auto_fullscreen;
                            self.save();
                        }
                        let auto_start = crate::guard::autostart_enabled();
                        if toggle_row(
                            ui,
                            "Start with Windows",
                            "Open Lockin quietly when you sign in, so the guard is up from the first minute.",
                            auto_start,
                            LIME,
                        ) {
                            let ok = crate::guard::set_autostart(!auto_start);
                            if ok {
                                self.toast(if !auto_start { "Lockin starts with Windows." } else { "Start with Windows turned off." });
                            } else {
                                self.toast("Couldn't update the startup entry.");
                            }
                        }
                        if toggle_row(
                            ui,
                            "Chimes",
                            "Soft tones when a round starts, a break begins or a session completes.",
                            self.st.settings.sound,
                            LIME,
                        ) {
                            self.st.settings.sound = !self.st.settings.sound;
                            self.save();
                        }
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.set_width((ui.available_width() - 170.0).max(80.0));
                                ui.label(strong("Chime voice", 13.0, TEXT));
                                ui.label(label("Which voice sounds when a round starts or ends.", 11.5, MUTED));
                            });
                            widgets::right(ui, |ui| {
                                for (v, l) in [("bell", "Bell"), ("soft", "Soft"), ("pulse", "Pulse")] {
                                    if widgets::small_chip(ui, l, self.st.settings.alarm_tone == v).clicked() {
                                        self.st.settings.alarm_tone = v.to_string();
                                        self.save();
                                        crate::audio::preview(crate::audio::Chime::from_name(v));
                                    }
                                }
                            });
                        });
                        ui.add_space(3.0);
                        if toggle_row(
                            ui,
                            "Tactile taps",
                            "A barely-there tick under buttons, chips and drags.",
                            self.st.settings.tactile,
                            LIME,
                        ) {
                            self.st.settings.tactile = !self.st.settings.tactile;
                            self.save();
                        }
                        if toggle_row(
                            ui,
                            "Desktop notifications",
                            "A system notification for session ends, breaks and plan blocks.",
                            self.st.settings.notify,
                            LIME,
                        ) {
                            self.st.settings.notify = !self.st.settings.notify;
                            self.save();
                        }
                        ui.add_space(4.0);
                        widgets::hline(ui);
                        ui.horizontal(|ui| {
                            ui.label(label("Week starts on", 12.0, MUTED));
                            widgets::right(ui, |ui| {
                                for (v, l) in [(1u8, "Monday"), (0u8, "Sunday")] {
                                    if widgets::small_chip(ui, l, self.st.settings.week_start == v).clicked() {
                                        self.st.settings.week_start = v;
                                        self.save();
                                    }
                                }
                            });
                        });
                        ui.add_space(4.0);
                        ui.horizontal(|ui| {
                            ui.label(label("Heads-up before a block", 12.0, MUTED));
                            widgets::right(ui, |ui| {
                                ui.label(strong(
                                    &if self.st.settings.remind_before <= 0 {
                                        "Off".to_string()
                                    } else {
                                        format!("{} min", self.st.settings.remind_before)
                                    },
                                    12.5,
                                    LIME,
                                ));
                            });
                        });
                        let mut rem_f = self.st.settings.remind_before as f32;
                        let rresp = widgets::slider(ui, &mut rem_f, 0.0, 30.0, 5.0);
                        let rem = rem_f.round() as i64;
                        if rresp.changed() {
                            self.st.settings.remind_before = rem.clamp(0, 30);
                            self.save();
                        }
                        ui.horizontal(|ui| {
                            ui.label(label("Off", 11.0, DIM));
                            widgets::right(ui, |ui| {
                                ui.label(label("30 min", 11.0, DIM));
                            });
                        });
                    });

                    ui.add_space(12.0);

                    // ----- Shortcuts & tips
                    widgets::card(ui, |ui| {
                        section_head(ui, "Handy", "Shortcuts & tips");
                        for (keys, desc) in [
                            ("Ctrl+Shift+L", "Bring Lockin back from the tray"),
                            ("Ctrl+Shift+F", "Show Lockin and start focus"),
                            ("Close window", "Hides Lockin to the tray; quit from the tray menu"),
                            ("Esc", "Close the open dialog"),
                            ("Enter", "Add the task, site or app in the field"),
                            ("Drag grid", "Paint a block with the active brush"),
                            ("Drag edges", "Resize a Plan block · drag middle to move"),
                            ("Click block", "Open the block editor"),
                        ] {
                            ui.horizontal(|ui| {
                                widgets::keycap(ui, keys);
                                ui.add_space(4.0);
                                ui.label(label(desc, 12.0, MUTED));
                            });
                            ui.add_space(2.0);
                        }
                        widgets::hline(ui);
                        ui.horizontal(|ui| {
                            ui.vertical(|ui| {
                                ui.spacing_mut().item_spacing.y = 1.0;
                                ui.label(strong("Setup walkthrough", 13.0, TEXT));
                                ui.label(label(
                                    "Name, aim, daily bar and a starter week — replay it anytime.",
                                    11.5,
                                    MUTED,
                                ));
                            });
                            widgets::right(ui, |ui| {
                                if widgets::ghost(ui, "Replay").clicked() {
                                    do_walkthrough = true;
                                }
                            });
                        });
                    });

                    ui.add_space(12.0);

                    // ----- Data
                    widgets::card(ui, |ui| {
                        section_head(ui, "Data", "Your record");
                        ui.label(label(
                            "Sessions, plan, sites and settings live in one local file. Move them to another machine or keep a copy before resetting.",
                            12.0,
                            MUTED,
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
                                        TEXT,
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
                            ui.label(label(&self.settings_msg, 11.5, LIME));
                        }
                        ui.add_space(4.0);
                        ui.label(label(
                            &format!("Backup folder: {}", store::data_dir().display()),
                            11.0,
                            DIM,
                        ));
                    });

                    ui.add_space(12.0);

                    // ----- About
                    widgets::card(ui, |ui| {
                        ui.horizontal(|ui| {
                            let (rect, _) = ui.allocate_exact_size(Vec2::splat(40.0), egui::Sense::hover());
                            let c = rect.center();
                            widgets::ring(ui.painter(), c, 16.5, 4.5, 0.72, LIME);
                            ui.painter().circle_filled(c, 4.2, LIME);
                            ui.vertical(|ui| {
                                ui.spacing_mut().item_spacing.y = 1.0;
                                ui.label(strong("Lockin", 16.0, TEXT));
                                ui.label(label("Version 4.0.0 · Windows native", 11.5, MUTED));
                            });
                        });
                        ui.add_space(6.0);
                        ui.label(label(
                            "A focus clock that locks in the web. The same rule engine as the Lockin PWA, extension and Android app — now in a native Rust shell.",
                            12.0,
                            MUTED,
                        ));
                        ui.add_space(4.0);
                        ui.label(label(
                            &format!(
                                "Core: shared Rust crate · {} schedules · {} sessions · {} sites",
                                self.st.schedules.len(),
                                self.st.sessions.len(),
                                self.st.sites.len()
                            ),
                            11.0,
                            DIM,
                        ));
                    });
                });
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

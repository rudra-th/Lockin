//! Google account + sync runtime for the native desktop app.
//!
//! Network work runs on short-lived worker threads; the UI thread polls their
//! channels from `tick_account`. Signed out, nothing here starts a request.

use std::sync::mpsc::{self, Receiver, TryRecvError};
use std::time::{Duration, Instant};

use crate::auth;
use crate::sync;
use crate::App;

const POLL_MS: u64 = 60_000;
const DEBOUNCE_MS: u64 = 2_500;
const QUEUED_MS: u64 = 1_200;

pub struct AccountRuntime {
    pub user: Option<auth::User>,
    pub signing_in: bool,
    pub syncing: bool,
    pub error: String,
    pub last_sync_at: i64,
    pub devices: Vec<sync::Device>,
    pub edit_seq: u64,
    pub synced_edit: u64,
    pub last_edit: Option<Instant>,
    pub last_attempt: Option<Instant>,
    pub queued_at: Option<Instant>,
    sign_rx: Option<Receiver<Result<auth::User, String>>>,
    sign_ctrl: Option<auth::SignInControl>,
    sync_job: Option<SyncJob>,
}

struct SyncJob {
    rx: Receiver<Result<sync::Outcome, String>>,
    sent_edit: u64,
    uid: String,
}

impl AccountRuntime {
    pub fn new(demo: bool) -> Self {
        let (user, last_sync_at) = if demo {
            (None, 0)
        } else {
            let user = auth::account();
            let last = user
                .as_ref()
                .map(|u| sync::last_sync_at(&u.uid))
                .unwrap_or(0);
            (user, last)
        };
        Self {
            user,
            signing_in: false,
            syncing: false,
            error: String::new(),
            last_sync_at,
            devices: Vec::new(),
            edit_seq: 0,
            synced_edit: 0,
            last_edit: None,
            last_attempt: None,
            queued_at: None,
            sign_rx: None,
            sign_ctrl: None,
            sync_job: None,
        }
    }
}

enum Polled<T> {
    Empty,
    Value(T),
    Gone,
}

fn poll_rx<T>(rx: &Receiver<T>) -> Polled<T> {
    match rx.try_recv() {
        Ok(v) => Polled::Value(v),
        Err(TryRecvError::Empty) => Polled::Empty,
        Err(TryRecvError::Disconnected) => Polled::Gone,
    }
}

impl App {
    pub fn account_sign_in(&mut self) {
        if self.demo || self.account.signing_in {
            return;
        }
        let (tx, rx) = mpsc::channel();
        let ctrl = auth::SignInControl::default();
        let worker_ctrl = ctrl.clone();
        self.account.sign_ctrl = Some(ctrl);
        self.account.sign_rx = Some(rx);
        self.account.signing_in = true;
        self.account.error.clear();
        std::thread::spawn(move || {
            let _ = tx.send(auth::sign_in_with(&worker_ctrl));
        });
    }

    pub fn account_cancel_sign_in(&mut self) {
        if let Some(ctrl) = self.account.sign_ctrl.take() {
            ctrl.cancel();
        }
        self.account.sign_rx = None;
        self.account.signing_in = false;
        self.account.error.clear();
    }

    pub fn account_reopen_browser(&mut self) {
        if let Some(ctrl) = &self.account.sign_ctrl {
            if let Err(e) = ctrl.reopen_browser() {
                self.account.error = e;
            }
        }
    }

    pub fn account_sign_out(&mut self) {
        auth::sign_out();
        let acc = &mut self.account;
        if let Some(ctrl) = acc.sign_ctrl.take() {
            ctrl.cancel();
        }
        acc.user = None;
        acc.signing_in = false;
        acc.sign_rx = None;
        acc.syncing = false;
        acc.sync_job = None;
        acc.devices.clear();
        acc.error.clear();
        acc.last_sync_at = 0;
        acc.last_attempt = None;
        acc.last_edit = None;
        acc.queued_at = None;
        acc.synced_edit = acc.edit_seq;
    }

    pub fn account_sync_now(&mut self) {
        if self.demo || self.account.user.is_none() {
            return;
        }
        if self.account.syncing {
            self.account.queued_at = Some(Instant::now() + Duration::from_millis(QUEUED_MS));
            return;
        }
        self.begin_sync(Instant::now());
    }

    fn begin_sync(&mut self, now: Instant) {
        let Some(user) = self.account.user.clone() else { return };
        if self.account.syncing || self.demo {
            return;
        }
        let state_val = match serde_json::to_value(&self.st) {
            Ok(v) => v,
            Err(e) => {
                self.account.error = format!("Could not prepare sync: {e}");
                return;
            }
        };
        let uid = user.uid.clone();
        let worker_uid = uid.clone();
        let sent_edit = self.account.edit_seq;
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let _ = tx.send(sync::sync_now(&worker_uid, &state_val));
        });
        self.account.sync_job = Some(SyncJob { rx, sent_edit, uid });
        self.account.syncing = true;
        self.account.error.clear();
        self.account.last_attempt = Some(now);
        self.account.queued_at = None;
    }

    /// Poll worker channels and kick off due syncs. Returns how long until the
    /// next account-related wake-up, if any.
    pub fn tick_account(&mut self, ctx: &eframe::egui::Context) -> Option<Duration> {
        /* ---- sign-in result ---- */
        let sign_res = self.account.sign_rx.as_ref().map(|rx| poll_rx(rx));
        match sign_res {
            Some(Polled::Value(Ok(user))) => {
                self.account.sign_rx = None;
                self.account.sign_ctrl = None;
                self.account.signing_in = false;
                self.account.error.clear();
                self.account.last_sync_at = sync::last_sync_at(&user.uid);
                self.account.last_attempt = None;
                self.account.queued_at = None;
                self.account.synced_edit = self.account.edit_seq;
                self.account.last_edit = None;
                self.account.devices.clear();
                self.account.user = Some(user);
                self.toast("Signed in");
            }
            Some(Polled::Value(Err(msg))) => {
                self.account.sign_rx = None;
                self.account.sign_ctrl = None;
                self.account.signing_in = false;
                self.account.error = msg;
            }
            Some(Polled::Gone) => {
                self.account.sign_rx = None;
                self.account.sign_ctrl = None;
                self.account.signing_in = false;
                self.account.error = "Sign-in could not finish.".into();
            }
            _ => {}
        }

        /* ---- sync result ---- */
        let sync_res = self.account.sync_job.as_ref().map(|j| poll_rx(&j.rx));
        match sync_res {
            Some(Polled::Value(Ok(outcome))) => {
                let Some(job) = self.account.sync_job.take() else {
                    return None;
                };
                self.account.syncing = false;
                self.account.last_sync_at = auth::now_ms();
                let same_user = self
                    .account
                    .user
                    .as_ref()
                    .map(|u| u.uid == job.uid)
                    .unwrap_or(false);
                if same_user {
                    self.account.error.clear();
                    self.account.devices = outcome.devices;
                    if self.account.edit_seq == job.sent_edit {
                        if let Some(st) = sync::state_from_value(&outcome.state) {
                            self.st = st;
                            if !self.demo {
                                if let Err(e) = crate::store::save(&self.st) {
                                    self.account.error = format!("Could not save synced data: {e}");
                                }
                            }
                            self.account.synced_edit = job.sent_edit;
                        } else {
                            self.account.error = "Could not read cloud data.".into();
                            self.account.synced_edit = job.sent_edit;
                        }
                    } else {
                        // Local edits landed while sync was in flight: keep the
                        // local record and sync again shortly so nothing is lost.
                        self.account.queued_at =
                            Some(Instant::now() + Duration::from_millis(QUEUED_MS));
                    }
                }
            }
            Some(Polled::Value(Err(msg))) => {
                self.account.sync_job = None;
                self.account.syncing = false;
                self.account.error = msg.clone();
                let lower = msg.to_ascii_lowercase();
                if lower.contains("sign in again") || lower.contains("session expired") {
                    auth::sign_out();
                    self.account.user = None;
                    self.account.devices.clear();
                    self.account.last_sync_at = 0;
                    self.account.last_attempt = None;
                    self.account.last_edit = None;
                    self.account.queued_at = None;
                    self.account.synced_edit = self.account.edit_seq;
                }
            }
            Some(Polled::Gone) => {
                self.account.sync_job = None;
                self.account.syncing = false;
                self.account.error = "Sync could not finish.".into();
            }
            _ => {}
        }

        /* ---- scheduling ---- */
        let now = Instant::now();
        if self.account.user.is_some() && !self.demo {
            if !self.account.syncing {
                let mut due = false;
                if let Some(at) = self.account.queued_at {
                    if now >= at {
                        due = true;
                    }
                } else if self.account.last_attempt.is_none() {
                    due = true;
                } else if self.account.edit_seq > self.account.synced_edit {
                    let elapsed = self
                        .account
                        .last_edit
                        .and_then(|t| now.checked_duration_since(t))
                        .unwrap_or(Duration::from_secs(0));
                    if elapsed >= Duration::from_millis(DEBOUNCE_MS) {
                        due = true;
                    }
                } else if let Some(last) = self.account.last_attempt {
                    if now.duration_since(last) >= Duration::from_millis(POLL_MS) {
                        due = true;
                    }
                }
                if due {
                    self.begin_sync(now);
                }
            } else if self.account.edit_seq > self.account.synced_edit
                && self.account.queued_at.is_none()
            {
                let elapsed = self
                    .account
                    .last_edit
                    .and_then(|t| now.checked_duration_since(t))
                    .unwrap_or(Duration::from_secs(0));
                if elapsed >= Duration::from_millis(DEBOUNCE_MS) {
                    self.account.queued_at = Some(now + Duration::from_millis(QUEUED_MS));
                }
            }
        }

        /* ---- next wake ---- */
        if self.account.signing_in || self.account.syncing {
            ctx.request_repaint_after(Duration::from_millis(120));
            return Some(Duration::from_millis(120));
        }
        if self.account.user.is_none() || self.demo {
            return None;
        }
        let now = Instant::now();
        let mut wait: Option<Duration> = None;
        let mut consider = |d: Duration| {
            let d = d.max(Duration::from_millis(40));
            wait = Some(match wait {
                Some(cur) => cur.min(d),
                None => d,
            });
        };
        if let Some(at) = self.account.queued_at {
            consider(at.saturating_duration_since(now));
        } else if self.account.last_attempt.is_none() {
            consider(Duration::ZERO);
        } else if self.account.edit_seq > self.account.synced_edit {
            let elapsed = self
                .account
                .last_edit
                .and_then(|t| now.checked_duration_since(t))
                .unwrap_or(Duration::from_secs(0));
            consider(Duration::from_millis(DEBOUNCE_MS).saturating_sub(elapsed));
        } else if let Some(last) = self.account.last_attempt {
            let elapsed = now.duration_since(last);
            consider(Duration::from_millis(POLL_MS).saturating_sub(elapsed));
        }
        if let Some(w) = wait {
            ctx.request_repaint_after(w);
            Some(w)
        } else {
            None
        }
    }
}

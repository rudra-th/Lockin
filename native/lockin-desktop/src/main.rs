#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod account;
mod ai;
mod ai_ui;
mod app;
mod auth;
mod cloud;
mod sync;
mod guard;
mod shell;
mod store;
mod theme;
mod views;
mod widgets;

use app::App;
use eframe::egui;
use std::sync::Arc;

fn load_icon() -> Option<Arc<egui::IconData>> {
    let bytes = include_bytes!("../../../desktop/src-tauri/icons/128x128.png");
    let img = image::load_from_memory(bytes).ok()?.to_rgba8();
    let (width, height) = img.dimensions();
    Some(Arc::new(egui::IconData {
        rgba: img.into_raw(),
        width,
        height,
    }))
}

fn main() -> eframe::Result {
    let demo = std::env::args().any(|a| a == "--demo");
    let qa = demo
        || std::env::var("LOCKIN_SHOT").map(|s| !s.is_empty()).unwrap_or(false)
        || std::env::var("LOCKIN_QUIT_MS").is_ok();
    if shell::claim_instance(qa).is_err() {
        return Ok(());
    }
    let mut viewport = egui::ViewportBuilder::default()
        .with_title("Lockin")
        .with_inner_size([1280.0, 820.0])
        .with_min_inner_size([1040.0, 680.0])
        .with_decorations(false)
        .with_transparent(false)
        .with_resizable(true)
        .with_app_id("com.lockin.desktop");
    if let Some(icon) = load_icon() {
        viewport = viewport.with_icon(icon);
    }
    let options = eframe::NativeOptions {
        viewport,
        ..Default::default()
    };
    eframe::run_native(
        "Lockin",
        options,
        Box::new(move |cc| {
            theme::setup(&cc.egui_ctx);
            Ok(Box::new(App::new(cc, demo)))
        }),
    )
}

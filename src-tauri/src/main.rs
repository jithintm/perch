#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod background;
mod local;
mod notices;
mod outlook;
use tauri::{Manager, RunEvent, WindowEvent};
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(outlook::Outlook::default())
        .invoke_handler(tauri::generate_handler![outlook::outlook_connect, outlook::outlook_get, outlook::outlook_disconnect, outlook::outlook_write, outlook::outlook_action, outlook::outlook_scopes,
            local::cache_save, local::cache_load, local::cache_clear, local::save_attachment, local::body_get, local::body_put, local::body_prune, local::preview_attachment,
            background::login_get, background::login_set, notices::notice_show, notices::notice_take, notices::notice_blocked, notices::notice_settings])
        .setup(|app| {
            local::clear_previews(app.handle());
            background::tray(app.handle())?;
            notices::start(app.handle());
            // Started at login, it waits in the menu bar.
            if !std::env::args().any(|a| a == "--hidden") {
                background::show(app.handle());
            }
            Ok(())
        })
        // Closing the window keeps the app running, so scheduled mail still goes and reminders still ring.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event && window.label() == "main" {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("Perch could not start")
        .run(|app, event| {
            if let RunEvent::Reopen { .. } = event
                && let Some(window) = app.get_webview_window("main")
                && !window.is_visible().unwrap_or(false)
            {
                background::show(app);
            }
        });
}

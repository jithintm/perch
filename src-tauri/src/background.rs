//! Staying around with the window closed: the menu bar item and opening at login.
use std::path::PathBuf;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, WebviewWindow};

pub fn show(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Perch", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Perch", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::new().menu(&menu).tooltip("Perch").on_menu_event(|app, event| match event.id.as_ref() {
        "open" => show(app),
        "quit" => app.exit(0),
        _ => {}
    });
    // A template image: macOS colours it to suit the menu bar.
    tray = tray.icon(tauri::include_image!("./icons/tray.png")).icon_as_template(true);
    tray.build(app)?;
    Ok(())
}

const LABEL: &str = "com.jithintm.letterbox.login";
fn agent(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().home_dir().map_err(|e| e.to_string())?.join("Library/LaunchAgents").join(format!("{LABEL}.plist")))
}
fn mine(caller: &WebviewWindow) -> Result<(), String> {
    if caller.label() == "main" { Ok(()) } else { Err("Not allowed.".to_string()) }
}
fn plist(program: &str) -> String {
    let program = program.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict>\n<key>Label</key><string>{LABEL}</string>\n<key>ProgramArguments</key><array><string>{program}</string><string>--hidden</string></array>\n<key>RunAtLoad</key><true/>\n</dict></plist>\n"
    )
}
#[cfg(test)]
mod tests {
    #[test]
    fn the_login_file_is_one_macos_accepts() {
        use std::io::Write;
        let mut lint = std::process::Command::new("/usr/bin/plutil").args(["-lint", "-"]).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).spawn().unwrap();
        lint.stdin.take().unwrap().write_all(super::plist("/Applications/A & <B>.app/x").as_bytes()).unwrap();
        assert!(lint.wait().unwrap().success());
    }
}

#[tauri::command]
pub fn login_get(caller: WebviewWindow, app: AppHandle) -> Result<bool, String> {
    mine(&caller)?;
    Ok(agent(&app)?.exists())
}
#[tauri::command]
pub fn login_set(on: bool, caller: WebviewWindow, app: AppHandle) -> Result<(), String> {
    mine(&caller)?;
    let path = agent(&app)?;
    if !on {
        return match std::fs::remove_file(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        };
    }
    let program = std::env::current_exe().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(path.parent().ok_or("No folder for it.")?).map_err(|e| e.to_string())?;
    std::fs::write(path, plist(&program.to_string_lossy())).map_err(|e| e.to_string())
}

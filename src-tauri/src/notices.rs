//! System notifications. A click comes back to the app; a meeting can be joined from the notice itself.
use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, ProtocolObject};
use objc2::{AllocAnyThread, define_class, msg_send};
use objc2_foundation::{NSArray, NSBundle, NSError, NSObject, NSObjectProtocol, NSSet, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification, UNNotificationAction, UNNotificationActionOptions, UNNotificationCategory,
    UNNotificationCategoryOptions, UNAuthorizationStatus, UNNotificationDefaultActionIdentifier, UNNotificationSettings, UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
    UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use std::ptr::NonNull;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

/// What a notice is about. It travels as the notice's identifier, so a click still knows after a relaunch.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
pub struct About {
    pub kind: String,
    pub key: String,
    pub join: Option<String>,
    /// A sign-in code, put on the clipboard by the Copy code button.
    #[serde(default)]
    pub code: Option<String>,
    /// A sign-in link, opened by the Open link button.
    #[serde(default)]
    pub link: Option<String>,
}

/// What a code may be made of, so that nothing else can be put on the clipboard from a notice.
fn plain_code(code: &str) -> bool {
    (4..=12).contains(&code.len()) && code.chars().all(|c| c.is_ascii_alphanumeric())
}

fn copy(text: &str) {
    use std::io::Write;
    let Ok(mut child) = std::process::Command::new("/usr/bin/pbcopy").stdin(std::process::Stdio::piped()).spawn() else { return };
    if let Some(mut pipe) = child.stdin.take() {
        let _ = pipe.write_all(text.as_bytes());
    }
    let _ = child.wait();
}

static APP: OnceLock<AppHandle> = OnceLock::new();
/// The last click, kept until the page asks: at launch it is not listening yet.
static CLICKED: Mutex<Option<About>> = Mutex::new(None);

/// Only a web address is ever opened from a notice.
fn web(link: &str) -> bool {
    link.starts_with("https://") || link.starts_with("http://")
}

fn clicked(identifier: &str, action: &str) {
    let (Some(app), Ok(about)) = (APP.get(), serde_json::from_str::<About>(identifier)) else { return };
    // SAFETY: a constant exported by the framework.
    let plain = action == unsafe { UNNotificationDefaultActionIdentifier }.to_string();
    if action == "join" {
        if let Some(link) = about.join.as_deref().filter(|l| web(l)) {
            let _ = app.opener().open_url(link, None::<&str>);
        }
    } else if action == "copy" {
        if let Some(code) = about.code.as_deref().filter(|c| plain_code(c)) {
            copy(code);
        }
    } else if action == "link" {
        if let Some(link) = about.link.as_deref().filter(|l| l.starts_with("https://")) {
            let _ = app.opener().open_url(link, None::<&str>);
        }
    } else if plain {
        *CLICKED.lock().unwrap_or_else(|e| e.into_inner()) = Some(about);
        crate::background::show(app);
        let _ = app.emit("notice", ());
    }
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and this keeps no state.
    #[unsafe(super(NSObject))]
    #[name = "PerchNotices"]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        /// Shown even while Perch is the app in front.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn present(&self, _: &UNUserNotificationCenter, _: &UNNotification, done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>) {
            done.call((UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List | UNNotificationPresentationOptions::Sound,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn respond(&self, _: &UNUserNotificationCenter, response: &UNNotificationResponse, done: &DynBlock<dyn Fn()>) {
            clicked(&response.notification().request().identifier().to_string(), &response.actionIdentifier().to_string());
            done.call(());
        }
    }
);

/// The centre exists only for an app in a bundle; asking for it outside one ends the process.
fn centre() -> Option<Retained<UNUserNotificationCenter>> {
    NSBundle::mainBundle().bundleIdentifier().map(|_| UNUserNotificationCenter::currentNotificationCenter())
}

pub fn start(app: &AppHandle) {
    let Some(centre) = centre() else { return };
    let _ = APP.set(app.clone());
    // SAFETY: `init` on a new NSObject subclass with no instance variables.
    let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
    centre.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // The centre holds it weakly and lives as long as the app does.
    std::mem::forget(delegate);
    let join = UNNotificationAction::actionWithIdentifier_title_options(&NSString::from_str("join"), &NSString::from_str("Join"), UNNotificationActionOptions::Foreground);
    let meeting = UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(&NSString::from_str("meeting"), &NSArray::from_retained_slice(&[join]), &NSArray::new(), UNNotificationCategoryOptions::empty());
    // Copying needs no window brought forward; opening a link does.
    let button = |id: &str, title: &str, options| UNNotificationAction::actionWithIdentifier_title_options(&NSString::from_str(id), &NSString::from_str(title), options);
    let category = |id: &str, actions: &[Retained<UNNotificationAction>]| UNNotificationCategory::categoryWithIdentifier_actions_intentIdentifiers_options(&NSString::from_str(id), &NSArray::from_retained_slice(actions), &NSArray::new(), UNNotificationCategoryOptions::empty());
    let copy = button("copy", "Copy code", UNNotificationActionOptions::empty());
    let open = button("link", "Open link", UNNotificationActionOptions::Foreground);
    let code = category("code", std::slice::from_ref(&copy));
    let link = category("link", std::slice::from_ref(&open));
    let both = category("codelink", &[copy, open]);
    centre.setNotificationCategories(&NSSet::from_retained_slice(&[meeting, code, link, both]));
    let done = RcBlock::new(|granted: Bool, error: *mut NSError| {
        // SAFETY: the framework passes a valid error or null.
        let why = unsafe { error.as_ref() }.map(|e| e.localizedDescription().to_string());
        eprintln!("notifications allowed: {}{}", granted.as_bool(), why.map(|w| format!(" ({w})")).unwrap_or_default());
        if let Some(centre) = self::centre() {
            let seen = RcBlock::new(|settings: NonNull<UNNotificationSettings>| {
                // SAFETY: the framework passes valid settings.
                eprintln!("notification status: {}", unsafe { settings.as_ref() }.authorizationStatus().0);
            });
            centre.getNotificationSettingsWithCompletionHandler(&seen);
        }
    });
    centre.requestAuthorizationWithOptions_completionHandler(UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound | UNAuthorizationOptions::Badge, &done);
}

#[tauri::command]
pub fn notice_show(title: String, subtitle: String, body: String, about: About, caller: WebviewWindow) -> Result<(), String> {
    if caller.label() != "main" {
        return Err("Not allowed.".to_string());
    }
    let centre = centre().ok_or("Notifications need the built app.")?;
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(&title));
    content.setSubtitle(&NSString::from_str(&subtitle));
    content.setBody(&NSString::from_str(&body));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    let code = about.code.as_deref().is_some_and(plain_code);
    let link = about.link.as_deref().is_some_and(|l| l.starts_with("https://"));
    let category = match (about.join.as_deref().is_some_and(web), code, link) {
        (true, ..) => Some("meeting"),
        (_, true, true) => Some("codelink"),
        (_, true, false) => Some("code"),
        (_, false, true) => Some("link"),
        _ => None,
    };
    if let Some(category) = category {
        content.setCategoryIdentifier(&NSString::from_str(category));
    }
    let identifier = serde_json::to_string(&about).map_err(|e| e.to_string())?;
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&NSString::from_str(&identifier), &content, None);
    let done = RcBlock::new(|error: *mut NSError| {
        // SAFETY: the framework passes a valid error or null.
        if let Some(e) = unsafe { error.as_ref() } {
            eprintln!("notification refused: {}", e.localizedDescription());
        }
    });
    centre.addNotificationRequest_withCompletionHandler(&request, Some(&done));
    Ok(())
}

/// Whether macOS has been told not to show these.
#[tauri::command]
pub async fn notice_blocked(caller: WebviewWindow) -> Result<bool, String> {
    if caller.label() != "main" {
        return Err("Not allowed.".to_string());
    }
    let Some(centre) = centre() else { return Ok(false) };
    let (tell, told) = std::sync::mpsc::channel();
    let done = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
        // SAFETY: the framework passes valid settings.
        let _ = tell.send(unsafe { settings.as_ref() }.authorizationStatus() == UNAuthorizationStatus::Denied);
    });
    centre.getNotificationSettingsWithCompletionHandler(&done);
    told.recv_timeout(std::time::Duration::from_secs(3)).map_err(|e| e.to_string())
}

/// The page of System Settings where they are allowed.
#[tauri::command]
pub fn notice_settings(caller: WebviewWindow, app: AppHandle) -> Result<(), String> {
    if caller.label() != "main" {
        return Err("Not allowed.".to_string());
    }
    app.opener().open_url("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.jithintm.letterbox", None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn notice_take(caller: WebviewWindow) -> Option<About> {
    if caller.label() != "main" {
        return None;
    }
    CLICKED.lock().unwrap_or_else(|e| e.into_inner()).take()
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_web_links_are_opened_and_what_a_notice_is_about_survives_the_trip() {
        assert!(super::web("https://teams.microsoft.com/l/x"));
        assert!(!super::web("file:///etc/passwd") && !super::web("javascript:1"));
        assert!(super::plain_code("482913") && !super::plain_code("rm -rf /") && !super::plain_code("123"));
        let about = super::About { kind: "meeting".into(), key: "a\"b".into(), join: None, code: None, link: None };
        assert_eq!(serde_json::from_str::<super::About>(&serde_json::to_string(&about).unwrap()).unwrap(), about);
    }
}

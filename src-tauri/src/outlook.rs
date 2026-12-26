//! Access to the signed-in Outlook mailbox. The token stays in this process: the app's own page never sees it and nothing
//! writes it down. Requests go only under /api/v2.0/me on outlook.live.com, and only the changes listed in `allowed`.
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const HOST: &str = "outlook.live.com";
const WINDOW: &str = "outlook";
/// The sign-in window keeps its cookies apart from the app, so they can be cleared on their own.
const STORE: [u8; 16] = *b"letterbox-outlk1";
const SAFARI: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

#[derive(Clone)]
struct Session { token: String, anchor: String, cookies: String, scopes: Vec<String> }
#[derive(Default)]
pub struct Outlook(Mutex<Option<Session>>);

#[derive(serde::Deserialize)]
struct Found { token: String, anchor: String, #[serde(default)] scopes: Vec<String> }

fn window(app: &AppHandle, visible: bool) -> Result<WebviewWindow, String> {
    if let Some(open) = app.get_webview_window(WINDOW) {
        return Ok(open);
    }
    let start = Url::parse("https://outlook.live.com/owa/?nlp=1").map_err(|e| e.to_string())?;
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(start))
        .title("Sign in to Outlook")
        .inner_size(520.0, 720.0)
        .visible(visible)
        .user_agent(SAFARI)
        .profile_identifier(STORE)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .build()
        .map_err(|e| e.to_string())
}

/// Only the app's own page may ask: never the sign-in window, which shows somebody else's site.
fn mine(caller: &WebviewWindow) -> Result<(), String> {
    if caller.label() == "main" { Ok(()) } else { Err("Not allowed.".to_string()) }
}

fn look(window: &WebviewWindow) -> Option<Found> {
    let (send, receive) = mpsc::channel();
    window.eval_with_callback(include_str!("token.js"), move |out| { let _ = send.send(out); }).ok()?;
    serde_json::from_str::<Option<Found>>(&receive.recv_timeout(Duration::from_secs(3)).ok()?).ok()?
}

/// Signs in with what the window already remembers. It is shown only if that is not enough, and never when `quiet`:
/// a check running in the background must not take the focus.
#[tauri::command]
pub async fn outlook_connect(quiet: bool, caller: WebviewWindow, app: AppHandle, state: State<'_, Outlook>) -> Result<(), String> {
    mine(&caller)?;
    *state.0.lock().unwrap() = None;
    let page = window(&app, false)?;
    let session = tauri::async_runtime::spawn_blocking(move || {
        let started = Instant::now();
        let mut shown = false;
        loop {
            std::thread::sleep(Duration::from_millis(700));
            if page.app_handle().get_webview_window(WINDOW).is_none() {
                return Err("The sign-in window was closed.".to_string());
            }
            if let Some(Found { token, anchor, scopes }) = look(&page) {
                let address = Url::parse("https://outlook.live.com/").map_err(|e| e.to_string())?;
                let cookies = page.cookies_for_url(address).map_err(|e| e.to_string())?;
                let cookies = cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; ");
                // An Outlook page left running would cost the memory and speed this app exists to save.
                let _ = page.destroy();
                return Ok(Session { token, anchor, cookies, scopes });
            }
            // Somewhere other than the mailbox means a sign-in page is waiting for the user.
            let elsewhere = started.elapsed() > Duration::from_secs(3) && page.url().is_ok_and(|u| u.host_str().is_some_and(|h| h != HOST));
            if quiet && (elsewhere || started.elapsed() > Duration::from_secs(30)) {
                let _ = page.destroy();
                return Err("Sign in again".to_string());
            }
            if !quiet && !shown && (elsewhere || started.elapsed() > Duration::from_secs(15)) {
                shown = true;
                let _ = page.show();
                let _ = page.set_focus();
            }
            // Outlook may not make the permission to read mail until a message is opened.
            if shown && page.url().is_ok_and(|u| u.host_str() == Some(HOST)) {
                let _ = page.set_title("Open any message to finish connecting");
            }
            if started.elapsed() > Duration::from_secs(600) {
                let _ = page.destroy();
                return Err("Sign-in took too long.".to_string());
            }
        }
    })
    .await
    .map_err(|e| e.to_string())??;
    *state.0.lock().unwrap() = Some(session);
    Ok(())
}

/// The one address a request may go to. `path` is what follows /me.
fn address(path: &str) -> Result<Url, String> {
    let url = Url::parse(&format!("https://{HOST}/api/v2.0/me{path}")).map_err(|e| e.to_string())?;
    let below = url.path() == "/api/v2.0/me" || url.path().starts_with("/api/v2.0/me/");
    if (path.is_empty() || path.starts_with('/') || path.starts_with('?')) && url.scheme() == "https" && url.host_str() == Some(HOST) && below {
        Ok(url)
    } else {
        Err("That address is not allowed.".to_string())
    }
}

/// The documented calls this app makes to change something, and no others. Mail already in the mailbox is changed
/// through `outlook_action`: the sign-in does not carry the permission these calls would need for that.
fn allowed(method: &str, path: &str) -> bool {
    let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    // An Outlook id, as the app encodes it: base64 characters, with `=`, `+` and `/` possibly escaped.
    let id = |s: &str| {
        let plain = s.replace("%3D", "").replace("%2B", "").replace("%2F", "");
        !s.is_empty() && plain.chars().all(|c| c.is_ascii_alphanumeric() || "-_=".contains(c))
    };
    match (method, parts.as_slice()) {
        ("POST", ["sendmail"]) | ("POST", ["events"]) | ("POST", ["MailFolders", "inbox", "messagerules"]) => true,
        ("PATCH" | "DELETE", ["MailFolders", "inbox", "messagerules", one]) => id(one),
        ("PATCH" | "DELETE", ["events", one]) => id(one),
        ("POST", ["messages", one, what]) => id(one) && ["reply", "replyall", "forward"].contains(what),
        ("POST", ["events", one, what]) => id(one) && ["accept", "decline", "tentativelyaccept"].contains(what),
        _ => false,
    }
}

/// A rule may sort, mark and delete. It may never forward or redirect: that would send mail somewhere unseen.
fn tame(body: &serde_json::Value) -> bool {
    const SORTING: [&str; 6] = ["MoveToFolder", "Delete", "MarkAsRead", "MarkImportance", "AssignCategories", "StopProcessingRules"];
    body.get("Actions").is_none_or(|a| a.as_object().is_some_and(|a| a.keys().all(|k| SORTING.contains(&k.as_str()))))
}

/// Outlook on the web changes mail through these. Only moving, deleting and the three marks are passed on: nothing
/// that writes a message or sends one.
fn harmless(action: &str, body: &serde_json::Value) -> bool {
    let request = &body["Body"];
    let kind = |name: &str| request["__type"].as_str() == Some(&format!("{name}Request:#Exchange"));
    match action {
        "MoveItem" => kind("MoveItem"),
        "DeleteItem" => kind("DeleteItem") && request["SendMeetingCancellations"].as_str() == Some("SendToNone"),
        "UpdateItem" => {
            kind("UpdateItem")
                && request["MessageDisposition"].as_str() == Some("SaveOnly")
                && request["ItemChanges"].as_array().is_some_and(|changes| {
                    changes.iter().all(|c| c["Updates"].as_array().is_some_and(|updates| updates.iter().all(|u| u["Path"]["FieldURI"].as_str().is_some_and(|f| ["IsRead", "Flag", "Categories", "Importance"].contains(&f)))))
                })
        }
        _ => false,
    }
}

/// While the app is being tested against a real mailbox, mail and invitations may reach one address only.
fn only_to() -> Option<String> {
    std::env::var("PERCH_ONLY_TO").ok().filter(|v| !v.is_empty())
}
fn addresses(value: &serde_json::Value, out: &mut Vec<String>) {
    match value {
        serde_json::Value::Object(map) => map.iter().for_each(|(k, v)| match v.as_str() {
            Some(a) if k == "Address" => out.push(a.to_lowercase()),
            _ => addresses(v, out),
        }),
        serde_json::Value::Array(list) => list.iter().for_each(|v| addresses(v, out)),
        _ => {}
    }
}
/// Every address found is one of those allowed.
fn addresses_are(value: &serde_json::Value, only: &[&str]) -> bool {
    let mut found = Vec::new();
    addresses(value, &mut found);
    found.iter().all(|a| only.iter().any(|o| a.eq_ignore_ascii_case(o)))
}

/// A test run may send only what is addressed to the one address. A reply or forward also takes recipients from the
/// original, so that is read back and may hold nothing but that address and the sender's own.
fn test_allows(session: &Session, only: &str, path: &str, body: &serde_json::Value) -> Result<(), String> {
    let refuse = || Err("Testing: only one address may be written to.".to_string());
    if !addresses_are(body, &[only]) {
        return refuse();
    }
    let answering = ["/reply", "/replyall", "/forward"].iter().find_map(|end| path.strip_suffix(end));
    if path == "/sendmail" || answering.is_some() {
        let mut to = Vec::new();
        addresses(body, &mut to);
        if to.is_empty() {
            return refuse();
        }
    }
    if let Some(original) = answering {
        let me: serde_json::Value = serde_json::from_str(&request(session, "GET", &address("")?, None)?).map_err(|e| e.to_string())?;
        let me = me["EmailAddress"].as_str().unwrap_or_default().to_string();
        let found: serde_json::Value = serde_json::from_str(&request(session, "GET", &address(&format!("{original}?$select=From,ReplyTo,ToRecipients,CcRecipients,BccRecipients"))?, None)?).map_err(|e| e.to_string())?;
        if !addresses_are(&found, &[only, &me]) {
            return refuse();
        }
    }
    Ok(())
}

/// "offline": the request certainly never left, so trying again is safe. "lost": it may have arrived, and only what
/// does no harm when repeated may be tried again. A send is never repeated after that.
fn transport(method: &str, error: &ureq::Error) -> String {
    use std::io::ErrorKind;
    let never = match error {
        ureq::Error::HostNotFound | ureq::Error::ConnectionFailed => true,
        ureq::Error::Io(e) => e.kind() == ErrorKind::ConnectionRefused || e.to_string().contains("failed to lookup address"),
        _ => false,
    };
    match error {
        _ if never => "offline".to_string(),
        // Reading changes nothing, so a failed read is simply not reached.
        ureq::Error::Io(_) | ureq::Error::Timeout(_) if method == "GET" => "offline".to_string(),
        ureq::Error::Io(_) | ureq::Error::Timeout(_) => "lost".to_string(),
        other => other.to_string(),
    }
}

fn request(session: &Session, method: &str, url: &Url, body: Option<&str>) -> Result<String, String> {
    request_as(session, method, url, body, None)
}
fn request_as(session: &Session, method: &str, url: &Url, body: Option<&str>, action: Option<&str>) -> Result<String, String> {
    use ureq::http::Request;
    // One for the life of the app: a connection that is kept open saves setting one up for every request.
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    let agent = AGENT.get_or_init(|| ureq::Agent::config_builder().max_redirects(0).http_status_as_error(false).allow_non_standard_methods(true).max_idle_age(Duration::from_secs(90)).max_idle_connections_per_host(6).timeout_global(Some(Duration::from_secs(60))).build().into());
    let mut request = Request::builder()
        .method(method)
        .uri(url.as_str())
        .header("Authorization", format!("Bearer {}", session.token))
        .header("Cookie", &session.cookies)
        .header("x-anchormailbox", format!("CID:{}", session.anchor))
        .header("User-Agent", SAFARI)
        .header("Accept", "application/json")
        ;
    request = request.header("Content-Type", "application/json; charset=utf-8");
    if let Some(action) = action {
        request = request.header("action", action);
    }
    let request = request
        // Bodies are sent even when empty: the server wants a length on every POST.
        .body(body.unwrap_or("").to_string())
        .map_err(|e| e.to_string())?;
    let mut response = agent.run(request).map_err(|e| transport(method, &e))?;
    let status = response.status().as_u16();
    let text = response.body_mut().with_config().limit(48 * 1024 * 1024).read_to_string().map_err(|e| e.to_string())?;
    // What was changed is noted by kind and status only.
    if method != "GET" && (200..300).contains(&status) {
        eprintln!("outlook {method}: {status}");
    }
    if !(200..300).contains(&status) {
        // The server's own short error code, never the content of anything.
        let code = serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|v| v["error"]["code"].as_str().map(str::to_string)).unwrap_or_default();
        eprintln!("outlook {method}: {status} {code}");
        // Outlook answers an ended session in more than one way.
        return Err(if status == 401 || status == 440 || status == 302 { "401".to_string() } else { format!("{status} {code}") });
    }
    Ok(text)
}

#[tauri::command]
pub async fn outlook_get(path: String, caller: WebviewWindow, state: State<'_, Outlook>) -> Result<String, String> {
    mine(&caller)?;
    let session = state.0.lock().unwrap().clone().ok_or("401")?;
    let url = address(&path)?;
    tauri::async_runtime::spawn_blocking(move || request(&session, "GET", &url, None)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn outlook_write(method: String, path: String, body: Option<String>, caller: WebviewWindow, state: State<'_, Outlook>) -> Result<String, String> {
    mine(&caller)?;
    if !allowed(&method, &path) {
        return Err("That change is not allowed.".to_string());
    }
    if path.contains("messagerules") && method != "DELETE" && !body.as_deref().and_then(|b| serde_json::from_str(b).ok()).is_some_and(|b| tame(&b)) {
        return Err("That rule is not allowed.".to_string());
    }
    let session = state.0.lock().unwrap().clone().ok_or("401")?;
    let url = address(&path)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(only) = only_to() {
            let parsed = body.as_deref().map(serde_json::from_str::<serde_json::Value>).transpose().map_err(|e| e.to_string())?;
            if let Some(body) = parsed {
                test_allows(&session, &only, &path, &body)?;
            }
        }
        request(&session, &method, &url, body.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Moves, deletes and marks mail the way Outlook on the web does. It answers 200 even when it refuses, so the
/// answer is read for that.
#[tauri::command]
pub async fn outlook_action(action: String, body: String, caller: WebviewWindow, state: State<'_, Outlook>) -> Result<String, String> {
    mine(&caller)?;
    let parsed: serde_json::Value = serde_json::from_str(&body).map_err(|e| e.to_string())?;
    if !harmless(&action, &parsed) {
        return Err("That change is not allowed.".to_string());
    }
    let session = state.0.lock().unwrap().clone().ok_or("401")?;
    let url = Url::parse(&format!("https://{HOST}/owa/0/service.svc?action={action}")).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let text = request_as(&session, "POST", &url, Some(&body), Some(&action))?;
        let answer: serde_json::Value = serde_json::from_str(&text).map_err(|_| "Outlook gave no answer that can be read.".to_string())?;
        let items = answer["Body"]["ResponseMessages"]["Items"].as_array().cloned().unwrap_or_default();
        let bad = items.iter().find(|i| i["ResponseClass"].as_str() != Some("Success"));
        if items.is_empty() || bad.is_some() {
            let code = bad.and_then(|i| i["ResponseCode"].as_str()).unwrap_or("no result");
            eprintln!("outlook {action}: {code}");
            return Err(code.to_string());
        }
        Ok(text)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What the sign-in allows, by name.
#[tauri::command]
pub fn outlook_scopes(caller: WebviewWindow, state: State<'_, Outlook>) -> Result<Vec<String>, String> {
    mine(&caller)?;
    Ok(state.0.lock().unwrap().as_ref().map(|s| s.scopes.clone()).unwrap_or_default())
}

/// Forgets the token and everything the sign-in window kept.
#[tauri::command]
pub async fn outlook_disconnect(caller: WebviewWindow, app: AppHandle, state: State<'_, Outlook>) -> Result<(), String> {
    mine(&caller)?;
    *state.0.lock().unwrap() = None;
    // A blank page, so that Outlook does not load and write back what is being cleared.
    if let Some(open) = app.get_webview_window(WINDOW) {
        let _ = open.destroy();
    }
    let page = WebviewWindowBuilder::new(&app, "outlook-clear", WebviewUrl::External(Url::parse("about:blank").map_err(|e| e.to_string())?))
        .visible(false)
        .profile_identifier(STORE)
        .build()
        .map_err(|e| e.to_string())?;
    page.clear_all_browsing_data().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_millis(800));
        let _ = page.destroy();
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_a_request_that_never_left_is_called_offline() {
        use std::io::{Error, ErrorKind};
        let io = |k: ErrorKind| ureq::Error::Io(Error::from(k));
        assert_eq!(super::transport("POST", &ureq::Error::HostNotFound), "offline");
        assert_eq!(super::transport("POST", &io(ErrorKind::ConnectionRefused)), "offline");
        assert_eq!(super::transport("POST", &io(ErrorKind::ConnectionReset)), "lost");
        assert_eq!(super::transport("POST", &io(ErrorKind::NetworkUnreachable)), "lost");
        assert_eq!(super::transport("GET", &io(ErrorKind::NetworkUnreachable)), "offline");
    }

    #[test]
    fn a_rule_may_not_send_mail_anywhere() {
        let rule = |actions: serde_json::Value| serde_json::json!({ "Actions": actions });
        assert!(super::tame(&rule(serde_json::json!({ "MoveToFolder": "x", "MarkAsRead": true }))));
        assert!(!super::tame(&rule(serde_json::json!({ "ForwardTo": [] }))));
        assert!(!super::tame(&rule(serde_json::json!({ "RedirectTo": [] }))));
        assert!(super::tame(&serde_json::json!({ "IsEnabled": false })));
    }
    use super::address;
    use super::{addresses_are, allowed, harmless};
    use serde_json::json;
    #[test]
    fn only_listed_changes_are_made() {
        assert!(allowed("POST", "/sendmail"));
        assert!(allowed("POST", "/messages/AQMk-x_%3D/replyall"));
        assert!(allowed("DELETE", "/events/AQMk"));
        for (m, p) in [("DELETE", "/MailFolders/inbox"), ("PATCH", "/MailboxSettings"), ("PATCH", "/messages/a"), ("DELETE", "/messages/a"), ("POST", "/messages/a%2e%2e/reply"), ("PATCH", "/events/a?x=1"), ("PUT", "/events/a")] {
            assert!(!allowed(m, p), "{m} {p}");
        }
    }
    #[test]
    fn the_web_endpoint_can_only_mark_move_and_delete() {
        let update = |disposition: &str, field: &str| json!({"Body": {"__type": "UpdateItemRequest:#Exchange", "MessageDisposition": disposition, "ItemChanges": [{"Updates": [{"Path": {"FieldURI": field}}]}]}});
        assert!(harmless("UpdateItem", &update("SaveOnly", "IsRead")));
        assert!(!harmless("UpdateItem", &update("SendAndSaveCopy", "IsRead")));
        assert!(!harmless("UpdateItem", &update("SaveOnly", "ToRecipients")));
        assert!(!harmless("CreateItem", &json!({"Body": {"__type": "CreateItemRequest:#Exchange"}})));
        assert!(!harmless("MoveItem", &json!({"Body": {"__type": "CreateItemRequest:#Exchange"}})));
    }
    #[test]
    fn a_test_run_reaches_one_address() {
        let one = json!({"ToRecipients": [{"EmailAddress": {"Address": "A@x.test"}}]});
        let two = json!({"ToRecipients": [{"EmailAddress": {"Address": "a@x.test"}}], "BccRecipients": [{"EmailAddress": {"Address": "b@x.test"}}]});
        assert!(addresses_are(&one, &["a@x.test"]));
        assert!(!addresses_are(&two, &["a@x.test"]));
    }
    #[test]
    fn only_the_signed_in_mailbox_can_be_asked() {
        assert!(address("/MailFolders/inbox/messages?$top=5").is_ok());
        assert!(address("").is_ok());
        for bad in ["/../users/x", "/%2e%2e/%2e%2e/owa", "@evil.test/", ".evil.test/", "x/y", "/..\\..\\owa"] {
            assert!(address(bad).is_err(), "{bad}");
        }
    }
}

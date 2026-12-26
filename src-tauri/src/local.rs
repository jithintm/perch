//! What is kept on this Mac: the mail cache, encrypted with a key held in the Keychain, and saved attachments.
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::{engine::general_purpose::STANDARD, Engine};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewWindow};

fn mine(caller: &WebviewWindow) -> Result<(), String> {
    if caller.label() == "main" { Ok(()) } else { Err("Not allowed.".to_string()) }
}
const SERVICE: &str = "com.jithintm.letterbox";
const ACCOUNT: &str = "cache-key";

/// The key is kept in the login Keychain through Apple's `security` tool. The Keychain trusts an app by its signature,
/// and without a paid certificate every new build is a stranger that has to ask; the tool never changes. The price:
/// another program run by this user could ask the tool for the key without being stopped.
fn security(args: &[&str], input: Option<&str>) -> Result<std::process::Output, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    let mut child = Command::new("/usr/bin/security")
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    if let Some(mut pipe) = child.stdin.take() {
        pipe.write_all(input.unwrap_or("").as_bytes()).map_err(|e| e.to_string())?;
    }
    child.wait_with_output().map_err(|e| e.to_string())
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn unhex(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if text.len() != 64 || !text.is_ascii() {
        return None;
    }
    (0..32).map(|i| u8::from_str_radix(&text[i * 2..i * 2 + 2], 16).ok()).collect()
}
/// The key is made once. If it can't be kept, there is no cache: mail is never written unsealed.
static KEY: Mutex<Option<Vec<u8>>> = Mutex::new(None);
fn cipher() -> Result<Aes256Gcm, String> {
    let mut held = KEY.lock().map_err(|e| e.to_string())?;
    if held.is_none() {
        let found = security(&["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"], None)?;
        *held = Some(match unhex(&String::from_utf8_lossy(&found.stdout)) {
            Some(key) if found.status.success() => key,
            // 44 is "there is no such item". Anything else must not lead to a new key over the old one.
            _ if found.status.code() == Some(44) => {
                let mut key = vec![0u8; 32];
                getrandom::fill(&mut key).map_err(|e| e.to_string())?;
                // Given on standard input, so it never shows in the list of running programs.
                let line = format!("add-generic-password -s {SERVICE} -a {ACCOUNT} -w {}\n", hex(&key));
                if !security(&["-i"], Some(&line))?.status.success() {
                    return Err("The key could not be kept in the Keychain.".to_string());
                }
                key
            }
            _ => return Err("The Keychain did not give the key.".to_string()),
        });
    }
    Aes256Gcm::new_from_slice(held.as_ref().ok_or("No key.")?).map_err(|e| e.to_string())
}
fn seal(cipher: &Aes256Gcm, plain: &[u8]) -> Result<Vec<u8>, String> {
    let mut nonce = [0u8; 12];
    getrandom::fill(&mut nonce).map_err(|e| e.to_string())?;
    let mut out = nonce.to_vec();
    out.extend(cipher.encrypt(Nonce::from_slice(&nonce), plain).map_err(|e| e.to_string())?);
    Ok(out)
}
fn unseal(cipher: &Aes256Gcm, sealed: &[u8]) -> Option<Vec<u8>> {
    let (nonce, rest) = sealed.split_at_checked(12)?;
    cipher.decrypt(Nonce::from_slice(nonce), rest).ok()
}
fn file(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("mail.sealed"))
}

#[tauri::command]
pub async fn cache_save(data: String, caller: WebviewWindow, app: AppHandle) -> Result<(), String> {
    mine(&caller)?;
    let path = file(&app)?;
    // Written beside and then swapped in: a quit half way must not leave half a file.
    let new = path.with_extension("new");
    std::fs::write(&new, seal(&cipher()?, data.as_bytes())?).map_err(|e| e.to_string())?;
    std::fs::rename(new, path).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn cache_load(caller: WebviewWindow, app: AppHandle) -> Result<Option<String>, String> {
    mine(&caller)?;
    let Ok(sealed) = std::fs::read(file(&app)?) else { return Ok(None) };
    let cipher = cipher()?;
    let Some(plain) = unseal(&cipher, &sealed) else {
        // Kept for a look later, and out of the way so that saving can carry on.
        let _ = std::fs::rename(file(&app)?, file(&app)?.with_extension("unreadable"));
        return Err("unreadable".to_string());
    };
    String::from_utf8(plain).map(Some).map_err(|e| e.to_string())
}
#[tauri::command]
pub async fn cache_clear(caller: WebviewWindow, app: AppHandle) -> Result<(), String> {
    mine(&caller)?;
    let _ = std::fs::remove_file(file(&app)?);
    let _ = std::fs::remove_dir_all(bodies(&app)?);
    clear_previews(&app);
    let _ = security(&["delete-generic-password", "-s", SERVICE, "-a", ACCOUNT], None);
    // A key still held here would seal the next file with something nobody has kept.
    *KEY.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

/* Mail bodies, sealed one to a file, so a mail opens at once and without a network. */
const MOST_BODIES: usize = 4000;
fn bodies(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(file(app)?.with_file_name("bodies"))
}
/// A short file name for a long id. The id is kept inside and checked, so a clash only means fetching again.
fn named(id: &str) -> String {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    id.hash(&mut h);
    format!("{:016x}", h.finish())
}
#[tauri::command]
pub async fn body_get(id: String, caller: WebviewWindow, app: AppHandle) -> Result<Option<String>, String> {
    mine(&caller)?;
    let Ok(sealed) = std::fs::read(bodies(&app)?.join(named(&id))) else { return Ok(None) };
    let text = unseal(&cipher()?, &sealed).and_then(|p| String::from_utf8(p).ok());
    Ok(text.and_then(|t| t.split_once('\n').filter(|(kept, _)| *kept == id).map(|(_, body)| body.to_string())))
}
#[tauri::command]
pub async fn body_put(id: String, data: String, caller: WebviewWindow, app: AppHandle) -> Result<(), String> {
    mine(&caller)?;
    let dir = bodies(&app)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let sealed = seal(&cipher()?, format!("{id}\n{data}").as_bytes())?;
    let path = dir.join(named(&id));
    let new = path.with_extension("new");
    std::fs::write(&new, sealed).map_err(|e| e.to_string())?;
    std::fs::rename(new, path).map_err(|e| e.to_string())
}
/// Keeps the newest. Asked for once a launch.
#[tauri::command]
pub async fn body_prune(caller: WebviewWindow, app: AppHandle) -> Result<(), String> {
    mine(&caller)?;
    let Ok(entries) = std::fs::read_dir(bodies(&app)?) else { return Ok(()) };
    let mut files: Vec<_> = entries.filter_map(|e| e.ok()).filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path()))).collect();
    files.sort_by_key(|(when, _)| std::cmp::Reverse(*when));
    for (_, path) in files.into_iter().skip(MOST_BODIES) {
        let _ = std::fs::remove_file(path);
    }
    Ok(())
}

/// A file name from somebody else's mail, made safe to create: no folders, no hidden files, no control characters.
fn safe(name: &str) -> String {
    let kept: String = name.chars().filter(|c| !c.is_control() && !"/\\:".contains(*c)).collect();
    let kept = kept.trim().trim_start_matches('.');
    if kept.is_empty() { "attachment".to_string() } else { kept.chars().take(120).collect() }
}
/// Marks a file as one that came from outside, so macOS warns before running it, as it does for a download.
fn quarantine(path: &std::path::Path) {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let _ = std::process::Command::new("/usr/bin/xattr").args(["-w", "com.apple.quarantine", &format!("0081;{now:x};Perch;")]).arg(path).status();
}

/// Saves into Downloads beside whatever is there, and opens nothing.
#[tauri::command]
pub async fn save_attachment(name: String, data: String, caller: WebviewWindow, app: AppHandle) -> Result<String, String> {
    use std::io::Write;
    mine(&caller)?;
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    let name = safe(&name);
    let (stem, ext) = match name.rsplit_once('.') { Some((s, e)) => (s.to_string(), format!(".{e}")), None => (name.clone(), String::new()) };
    for n in 0..100 {
        let tried = if n == 0 { name.clone() } else { format!("{stem} {n}{ext}") };
        match std::fs::OpenOptions::new().write(true).create_new(true).open(dir.join(&tried)) {
            Ok(mut out) => {
                out.write_all(&bytes).map_err(|e| e.to_string())?;
                quarantine(&dir.join(&tried));
                return Ok(tried);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Too many files with that name.".to_string())
}

/* Looking at an attachment: written to a folder of the app's own, shown by Quick Look, gone at the next launch. */
fn previews(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().app_cache_dir().ok()?.join("preview"))
}
pub fn clear_previews(app: &AppHandle) {
    if let Some(dir) = previews(app) {
        let _ = std::fs::remove_dir_all(dir);
    }
}
#[tauri::command]
pub async fn preview_attachment(name: String, data: String, caller: WebviewWindow, app: AppHandle) -> Result<(), String> {
    mine(&caller)?;
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let dir = previews(&app).ok_or("No folder to show it from.")?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(safe(&name));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    quarantine(&path);
    let mut shown = std::process::Command::new("/usr/bin/qlmanage").arg("-p").arg(&path).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn().map_err(|e| e.to_string())?;
    std::thread::spawn(move || { let _ = shown.wait(); });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn what_is_sealed_opens_again_and_only_with_its_key() {
        let a = Aes256Gcm::new_from_slice(&[1; 32]).unwrap();
        let b = Aes256Gcm::new_from_slice(&[2; 32]).unwrap();
        let sealed = seal(&a, b"mail").unwrap();
        assert!(!sealed.windows(4).any(|w| w == b"mail"));
        assert_eq!(unseal(&a, &sealed).as_deref(), Some(&b"mail"[..]));
        assert_eq!(unseal(&b, &sealed), None);
        assert_ne!(seal(&a, b"mail").unwrap(), sealed);
    }
    #[test]
    fn a_key_survives_being_written_down() {
        assert_eq!(unhex(&format!("{}\n", hex(&[7; 32]))), Some(vec![7; 32]));
        assert_eq!(unhex("zz"), None);
    }
    #[test]
    fn attachment_names_stay_in_downloads() {
        assert_eq!(safe("../../.zshrc"), "zshrc");
        assert_eq!(safe("a/b\\c.pdf"), "abc.pdf");
        assert_eq!(safe("..."), "attachment");
    }
}

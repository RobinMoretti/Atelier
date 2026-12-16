// Google sign-in for a desktop app: PKCE + loopback redirect, one refresh token per account in the OS keychain.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri_plugin_opener::OpenerExt;

// Injected at build time (local env or GitHub secret). Google does not treat a desktop client secret as confidential,
// but keeping it out of the public repo avoids secret-scanning blocks.
const CLIENT_ID: Option<&str> = option_env!("ATELIER_GOOGLE_CLIENT_ID");
const CLIENT_SECRET: Option<&str> = option_env!("ATELIER_GOOGLE_CLIENT_SECRET");
const SCOPES: &str = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/calendar.events";
const SERVICE: &str = "atelier-google";
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

// cached access tokens: (account email, token, valid until)
static TOKENS: Mutex<Vec<(String, String, Instant)>> = Mutex::new(Vec::new());

fn client() -> Result<(&'static str, &'static str), String> {
    match (CLIENT_ID, CLIENT_SECRET) {
        (Some(id), Some(secret)) if !id.is_empty() && !secret.is_empty() => Ok((id, secret)),
        _ => Err("Connexion Google pas encore configurée dans cette version de l'app.".into()),
    }
}

fn entry(name: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

fn random_b64(len: usize) -> Result<String, String> {
    let mut b = vec![0u8; len];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}

pub(crate) fn url_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn url_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%' && i + 2 < b.len()).then(|| std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok())).flatten();
        match (hex, b[i]) {
            (Some(v), _) => {
                out.push(v);
                i += 3;
                continue;
            }
            (None, b'+') => out.push(b' '),
            (None, c) => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// "GET /?state=..&code=.. HTTP/1.1" -> value of `key` in the query string
pub(crate) fn query_param(request_line: &str, key: &str) -> Option<String> {
    let query = request_line.split_whitespace().nth(1)?.split_once('?')?.1;
    query.split('&').find_map(|kv| {
        let (k, v) = kv.split_once('=')?;
        (k == key).then(|| url_decode(v))
    })
}

fn token_request(form: &[(&str, &str)]) -> Result<serde_json::Value, String> {
    match ureq::post("https://oauth2.googleapis.com/token").send_form(form) {
        Ok(r) => r.into_json().map_err(|e| e.to_string()),
        Err(ureq::Error::Status(_, r)) => {
            let body: serde_json::Value = r.into_json().unwrap_or_default();
            Err(body["error"].as_str().unwrap_or("erreur Google").to_string())
        }
        Err(e) => Err(format!("Google injoignable : {e}")),
    }
}

fn cache(email: &str, body: &serde_json::Value) -> Result<String, String> {
    let token = body["access_token"].as_str().ok_or("Réponse Google sans jeton")?.to_string();
    // refresh a minute early so a token never expires mid-request
    let ttl = body["expires_in"].as_u64().unwrap_or(3600).saturating_sub(60);
    let mut tokens = TOKENS.lock().unwrap();
    tokens.retain(|(e, _, _)| e != email);
    tokens.push((email.to_string(), token.clone(), Instant::now() + Duration::from_secs(ttl)));
    Ok(token)
}

fn save_accounts(list: &[String]) -> Result<(), String> {
    entry("accounts")?.set_password(&serde_json::to_string(list).unwrap_or_default()).map_err(|e| format!("Trousseau : {e}"))
}

// Connected account emails. Moves the single-account entries of the first version to the per-account layout.
#[tauri::command]
pub fn google_accounts() -> Vec<String> {
    let mut list: Vec<String> = entry("accounts").ok().and_then(|e| e.get_password().ok()).and_then(|j| serde_json::from_str(&j).ok()).unwrap_or_default();
    if let (Ok(old), Ok(email)) = (entry("refresh_token").and_then(|e| e.get_password().map_err(|e| e.to_string())), entry("email").and_then(|e| e.get_password().map_err(|e| e.to_string()))) {
        if entry(&format!("refresh_token:{email}")).and_then(|e| e.set_password(&old).map_err(|e| e.to_string())).is_ok() {
            if !list.contains(&email) {
                list.push(email);
            }
            if save_accounts(&list).is_ok() {
                for name in ["refresh_token", "email"] {
                    let _ = entry(name).map(|e| e.delete_credential());
                }
            }
        }
    }
    list
}

// Valid access token for one connected account, refreshed from the keychain when needed.
pub fn access_token(email: &str) -> Result<String, String> {
    if let Some((_, t, until)) = TOKENS.lock().unwrap().iter().find(|(e, _, _)| e == email) {
        if Instant::now() < *until {
            return Ok(t.clone());
        }
    }
    let (id, secret) = client()?;
    let refresh = entry(&format!("refresh_token:{email}"))?.get_password().map_err(|_| format!("Compte Google {email} non connecté : connecte-le dans les réglages."))?;
    match token_request(&[("client_id", id), ("client_secret", secret), ("refresh_token", &refresh), ("grant_type", "refresh_token")]) {
        Ok(body) => cache(email, &body),
        // revoked or expired consent: forget it so the UI offers to reconnect
        Err(e) if e == "invalid_grant" => {
            forget(email);
            Err(format!("Accès Google expiré ou retiré pour {email} : reconnecte ce compte."))
        }
        Err(e) => Err(e),
    }
}

fn forget(email: &str) {
    let _ = entry(&format!("refresh_token:{email}")).map(|e| e.delete_credential());
    let list: Vec<String> = google_accounts().into_iter().filter(|e| e != email).collect();
    let _ = save_accounts(&list);
    TOKENS.lock().unwrap().retain(|(e, _, _)| e != email);
}

fn wait_for_redirect(listener: &TcpListener) -> Result<String, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let start = Instant::now();
    loop {
        match listener.accept() {
            Ok((mut stream, _)) => {
                stream.set_nonblocking(false).map_err(|e| e.to_string())?;
                let mut line = String::new();
                BufReader::new(&stream).read_line(&mut line).map_err(|e| e.to_string())?;
                // browsers also ask for /favicon.ico: only the redirect carries state
                if query_param(&line, "state").is_none() {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    continue;
                }
                let page = "<!doctype html><meta charset=utf-8><title>Atelier</title><body style=\"font:16px system-ui;background:#141414;color:#efece6;display:grid;place-items:center;height:90vh\">Atelier est connecté à Google. Tu peux fermer cet onglet.";
                let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
                return Ok(line);
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if start.elapsed() > LOGIN_TIMEOUT {
                    return Err("Connexion Google abandonnée (5 min sans réponse).".into());
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

// Opens Google's consent page in the browser, waits for the redirect, stores the refresh token; returns the account email.
#[tauri::command]
pub async fn google_connect(app: tauri::AppHandle) -> Result<String, String> {
    let (id, secret) = client()?;
    tauri::async_runtime::spawn_blocking(move || {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let redirect = format!("http://127.0.0.1:{}", listener.local_addr().map_err(|e| e.to_string())?.port());
        let verifier = random_b64(32)?;
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        let state = random_b64(16)?;
        let url = format!(
            "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={challenge}&code_challenge_method=S256&state={state}&access_type=offline&prompt=consent",
            url_encode(id),
            url_encode(&redirect),
            url_encode(SCOPES)
        );
        app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())?;

        let line = wait_for_redirect(&listener)?;
        if query_param(&line, "state").as_deref() != Some(state.as_str()) {
            return Err("Réponse Google inattendue (state) : recommence.".into());
        }
        if let Some(err) = query_param(&line, "error") {
            return Err(if err == "access_denied" { "Connexion refusée.".into() } else { format!("Google : {err}") });
        }
        let code = query_param(&line, "code").ok_or("Réponse Google sans code.")?;
        let body = token_request(&[
            ("client_id", id),
            ("client_secret", secret),
            ("code", &code),
            ("code_verifier", &verifier),
            ("redirect_uri", &redirect),
            ("grant_type", "authorization_code"),
        ])?;
        let refresh = body["refresh_token"].as_str().ok_or("Google n'a pas renvoyé de jeton durable : recommence.")?;
        let token = body["access_token"].as_str().ok_or("Réponse Google sans jeton")?.to_string();

        let profile: serde_json::Value = ureq::get("https://gmail.googleapis.com/gmail/v1/users/me/profile")
            .set("Authorization", &format!("Bearer {token}"))
            .call()
            .map_err(|e| format!("Gmail : {e}"))?
            .into_json()
            .map_err(|e| e.to_string())?;
        let email = profile["emailAddress"].as_str().ok_or("Gmail n'a pas renvoyé l'adresse du compte.")?.to_string();
        entry(&format!("refresh_token:{email}"))?.set_password(refresh).map_err(|e| format!("Trousseau : {e}"))?;
        cache(&email, &body)?;
        let mut list = google_accounts();
        if !list.contains(&email) {
            list.push(email.clone());
            save_accounts(&list)?;
        }
        Ok(email)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn google_disconnect(email: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        // best effort: revoke at Google, then always forget locally
        if let Ok(refresh) = entry(&format!("refresh_token:{email}")).and_then(|e| e.get_password().map_err(|e| e.to_string())) {
            let _ = ureq::post("https://oauth2.googleapis.com/revoke").send_form(&[("token", &refresh)]);
        }
        forget(&email);
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{query_param, url_encode};

    #[test]
    fn redirect_params() {
        let line = "GET /?state=abc_-1&code=4%2F0AbC+d&scope=x HTTP/1.1\r\n";
        assert_eq!(query_param(line, "state").as_deref(), Some("abc_-1"));
        assert_eq!(query_param(line, "code").as_deref(), Some("4/0AbC d"));
        assert_eq!(query_param(line, "error"), None);
        assert_eq!(query_param("GET /favicon.ico HTTP/1.1", "state"), None);
        assert_eq!(query_param("GET /?code=%E2%9C%93%2 HTTP/1.1", "code").as_deref(), Some("✓%2"));
    }

    #[test]
    fn encode() {
        assert_eq!(url_encode("http://127.0.0.1:5000"), "http%3A%2F%2F127.0.0.1%3A5000");
        assert_eq!(url_encode("a b~"), "a%20b~");
    }
}

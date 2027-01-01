// The webview can choose a destination but never read a stored API key.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::Url;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct Server {
    base: String,
    model: String,
}

#[derive(Serialize, Deserialize)]
struct Saved {
    server: Server,
    key: String,
}

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("eu.robinmoretti.atelier", "mail.chat")
        .map_err(|_| "Impossible d’ouvrir le trousseau.".into())
}

impl Server {
    fn validated(mut self) -> Result<Self, String> {
        let url = Url::parse(self.base.trim()).map_err(|_| "Adresse invalide.")?;
        if url.scheme() != "https"
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || url
                .path()
                .trim_end_matches('/')
                .ends_with("/chat/completions")
        {
            return Err(
                "Indique une adresse de base HTTPS sans identifiants ni paramètres.".into(),
            );
        }
        self.model = self.model.trim().to_owned();
        if self.model.is_empty() {
            return Err("Indique le modèle de chat.".into());
        }
        self.base = url.as_str().trim_end_matches('/').to_owned();
        Ok(self)
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(Duration::from_secs(90))
        .build()
}

fn response(result: Result<ureq::Response, ureq::Error>) -> Result<Value, String> {
    match result {
        Ok(r) if r.status() == 200 => r
            .into_json()
            .map_err(|_| "Réponse illisible du fournisseur.".into()),
        Err(ureq::Error::Status(401 | 403, _)) => Err("Accès refusé. Vérifie la clé API.".into()),
        Err(ureq::Error::Status(429, _)) => {
            Err("Limite atteinte. Vérifie ton quota avant de réessayer.".into())
        }
        _ => Err("Échec de la requête. Vérifie le serveur et la connexion.".into()),
    }
}

fn check_and_store(server: Server, key: String) -> Result<Server, String> {
    let entry = entry()?;
    configure(&entry, server, key, |req| response(req.call()))
}

fn configure(
    entry: &keyring::Entry,
    server: Server,
    key: String,
    list: impl FnOnce(ureq::Request) -> Result<Value, String>,
) -> Result<Server, String> {
    let server = server.validated()?;
    let key = key.trim().to_owned();
    if key.is_empty() || !key.is_ascii() || key.chars().any(char::is_control) {
        return Err("Indique une clé API valide.".into());
    }
    let catalog = list(
        agent()
            .get(&format!("{}/models", server.base))
            .set("Authorization", &format!("Bearer {key}")),
    )?;
    verify_model(&server, &catalog)?;
    let saved = Saved {
        server: server.clone(),
        key,
    };
    let data = serde_json::to_string(&saved).map_err(|_| "Configuration invalide.")?;
    entry
        .set_password(&data)
        .map_err(|_| "Impossible d’enregistrer la clé dans le trousseau.")?;
    Ok(server)
}

fn verify_model(server: &Server, catalog: &Value) -> Result<(), String> {
    if !catalog["data"]
        .as_array()
        .is_some_and(|items| items.iter().any(|item| item["id"] == server.model))
    {
        return Err("Modèle absent du catalogue. Vérifie son identifiant.".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn save_chat_server(server: Server, key: String) -> Result<Server, String> {
    tauri::async_runtime::spawn_blocking(move || check_and_store(server, key))
        .await
        .map_err(|_| "Test interrompu.")?
}

#[tauri::command]
pub fn forget_chat_server() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Impossible d’effacer la clé du trousseau.".into()),
    }
}

fn request(prompt: &str, model: &str) -> Value {
    json!({"model": model, "messages": [{"role": "user", "content": prompt}]})
}

fn answer(data: &Value) -> Result<String, String> {
    let first = &data["choices"][0];
    if first["finish_reason"] != "stop" {
        return Err("Réponse incomplète. Aucune modification appliquée.".into());
    }
    first["message"]["content"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "Réponse vide.".into())
}

fn chat(expected: Server, prompt: String) -> Result<String, String> {
    complete(&entry()?, expected, &prompt, |req, body| {
        response(req.send_json(body))
    })
}

fn complete(
    entry: &keyring::Entry,
    expected: Server,
    prompt: &str,
    send: impl FnOnce(ureq::Request, Value) -> Result<Value, String>,
) -> Result<String, String> {
    let data = entry
        .get_password()
        .map_err(|_| "Clé introuvable. Vérifie les réglages IA.")?;
    let saved = check_destination(expected, &data)?;
    let data = send(
        agent()
            .post(&format!("{}/chat/completions", saved.server.base))
            .set("Authorization", &format!("Bearer {}", saved.key)),
        request(prompt, &saved.server.model),
    )?;
    answer(&data)
}

fn check_destination(expected: Server, data: &str) -> Result<Saved, String> {
    let saved: Saved = serde_json::from_str(data).map_err(|_| "Réglages IA illisibles.")?;
    if saved.server != expected.validated()? {
        return Err("Le fournisseur a changé. Vérifie les réglages avant de relancer.".into());
    }
    Ok(saved)
}

pub async fn report(
    app: &tauri::AppHandle,
    server: Option<Server>,
    prompt: String,
) -> Result<String, String> {
    match server {
        None => super::run_claude(app, prompt, None).await,
        Some(server) => tauri::async_runtime::spawn_blocking(move || chat(server, prompt))
            .await
            .map_err(|_| "Analyse interrompue.")?,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(base: &str) -> Server {
        Server {
            base: base.into(),
            model: "chat".into(),
        }
    }

    #[test]
    fn require_https_without_inline_credentials_or_query() {
        for base in [
            "http://service.example",
            "https://user@localhost",
            "https://service.example/?x=y",
            "https://service.example/#test",
            "https://service.example/chat/completions/",
        ] {
            assert!(server(base).validated().is_err());
        }
        assert_eq!(
            server("https://service.example/chat/v1/")
                .validated()
                .unwrap()
                .base,
            "https://service.example/chat/v1"
        );
    }

    #[test]
    fn never_reuse_credentials_after_a_destination_change() {
        let old = server("https://a.example/v1");
        let data = json!({"server": old, "key": "dummy"}).to_string();
        assert!(check_destination(server("https://b.example/v1"), &data).is_err());
        let mut other = old.clone();
        other.model = "another".into();
        assert!(check_destination(other, &data).is_err());
        assert_eq!(check_destination(old, &data).unwrap().key, "dummy");
    }

    #[test]
    fn catalog_must_include_the_selected_model() {
        let selected = server("https://a.example/v1");
        assert!(verify_model(&selected, &json!({"data":[{"id":"other"}]})).is_err());
        assert!(verify_model(&selected, &json!({"data":[{"id":"chat"}]})).is_ok());
    }

    #[test]
    fn preserve_text_and_require_complete_answer() {
        let prompt = "Courriel 日本語 😀\n".repeat(120);
        let body = request(&prompt, "chat");
        assert_eq!(body["messages"][0]["content"], prompt);
        assert_eq!(body["model"], "chat");
        assert!(body.get("tools").is_none());
        let mut data = json!({"choices":[{"finish_reason":"length","message":{"content":"{}"}}]});
        assert!(answer(&data).is_err());
        data["choices"][0]["finish_reason"] = json!("stop");
        assert_eq!(answer(&data).unwrap(), "{}");
    }

    #[test]
    fn catalog_failure_preserves_previous_server_and_chat_uses_its_key() {
        let vault =
            keyring::Entry::new_with_credential(Box::new(keyring::mock::MockCredential::default()));
        let first = configure(
            &vault,
            server("https://example.org/path/v1/"),
            "first".into(),
            |req| {
                assert_eq!(req.url(), "https://example.org/path/v1/models");
                assert_eq!(req.header("Authorization"), Some("Bearer first"));
                Ok(json!({"data":[{"id":"chat"}]}))
            },
        )
        .unwrap();
        let other = server("https://other.example/v1");
        assert!(configure(&vault, other.clone(), "second".into(), |_| Err(
            "offline".into()
        ))
        .is_err());
        assert!(complete(&vault, other, "private", |_, _| panic!("wrong server")).is_err());
        let text = complete(&vault, first, "rapport", |req, body| {
            assert_eq!(req.url(), "https://example.org/path/v1/chat/completions");
            assert_eq!(req.header("Authorization"), Some("Bearer first"));
            assert_eq!(body["messages"][0]["content"], "rapport");
            Ok(json!({"choices":[{"finish_reason":"stop","message":{"content":"{}"}}]}))
        })
        .unwrap();
        assert_eq!(text, "{}");
    }

    #[test]
    fn redact_errors_and_refuse_redirects() {
        for code in [301, 401, 429, 500] {
            let r = ureq::Response::new(code, "test", "private message").unwrap();
            let result = if code >= 400 {
                Err(ureq::Error::Status(code, r))
            } else {
                Ok(r)
            };
            let message = response(result).unwrap_err();
            assert!(!message.contains("private message"));
        }
    }
}

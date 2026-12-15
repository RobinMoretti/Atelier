use std::{collections::HashMap, fs};
use tauri::Manager;

const PAD_METHODS: [&str; 4] = ["listAllPads", "createPad", "getText", "setText"];

fn key_path(app: &tauri::AppHandle, name: &str) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_config_dir().map_err(|e| e.to_string())?.join(name))
}

// Personal details (who the prompts speak for, server addresses, style guide) stay out of the repo, in <config dir>/profile.json.
fn profile(app: &tauri::AppHandle) -> serde_json::Value {
    key_path(app, "profile.json").ok().and_then(|p| fs::read_to_string(p).ok()).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn profile_str(app: &tauri::AppHandle, field: &str) -> Option<String> {
    profile(app)[field].as_str().map(|s| s.trim().trim_end_matches('/').to_string()).filter(|s| !s.is_empty())
}

fn who(app: &tauri::AppHandle) -> String {
    profile_str(app, "who").unwrap_or_else(|| "l'utilisateur·ice".into())
}

#[tauri::command]
fn profile_get(app: tauri::AppHandle) -> serde_json::Value {
    profile(&app)
}

fn home_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().home_dir().map_err(|e| e.to_string())
}

// Apps opened from the Finder get a bare PATH: add where uv, ffmpeg and claude live.
fn env_path(home: &std::path::Path) -> Result<std::ffi::OsString, String> {
    let mut dirs = vec![home.join(".local").join("bin")];
    if !cfg!(windows) {
        dirs.extend(["/opt/homebrew/bin".into(), "/usr/local/bin".into()]);
    }
    dirs.extend(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()));
    std::env::join_paths(dirs).map_err(|e| e.to_string())
}

// Without this flag Windows opens a console window for every command.
fn hide_console(cmd: &mut std::process::Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

fn save_key(app: &tauri::AppHandle, name: &str, key: &str) -> Result<(), String> {
    let path = key_path(app, name)?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    fs::write(path, key.trim()).map_err(|e| e.to_string())
}

// The API key stays on the Rust side: the webview can store it but never read it back.
#[tauri::command]
fn pad_set_key(app: tauri::AppHandle, key: String) -> Result<(), String> {
    save_key(&app, "etherpad-key.txt", &key)
}

#[tauri::command]
async fn pad_api(
    app: tauri::AppHandle,
    method: String,
    params: HashMap<String, String>,
) -> Result<serde_json::Value, String> {
    if !PAD_METHODS.contains(&method.as_str()) {
        return Err(format!("Méthode non autorisée : {method}"));
    }
    let key = fs::read_to_string(key_path(&app, "etherpad-key.txt")?)
        .map_err(|_| "Clé API Etherpad manquante : enregistre-la d'abord.".to_string())?;
    let pad = profile_str(&app, "pad_url").ok_or("Adresse du pad manquante : ajoute « pad_url » dans profile.json.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut form: Vec<(&str, &str)> = vec![("apikey", key.trim())];
        form.extend(params.iter().map(|(k, v)| (k.as_str(), v.as_str())));
        // Etherpad answers errors with HTTP 4xx and a JSON body: read the body either way.
        let res = match ureq::post(&format!("{pad}/api/1.3.1/{method}")).send_form(&form) {
            Ok(r) | Err(ureq::Error::Status(_, r)) => r,
            Err(e) => return Err(format!("Pad injoignable : {e}")),
        };
        let body: serde_json::Value = res.into_json().map_err(|e| e.to_string())?;
        if body["code"] == 0 {
            Ok(body["data"].clone())
        } else {
            Err(body["message"].as_str().unwrap_or("Erreur Etherpad").to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

const CMS_COLLECTIONS: [&str; 3] = ["cv_projets", "cv_expositions", "cv_experiences"];

#[tauri::command]
fn cms_set_token(app: tauri::AppHandle, token: String) -> Result<(), String> {
    save_key(&app, "directus-token.txt", &token)
}

// Only reads fields and reads/creates/updates CV items: no delete, no other collection.
fn cms_path_ok(method: &str, path: &str) -> bool {
    let p: Vec<&str> = path.split('?').next().unwrap_or("").split('/').collect();
    let coll = p.get(1).is_some_and(|c| CMS_COLLECTIONS.contains(c));
    match (method, p.as_slice()) {
        ("GET", ["fields" | "items", _]) => coll,
        ("POST", ["items", _]) => coll,
        ("PATCH", ["items", _, id]) => coll && !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()),
        _ => false,
    }
}

#[tauri::command]
async fn cms_api(app: tauri::AppHandle, method: String, path: String, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    if !cms_path_ok(&method, &path) {
        return Err(format!("Requête non autorisée : {method} {path}"));
    }
    let token = fs::read_to_string(key_path(&app, "directus-token.txt")?)
        .map_err(|_| "Token Directus manquant : enregistre-le dans Réglages › Directus.".to_string())?;
    let cms = profile_str(&app, "cms_url").ok_or("Adresse Directus manquante : ajoute « cms_url » dans profile.json.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let req = ureq::request(&method, &format!("{cms}/{path}")).set("Authorization", &format!("Bearer {}", token.trim()));
        let res = match body {
            Some(b) => req.send_json(b),
            None => req.call(),
        };
        let res = match res {
            Ok(r) | Err(ureq::Error::Status(_, r)) => r,
            Err(e) => return Err(format!("Directus injoignable : {e}")),
        };
        let body: serde_json::Value = res.into_json().map_err(|e| e.to_string())?;
        match body["errors"][0]["message"].as_str() {
            Some(m) => Err(m.to_string()),
            None => Ok(body["data"].clone()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

const CMS_PROMPT: &str = "Tu aides {WHO} à tenir à jour son CV en ligne. Voici une fiche de la collection Directus « {COLL} ».\n\nChamps disponibles (nom, type, interface, choix) :\n{FIELDS}\n\n\
Valeurs actuelles :\n{ITEM}\n\nDemande : {ASK}\n\n\
Règles : français, ton sobre et factuel à la troisième personne ou sans sujet, comme un CV d'artiste. N'invente aucun fait, date, lieu ni nom : \
si une info manque, ne remplis pas le champ et ajoute une recommandation. Champs HTML : seulement <p>, <strong>, <em>, <a href>. Dates au format AAAA-MM-JJ. \
Tu peux lire les liens fournis (WebFetch) ou chercher sur le web pour vérifier. \
Réponds uniquement avec un objet JSON, sans texte autour : {\"changes\": {champ: nouvelle valeur, seulement les champs à modifier}, \
\"recommendations\": [phrases courtes : ce qui manque ou à vérifier, photos à ajouter, incohérences]}.";

#[tauri::command]
async fn cms_ai(app: tauri::AppHandle, collection: String, fields: String, item: String, ask: String) -> Result<String, String> {
    if !CMS_COLLECTIONS.contains(&collection.as_str()) {
        return Err(format!("Collection non autorisée : {collection}"));
    }
    let ask = if ask.trim().is_empty() { "relis la fiche, corrige et uniformise ce qui peut l'être, et liste les recommandations." } else { ask.trim() };
    let prompt = CMS_PROMPT.replace("{WHO}", &who(&app)).replace("{COLL}", &collection).replace("{FIELDS}", &fields).replace("{ITEM}", &item).replace("{ASK}", ask);
    run_claude(&app, prompt, Some("WebFetch WebSearch")).await
}

// Blurs faces into `<name>_flou.mp4` next to the source; emits "blur-progress" with "frame/total" lines.
#[tauri::command]
async fn video_blur(app: tauri::AppHandle, path: String) -> Result<String, String> {
    use std::io::{BufRead, BufReader, Read};
    use std::process::{Command, Stdio};
    use tauri::Emitter;

    let src = std::path::PathBuf::from(&path);
    if !src.is_file() {
        return Err(format!("Fichier introuvable : {path}"));
    }
    let dst = src.with_file_name(format!("{}_flou.mp4", src.file_stem().unwrap().to_string_lossy()));
    let dst_str = dst.to_string_lossy().into_owned();
    let env_path = env_path(&home_dir(&app)?)?;
    // bundled via "resources" in tauri.conf.json so release builds carry the script and its model
    let script = app.path().resolve("scripts/blur_faces.py", tauri::path::BaseDirectory::Resource).map_err(|e| e.to_string())?;
    let script = script.to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || {
        // caffeinate: without it macOS throttled the run from 3 min to over an hour
        let mut cmd = if cfg!(target_os = "macos") {
            let mut c = Command::new("caffeinate");
            c.args(["-i", "uv"]);
            c
        } else {
            Command::new("uv")
        };
        hide_console(&mut cmd);
        let mut child = cmd
            .args(["run", "--python", "3.12", "--with", "opencv-python-headless<5", &script, &path, &dst_str])
            .env("PATH", env_path)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Impossible de lancer le floutage : {e}"))?;
        let mut stderr = child.stderr.take().unwrap();
        let err_reader = std::thread::spawn(move || {
            let mut s = String::new();
            stderr.read_to_string(&mut s).ok();
            s
        });
        for line in BufReader::new(child.stdout.take().unwrap()).lines().map_while(Result::ok) {
            app.emit("blur-progress", line).ok();
        }
        let ok = child.wait().map_err(|e| e.to_string())?.success();
        let err = err_reader.join().unwrap_or_default();
        if ok {
            Ok(dst_str)
        } else {
            let tail: Vec<&str> = err.lines().filter(|l| !l.contains("WARN")).collect();
            Err(tail[tail.len().saturating_sub(5)..].join("\n"))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

// Opaque pixels (alpha >= 128) become white, the rest fully transparent.
fn to_mask(mut img: image::RgbaImage) -> image::RgbaImage {
    for p in img.pixels_mut() {
        p.0 = if p.0[3] >= 128 { [255; 4] } else { [0; 4] };
    }
    img
}

// Writes `<name>_mask.png` next to each source PNG.
#[tauri::command]
fn image_mask(paths: Vec<String>) -> Result<Vec<String>, String> {
    paths
        .iter()
        .map(|path| {
            let src = std::path::PathBuf::from(path);
            let img = image::open(&src).map_err(|e| format!("{path} : {e}"))?.into_rgba8();
            let dst = src.with_file_name(format!("{}_mask.png", src.file_stem().unwrap().to_string_lossy()));
            to_mask(img).save(&dst).map_err(|e| format!("{path} : {e}"))?;
            Ok(dst.to_string_lossy().into_owned())
        })
        .collect()
}

// Same job as the "Mails et tâches d'enseignant" cloud routine, run locally so the result lands in the app.
const MAIL_PROMPT: &str = "Tu assistes {WHO}. Réponds toujours en français. \
Avec le connecteur Gmail, cherche les mails reçus {SINCE} et lis en entier les fils à caractère professionnel \
(école, collègues, direction, étudiants, partages de documents liés à l'enseignement). Ignore newsletters, promotions, spams et mails privés, sauf s'ils contiennent une échéance. \
1. Résumé trié : urgents, à traiter dans la semaine, informatif. \
2. Pour chaque mail pro qui demande une réponse, crée un brouillon Gmail poli et concis (create_draft). N'envoie, ne supprime et n'archive jamais rien. \
3. Avec le connecteur Google Calendar, compare les rendez-vous, réunions, jurys et échéances datés trouvés dans les mails à l'agenda (list_events, search_events) : crée les événements manquants (create_event) et corrige ceux dont la date, l'heure ou le lieu ont changé (update_event). N'ajoute jamais d'invités, ne supprime rien et ne réponds à aucune invitation ; en cas de doute, ne touche pas à l'agenda et signale-le. \
4. Termine par une section « ## Prioritaire » (les tâches urgentes ou bloquantes) puis une section « ## À faire » (les autres tâches d'enseignant du jour et à venir), déduites des mails, une par ligne, uniquement en cases à cocher Markdown « - [ ] tâche (de Prénom Nom, échéance) », en nommant toujours qui a envoyé le mail à l'origine de la tâche, jamais en liste à puces simple. \
Rends un seul message en Markdown simple (titres, listes, gras, pas de tableaux ni de liens) avec les sections « ## Urgent », « ## Cette semaine », « ## Pour info », « ## Brouillons prêts », « ## Agenda » (les événements créés ou modifiés, ou « rien à changer »), « ## Prioritaire », « ## À faire ». Commence directement par « Urgent » : pas de préambule ni de bilan de ce que tu as fait ou lu. Si Gmail n'est pas accessible, dis-le en une ligne.";

// Only read + draft + calendar create/update: in --print mode anything else is refused, so nothing can be sent or deleted.
const MAIL_TOOLS: &str = "mcp__claude_ai_Gmail__search_threads mcp__claude_ai_Gmail__get_thread mcp__claude_ai_Gmail__get_message mcp__claude_ai_Gmail__list_drafts mcp__claude_ai_Gmail__create_draft \
mcp__claude_ai_Google_Calendar__list_calendars mcp__claude_ai_Google_Calendar__list_events mcp__claude_ai_Google_Calendar__search_events mcp__claude_ai_Google_Calendar__get_event \
mcp__claude_ai_Google_Calendar__create_event mcp__claude_ai_Google_Calendar__update_event";

#[tauri::command]
async fn mail_report(app: tauri::AppHandle, since: Option<String>, notes: Option<String>) -> Result<String, String> {
    let since = match since.as_deref().filter(|d| !d.is_empty()) {
        None => "depuis hier (depuis vendredi si on est lundi)".to_string(),
        // date goes into the prompt: accept only YYYY-MM-DD
        Some(d) if d.len() == 10 && d.chars().enumerate().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() }) => {
            format!("depuis le {d} inclus (recherche Gmail after:{})", d.replace('-', "/"))
        }
        Some(d) => return Err(format!("Date invalide : {d}")),
    };
    let mut prompt = MAIL_PROMPT.replace("{WHO}", &who(&app)).replace("{SINCE}", &since);
    if let Some(n) = notes.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
        prompt += &format!("\n\nConsignes personnelles (prioritaires sur les règles ci-dessus) :\n{n}");
    }
    run_claude(&app, prompt, Some(MAIL_TOOLS)).await
}

const CAPTION_PROMPT: &str = "Tu écris des légendes Instagram pour {WHO}, en français, avec sa voix :\n{VOICE}\n\n\
Règles : si c'est un reel, la vidéo fait l'accroche et la première ligne (moins de 125 caractères) donne le contexte et la demande. \
Ne commence jamais par un emoji, un hashtag ou une salutation. Corps : 2 à 4 paragraphes courts à la première personne, avec les mots que les gens taperaient dans la recherche. \
Une seule demande (question, venir jouer, lien en bio). 3 à 5 hashtags précis sur la dernière ligne. Aucun tiret cadratin, aucun jargon marketing. \
N'invente aucun fait, aucun @compte, aucune date ni aucun lieu : si une info manque, écris [à compléter]. \
Écris 3 propositions différentes, séparées par une ligne contenant seulement ---, sans titre, numéro ni commentaire. N'utilise aucun outil.\n\nBrief et brouillon :\n{TEXT}";

const BLUESKY_PROMPT: &str = "Adapt this Instagram caption by {WHO_EN} into an English Bluesky thread for international experimental and art game people. 2 to 4 posts, each under 280 characters, separated by a line containing only ---. \
Casual first person, at most 2 inline hashtags, no em dashes, no marketing words, keep @mentions as they are, don't invent facts. Output only the thread, use no tools.\n\nCaption:\n{TEXT}";

const FIX_PROMPT: &str = "Corrige l'orthographe, la grammaire, les accords et la ponctuation de ce texte de {WHO}. \
Garde son ton familier, ses expressions, ses emoji, hashtags, @mentions et retours à la ligne. \
Ne reformule pas et n'ajoute rien. Typographie française : espace avant « : ; ? ! ». Remplace les tirets cadratins par une virgule ou deux points. \
Rends uniquement le texte corrigé, sans commentaire, et n'utilise aucun outil.\n\nTexte :\n{TEXT}";

#[tauri::command]
async fn caption_ai(app: tauri::AppHandle, mode: String, text: String) -> Result<String, String> {
    let prompt = match mode.as_str() {
        "caption" => {
            let voice = fs::read_to_string(home_dir(&app)?.join(".claude/instagram/voice.md")).unwrap_or_default();
            CAPTION_PROMPT.replace("{VOICE}", &voice).replace("{TEXT}", &text)
        }
        "bluesky" => BLUESKY_PROMPT.replace("{TEXT}", &text),
        "fix" => FIX_PROMPT.replace("{TEXT}", &text),
        _ => return Err(format!("Mode inconnu : {mode}")),
    };
    let who_en = profile_str(&app, "who_en").unwrap_or_else(|| "the user".into());
    run_claude(&app, prompt.replace("{WHO}", &who(&app)).replace("{WHO_EN}", &who_en), None).await
}

async fn run_claude(app: &tauri::AppHandle, prompt: String, tools: Option<&'static str>) -> Result<String, String> {
    use std::io::Write;
    use std::process::{Command, Stdio};
    // run outside any project so no CLAUDE.md or project hooks get loaded
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let env_path = env_path(&home_dir(app)?)?;
    tauri::async_runtime::spawn_blocking(move || {
        // npm installs claude as a .cmd on Windows, which only cmd.exe finds by its bare name
        let mut cmd = if cfg!(windows) {
            let mut c = Command::new("cmd");
            c.args(["/C", "claude"]);
            c
        } else {
            Command::new("claude")
        };
        hide_console(&mut cmd);
        cmd.args(["-p", "--model", "sonnet"]);
        if let Some(t) = tools {
            cmd.args(["--allowedTools", t]);
        }
        let mut child = cmd
            .current_dir(dir)
            .env("PATH", env_path)
            // ~/.zshenv points these at a local proxy, which turns off the claude.ai Gmail connector
            .env_remove("ANTHROPIC_BASE_URL")
            .env_remove("ANTHROPIC_AUTH_TOKEN")
            .env_remove("ANTHROPIC_API_KEY")
            .env_remove("ANTHROPIC_DEFAULT_SONNET_MODEL")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Impossible de lancer claude : {e}"))?;
        // prompt goes through stdin: cmd.exe would mangle its line breaks and quotes.
        // A write error means claude exited early; its own message is reported below.
        child.stdin.take().unwrap().write_all(prompt.as_bytes()).ok();
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if out.status.success() && !text.is_empty() {
            Ok(text)
        } else {
            Err(format!("{text}\n{}", String::from_utf8_lossy(&out.stderr)).trim().to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![profile_get, pad_set_key, pad_api, video_blur, image_mask, mail_report, caption_ai, cms_set_token, cms_api, cms_ai])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{cms_path_ok, to_mask};

    #[test]
    fn mask_pixels() {
        let img = image::RgbaImage::from_raw(3, 1, vec![9, 9, 9, 255, 9, 9, 9, 127, 9, 9, 9, 128]).unwrap();
        assert_eq!(to_mask(img).into_raw(), vec![255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
    }

    #[test]
    fn cms_paths() {
        assert!(cms_path_ok("GET", "items/cv_projets?fields=*&limit=-1"));
        assert!(cms_path_ok("GET", "fields/cv_expositions"));
        assert!(cms_path_ok("POST", "items/cv_experiences"));
        assert!(cms_path_ok("PATCH", "items/cv_projets/12"));
        assert!(!cms_path_ok("PATCH", "items/cv_projets"));
        assert!(!cms_path_ok("DELETE", "items/cv_projets/12"));
        assert!(!cms_path_ok("GET", "items/directus_users"));
        assert!(!cms_path_ok("PATCH", "items/cv_projets/12/../../users"));
        assert!(!cms_path_ok("GET", "users/me"));
    }
}

mod gmail;
mod google;

use std::fs;
use tauri::Manager;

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

// Same job as the "Mails et tâches d'enseignant" cloud routine, run locally so the result lands in the app.
const MAIL_PROMPT: &str = "Tu assistes {WHO}. Réponds toujours en français. \
Avec le connecteur Gmail, cherche les mails reçus {SINCE} et lis en entier les fils à caractère professionnel \
(collègues, direction, clients, partenaires, étudiants, institutions, partages de documents de travail). Ignore newsletters, promotions, spams et mails privés, sauf s'ils contiennent une échéance. \
1. Résumé trié : urgents, à traiter dans la semaine, informatif. \
2. Pour chaque mail pro qui demande une réponse, crée un brouillon Gmail poli et concis (create_draft). N'envoie, ne supprime et n'archive jamais rien. \
3. Avec le connecteur Google Calendar, compare les rendez-vous, réunions, jurys et échéances datés trouvés dans les mails à l'agenda (list_events, search_events) : crée les événements manquants (create_event) et corrige ceux dont la date, l'heure ou le lieu ont changé (update_event). N'ajoute jamais d'invités, ne supprime rien et ne réponds à aucune invitation ; en cas de doute, ne touche pas à l'agenda et signale-le. \
4. Termine par une section « ## Prioritaire » (les tâches urgentes ou bloquantes) puis une section « ## À faire » (les autres tâches pro du jour et à venir), déduites des mails, une par ligne, uniquement en cases à cocher Markdown « - [ ] tâche (de Prénom Nom, échéance) [fil:ID] », où ID est l'identifiant Gmail du fil (thread id) d'où vient la tâche, en nommant toujours qui a envoyé le mail à l'origine de la tâche, jamais en liste à puces simple. \
Rends un seul message en Markdown simple (titres, listes, gras, pas de tableaux ni de liens) avec les sections « ## Urgent », « ## Cette semaine », « ## Pour info », « ## Brouillons prêts », « ## Agenda » (les événements créés ou modifiés, ou « rien à changer »), « ## Prioritaire », « ## À faire ». Commence directement par « Urgent » : pas de préambule ni de bilan de ce que tu as fait ou lu. Si Gmail n'est pas accessible, dis-le en une ligne.";

// Only read + draft + calendar create/update: in --print mode anything else is refused, so nothing can be sent or deleted.
const MAIL_TOOLS: &str = "mcp__claude_ai_Gmail__search_threads mcp__claude_ai_Gmail__get_thread mcp__claude_ai_Gmail__get_message mcp__claude_ai_Gmail__list_drafts mcp__claude_ai_Gmail__create_draft \
mcp__claude_ai_Google_Calendar__list_calendars mcp__claude_ai_Google_Calendar__list_events mcp__claude_ai_Google_Calendar__search_events mcp__claude_ai_Google_Calendar__get_event \
mcp__claude_ai_Google_Calendar__create_event mcp__claude_ai_Google_Calendar__update_event";

// Mode with Atelier's own Google connection: the AI gets the mails as text and answers JSON, with no tool at all.
const MAIL_JSON_PROMPT: &str = "Tu assistes {WHO}. Nous sommes le {TODAY}. Réponds toujours en français. \
Tu reçois en JSON les fils de mails reçus sur la période (« fils », avec leur id), les événements à venir de l'agenda (« agenda », avec leur id) et les tâches déjà ouvertes (« taches_ouvertes »). \
N'utilise aucun outil et ne fais aucune action : réponds uniquement avec un objet JSON, sans texte autour, de la forme \
{\"urgent\": [\"…\"], \"semaine\": [\"…\"], \"info\": [\"…\"], \"taches\": [{\"texte\": \"…\", \"prioritaire\": true, \"fil\": \"id du fil\"}], \
\"brouillons\": [{\"fil\": \"id du fil\", \"texte\": \"corps de la réponse\"}], \
\"agenda\": [{\"action\": \"creer\" ou \"modifier\", \"id\": \"id de l'événement si modifier\", \"titre\": \"…\", \"lieu\": \"…\", \"debut\": \"…\", \"fin\": \"…\", \"fil\": \"id du fil\"}]}. \
Règles : ne retiens que les fils à caractère professionnel (collègues, direction, clients, partenaires, étudiants, institutions, documents de travail) ; ignore newsletters, promotions, spams et mails privés, sauf s'ils contiennent une échéance. \
« urgent », « semaine », « info » : phrases courtes qui nomment l'expéditeur ; « urgent » = à traiter aujourd'hui ou bloquant. \
« taches » : une par action à faire déduite des mails, sous la forme « tâche (de Prénom Nom, échéance) », avec l'id du fil d'origine ; « prioritaire » pour l'urgent ou le bloquant. \
Ne recrée pas une tâche déjà ouverte, même reformulée : si un mail la fait avancer, la modifie ou la rend caduque, dis-le dans « info ». \
« brouillons » : seulement pour les mails qui attendent une réponse ; réponse polie et concise, dans la langue du mail, sans objet ni formule d'en-tête technique. \
« agenda » : rendez-vous, réunions, jurys et échéances datés trouvés dans les mails ; « creer » s'il manque à l'agenda, « modifier » (avec l'id de l'agenda) si la date, l'heure ou le lieu ont changé ; en cas de doute, ne mets rien. \
Dates : « AAAA-MM-JJTHH:MM » en heure locale, ou « AAAA-MM-JJ » pour une journée entière (fin = lendemain). Listes vides si rien.";

async fn mail_report_google(app: &tauri::AppHandle, since: Option<String>, notes: Option<String>, open: Vec<String>) -> Result<String, String> {
    let me = google::google_status().unwrap_or_default();
    let (threads, cal) = tauri::async_runtime::spawn_blocking(move || -> Result<_, String> {
        let token = google::access_token()?;
        let threads = gmail::fetch_threads(&token, &gmail::period_query(since.as_deref(), gmail::today()), &me)?;
        Ok((threads, gmail::fetch_calendar(&token)?))
    })
    .await
    .map_err(|e| e.to_string())??;
    if threads.is_empty() {
        return Ok("## Pour info\n- Aucun nouveau mail sur la période.".into());
    }
    let mut prompt = MAIL_JSON_PROMPT.replace("{WHO}", &who(app)).replace("{TODAY}", &gmail::today_label());
    if let Some(n) = notes.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
        prompt += &format!("\n\nConsignes personnelles (prioritaires sur les règles ci-dessus) :\n{n}");
    }
    prompt += &format!("\n\nDonnées :\n{}", gmail::prompt_data(&threads, &cal, &open));
    let plan = gmail::parse_plan(&run_claude(app, prompt, None).await?)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> { Ok(gmail::apply(&google::access_token()?, &plan, &threads, &cal)) })
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn mail_report(app: tauri::AppHandle, since: Option<String>, notes: Option<String>, open: Option<Vec<String>>) -> Result<String, String> {
    // date goes into a query or a prompt: accept only YYYY-MM-DD
    let since = since.filter(|d| !d.is_empty());
    if let Some(d) = &since {
        if !(d.len() == 10 && d.chars().enumerate().all(|(i, c)| if i == 4 || i == 7 { c == '-' } else { c.is_ascii_digit() })) {
            return Err(format!("Date invalide : {d}"));
        }
    }
    let open: Vec<String> = open.unwrap_or_default().into_iter().take(150).map(|t| t.trim().to_string()).collect();
    if google::google_status().is_some() {
        return mail_report_google(&app, since, notes, open).await;
    }
    // no Google account connected in Atelier: Claude Code reads Gmail through its own connectors
    let since = match since.as_deref() {
        None => "depuis hier (depuis vendredi si on est lundi)".to_string(),
        Some(d) => format!("depuis le {d} inclus (recherche Gmail after:{})", d.replace('-', "/")),
    };
    let mut prompt = MAIL_PROMPT.replace("{WHO}", &who(&app)).replace("{SINCE}", &since);
    if let Some(n) = notes.as_deref().map(str::trim).filter(|n| !n.is_empty()) {
        prompt += &format!("\n\nConsignes personnelles (prioritaires sur les règles ci-dessus) :\n{n}");
    }
    // open to-dos give Claude the context: no duplicate tasks, and news on existing ones
    if !open.is_empty() {
        let open: Vec<String> = open.iter().map(|t| format!("- {t}")).collect();
        prompt += &format!("\n\nTâches déjà dans la todo (ne les recrée pas, même reformulées ; si un mail les fait avancer, les modifie ou les rend caduques, dis-le dans « Pour info ») :\n{}", open.join("\n"));
    }
    run_claude(&app, prompt, Some(MAIL_TOOLS)).await
}

// True when a `claude` executable sits on the PATH the app uses (nothing is launched).
#[tauri::command]
fn claude_available(app: tauri::AppHandle) -> bool {
    let names: &[&str] = if cfg!(windows) { &["claude.cmd", "claude.exe"] } else { &["claude"] };
    home_dir(&app).and_then(|h| env_path(&h)).is_ok_and(|p| std::env::split_paths(&p).any(|d| names.iter().any(|n| d.join(n).is_file())))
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
        .invoke_handler(tauri::generate_handler![video_blur, mail_report, claude_available, google::google_connect, google::google_status, google::google_disconnect])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}


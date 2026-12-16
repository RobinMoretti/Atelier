// Mail analysis through Atelier's own Google connection: Atelier fetches, the AI only reads and answers JSON, Atelier applies.
// Only drafts and event create/update exist here: sending, deleting or inviting is impossible by construction.
use base64::{
    engine::general_purpose::{STANDARD, URL_SAFE, URL_SAFE_NO_PAD},
    Engine,
};
use serde_json::{json, Value};
use std::time::{SystemTime, UNIX_EPOCH};

const GMAIL: &str = "https://gmail.googleapis.com/gmail/v1/users/me";
const CAL: &str = "https://www.googleapis.com/calendar/v3/calendars/primary";
const MAX_THREADS: usize = 40;
const MAX_MESSAGES_PER_THREAD: usize = 4;
const MAX_CHARS_PER_MESSAGE: usize = 3000;

pub struct Thread {
    pub id: String,
    subject: String,
    messages: Vec<(String, String, String)>, // from, date, text
    reply_to: String,
    message_id: String,
}

pub struct Calendar {
    events: Vec<Value>,
    time_zone: String,
}

fn call(method: &str, url: &str, token: &str, body: Option<Value>) -> Result<Value, String> {
    let req = ureq::request(method, url).set("Authorization", &format!("Bearer {token}"));
    let res = match body {
        Some(b) => req.send_json(b),
        None => req.call(),
    };
    match res {
        Ok(r) => r.into_json().map_err(|e| e.to_string()),
        Err(ureq::Error::Status(code, r)) => {
            let v: Value = r.into_json().unwrap_or_default();
            Err(format!("Google {code} : {}", v["error"]["message"].as_str().unwrap_or("erreur")))
        }
        Err(e) => Err(format!("Google injoignable : {e}")),
    }
}

// (year, month, day) from days since 1970-01-01 (H. Hinnant's civil_from_days).
pub(crate) fn civil(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { yoe + era * 400 + 1 } else { yoe + era * 400 }, m, d)
}

fn ymd(days: i64, sep: char) -> String {
    let (y, m, d) = civil(days);
    format!("{y:04}{sep}{m:02}{sep}{d:02}")
}

pub fn today() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64 / 86_400).unwrap_or(0)
}

pub fn today_label() -> String {
    ymd(today(), '-')
}

// Gmail search for the period: from a YYYY-MM-DD date, or since yesterday (since Friday on Mondays).
pub(crate) fn period_query(since: Option<&str>, today: i64) -> String {
    let start = match since {
        Some(d) => d.replace('-', "/"),
        // 1970-01-01 was a Thursday, so (days + 3) % 7 == 0 on Mondays
        None => ymd(today - if (today + 3).rem_euclid(7) == 0 { 3 } else { 1 }, '/'),
    };
    format!("after:{start} -in:chats -in:sent -in:drafts -category:promotions -category:social -category:forums")
}

fn decode(data: &str) -> String {
    URL_SAFE_NO_PAD.decode(data.trim_end_matches('=')).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default()
}

fn strip_tags(html: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    for c in html.chars() {
        match c {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&#39;", "'").replace("&quot;", "\"")
}

// Drops the quoted history ("Le … a écrit :", "On … wrote:", "> …") so each message carries only its new text.
pub(crate) fn cut_quote(text: &str) -> String {
    let mut out = Vec::new();
    for l in text.lines() {
        let t = l.trim();
        if t.starts_with('>') || (t.starts_with("Le ") && t.ends_with("a écrit :")) || (t.starts_with("On ") && t.ends_with("wrote:")) || t == "-----Original Message-----" {
            break;
        }
        out.push(l);
    }
    let text = out.join("\n");
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    text.chars().take(MAX_CHARS_PER_MESSAGE).collect()
}

// First text/plain part (searched recursively), else the text/html part without its tags.
pub(crate) fn body_text(payload: &Value) -> String {
    fn find(p: &Value, mime: &str) -> Option<String> {
        if p["mimeType"] == mime {
            if let Some(d) = p["body"]["data"].as_str() {
                return Some(decode(d));
            }
        }
        p["parts"].as_array()?.iter().find_map(|c| find(c, mime))
    }
    find(payload, "text/plain").or_else(|| find(payload, "text/html").map(|h| strip_tags(&h))).unwrap_or_default()
}

fn header(msg: &Value, name: &str) -> String {
    msg["payload"]["headers"].as_array().and_then(|h| h.iter().find(|x| x["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(name)))).and_then(|x| x["value"].as_str()).unwrap_or_default().to_string()
}

pub fn fetch_threads(token: &str, query: &str, me: &str) -> Result<Vec<Thread>, String> {
    let list = call("GET", &format!("{GMAIL}/threads?maxResults={MAX_THREADS}&q={}", crate::google::url_encode(query)), token, None)?;
    let mut threads = Vec::new();
    for id in list["threads"].as_array().into_iter().flatten().filter_map(|t| t["id"].as_str()) {
        let t = call("GET", &format!("{GMAIL}/threads/{id}?format=full"), token, None)?;
        let msgs = t["messages"].as_array().cloned().unwrap_or_default();
        let Some(last) = msgs.last() else { continue };
        // reply to the last message someone else sent
        let other = msgs.iter().rev().find(|m| me.is_empty() || !header(m, "From").contains(me)).unwrap_or(last);
        let reply_to = Some(header(other, "Reply-To")).filter(|r| !r.is_empty()).unwrap_or_else(|| header(other, "From"));
        threads.push(Thread {
            id: id.to_string(),
            subject: header(&msgs[0], "Subject"),
            messages: msgs.iter().rev().take(MAX_MESSAGES_PER_THREAD).rev().map(|m| (header(m, "From"), header(m, "Date"), cut_quote(&body_text(&m["payload"])))).collect(),
            reply_to,
            message_id: header(other, "Message-ID"),
        });
    }
    Ok(threads)
}

pub fn fetch_calendar(token: &str) -> Result<Calendar, String> {
    let d = today();
    let url = format!(
        "{CAL}/events?singleEvents=true&orderBy=startTime&maxResults=100&timeMin={}T00:00:00Z&timeMax={}T00:00:00Z&fields=timeZone,items(id,summary,location,start,end)",
        ymd(d - 1, '-'),
        ymd(d + 90, '-')
    );
    let v = call("GET", &url, token, None)?;
    Ok(Calendar { events: v["items"].as_array().cloned().unwrap_or_default(), time_zone: v["timeZone"].as_str().unwrap_or("Europe/Paris").to_string() })
}

// What the AI receives: threads, upcoming events, open to-dos. Plain data, no tools.
pub fn prompt_data(threads: &[Thread], cal: &Calendar, open: &[String]) -> String {
    let fils: Vec<Value> = threads
        .iter()
        .map(|t| json!({ "id": t.id, "sujet": t.subject, "messages": t.messages.iter().map(|(f, d, x)| json!({ "de": f, "date": d, "texte": x })).collect::<Vec<_>>() }))
        .collect();
    json!({ "fils": fils, "agenda": cal.events, "taches_ouvertes": open }).to_string()
}

// The AI's answer, tolerant of a ```json fence or a sentence around the object.
pub(crate) fn parse_plan(answer: &str) -> Result<Value, String> {
    match (answer.find('{'), answer.rfind('}')) {
        (Some(a), Some(b)) if a < b => serde_json::from_str(&answer[a..=b]).map_err(|e| format!("Réponse de l'IA illisible : {e}")),
        _ => Err("L'IA n'a pas renvoyé de JSON.".into()),
    }
}

fn clean(s: &str) -> String {
    s.replace(['\r', '\n'], " ")
}

// RFC 822 reply, base64url-encoded as the Gmail API expects.
pub(crate) fn raw_reply(to: &str, subject: &str, in_reply_to: &str, body: &str) -> String {
    let subject = if subject.to_lowercase().starts_with("re:") { subject.to_string() } else { format!("Re: {subject}") };
    let mime = format!(
        "To: {}\r\nSubject: =?UTF-8?B?{}?=\r\nIn-Reply-To: {}\r\nReferences: {}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n{}",
        clean(to),
        STANDARD.encode(clean(&subject)),
        clean(in_reply_to),
        clean(in_reply_to),
        STANDARD.encode(body)
    );
    URL_SAFE.encode(mime)
}

// "AAAA-MM-JJ" -> all-day, "AAAA-MM-JJTHH:MM" -> local time in the calendar's zone; anything else is refused.
pub(crate) fn event_time(s: &str, tz: &str) -> Option<Value> {
    let b = s.as_bytes();
    let date_ok = b.len() >= 10 && b[..10].iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() });
    match b.len() {
        10 if date_ok => Some(json!({ "date": s })),
        16 if date_ok && b[10] == b'T' && b[13] == b':' => Some(json!({ "dateTime": format!("{s}:00"), "timeZone": tz })),
        _ => None,
    }
}

fn list(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str()).map(str::to_string).collect()
}

// Applies the drafts and calendar changes, then writes the report in the app's Markdown format.
pub fn apply(token: &str, plan: &Value, threads: &[Thread], cal: &Calendar) -> String {
    let mut drafts = Vec::new();
    for d in plan["brouillons"].as_array().into_iter().flatten() {
        let (Some(fil), Some(text)) = (d["fil"].as_str(), d["texte"].as_str()) else { continue };
        let Some(t) = threads.iter().find(|t| t.id == fil) else { continue };
        let raw = raw_reply(&t.reply_to, &t.subject, &t.message_id, text);
        drafts.push(match call("POST", &format!("{GMAIL}/drafts"), token, Some(json!({ "message": { "raw": raw, "threadId": t.id } }))) {
            Ok(_) => format!("Réponse à {} : {}", t.reply_to, t.subject),
            Err(e) => format!("Brouillon non créé ({}) : {e}", t.subject),
        });
    }

    let mut agenda = Vec::new();
    for e in plan["agenda"].as_array().into_iter().flatten() {
        let title = e["titre"].as_str().unwrap_or("Événement");
        let start = e["debut"].as_str().and_then(|s| event_time(s, &cal.time_zone));
        let end = e["fin"].as_str().and_then(|s| event_time(s, &cal.time_zone)).or_else(|| start.clone());
        let mut body = json!({ "summary": title });
        if let Some(l) = e["lieu"].as_str().filter(|l| !l.is_empty()) {
            body["location"] = json!(l);
        }
        let res = match (e["action"].as_str(), e["id"].as_str()) {
            // only events listed from the calendar can be changed, and never deleted
            (Some("modifier"), Some(id)) if cal.events.iter().any(|x| x["id"] == id) => {
                if let (Some(s), Some(f)) = (start, end) {
                    body["start"] = s;
                    body["end"] = f;
                }
                call("PATCH", &format!("{CAL}/events/{}", crate::google::url_encode(id)), token, Some(body)).map(|_| format!("Modifié : {title}"))
            }
            (Some("creer"), _) => match (start, end) {
                (Some(s), Some(f)) => {
                    body["start"] = s;
                    body["end"] = f;
                    body["description"] = json!("Ajouté par Atelier depuis un mail.");
                    call("POST", &format!("{CAL}/events"), token, Some(body)).map(|_| format!("Ajouté : {title} ({})", e["debut"].as_str().unwrap_or("")))
                }
                _ => Err("date illisible".into()),
            },
            _ => continue,
        };
        agenda.push(res.unwrap_or_else(|err| format!("Non appliqué ({title}) : {err}")));
    }

    let section = |title: &str, items: Vec<String>, empty: &str| {
        let body = if items.is_empty() { format!("- {empty}") } else { items.iter().map(|i| format!("- {i}")).collect::<Vec<_>>().join("\n") };
        format!("## {title}\n{body}")
    };
    let tasks = |prio: bool| -> Vec<String> {
        plan["taches"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|t| t["prioritaire"].as_bool().unwrap_or(false) == prio)
            .filter_map(|t| {
                let text = t["texte"].as_str()?;
                // a thread id the AI made up gets no link
                Some(match t["fil"].as_str().filter(|f| threads.iter().any(|x| x.id == *f)) {
                    Some(f) => format!("[ ] {text} [fil:{f}]"),
                    None => format!("[ ] {text}"),
                })
            })
            .collect()
    };
    [
        section("Urgent", list(&plan["urgent"]), "rien d'urgent"),
        section("Cette semaine", list(&plan["semaine"]), "rien de plus"),
        section("Pour info", list(&plan["info"]), "rien"),
        section("Brouillons prêts", drafts, "aucun"),
        section("Agenda", agenda, "rien à changer"),
        section("Prioritaire", tasks(true), "aucune"),
        section("À faire", tasks(false), "aucune"),
    ]
    .join("\n\n")
    // empty task sections must not turn "aucune" into a to-do
    .replace("## Prioritaire\n- aucune", "## Prioritaire")
    .replace("## À faire\n- aucune", "## À faire")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(civil(0), (1970, 1, 1));
        assert_eq!(civil(19723), (2024, 1, 1));
        assert_eq!(civil(20801), (2026, 12, 14));
        // Monday 14/12 looks back to Friday, Wednesday 16/12 to the day before
        assert!(period_query(None, 20801).starts_with("after:2026/12/11 "));
        assert!(period_query(None, 20803).starts_with("after:2026/12/15 "));
        assert!(period_query(Some("2026-12-01"), 20803).starts_with("after:2026/12/01 "));
    }

    #[test]
    fn bodies() {
        let enc = |s: &str| URL_SAFE_NO_PAD.encode(s);
        let p = json!({ "mimeType": "multipart/alternative", "parts": [
            { "mimeType": "text/html", "body": { "data": enc("<p>HTML</p>") } },
            { "mimeType": "text/plain", "body": { "data": enc("Salut é") } } ] });
        assert_eq!(body_text(&p), "Salut é");
        let h = json!({ "mimeType": "text/html", "body": { "data": enc("<p>A&amp;B</p>") } });
        assert_eq!(body_text(&h).trim(), "A&B");
        assert_eq!(cut_quote("Oui pour jeudi.\n\nLe lun. 14 déc., Ana a écrit :\n> question"), "Oui pour jeudi.");
    }

    #[test]
    fn plan_and_report() {
        let plan = parse_plan("```json\n{\"urgent\":[\"Jury jeudi\"],\"taches\":[{\"texte\":\"Relire (de Ana)\",\"prioritaire\":true,\"fil\":\"f1\"},{\"texte\":\"Inventé\",\"fil\":\"zz\"}]}\n```").unwrap();
        let t = Thread { id: "f1".into(), subject: "Jury".into(), messages: vec![], reply_to: "ana@x.fr".into(), message_id: "<m@x>".into() };
        let cal = Calendar { events: vec![], time_zone: "Europe/Paris".into() };
        let md = apply("", &plan, &[t], &cal);
        assert!(md.starts_with("## Urgent\n- Jury jeudi"));
        assert!(md.contains("## Prioritaire\n- [ ] Relire (de Ana) [fil:f1]"));
        assert!(md.contains("## À faire\n- [ ] Inventé"));
        assert!(parse_plan("pas de json").is_err());
    }

    #[test]
    fn mime_and_times() {
        let raw = String::from_utf8(URL_SAFE.decode(raw_reply("ana@x.fr\r\nBcc: evil@x", "Jury", "<m@x>", "Oui.")).unwrap()).unwrap();
        // header injection is flattened onto the To line
        assert!(raw.starts_with("To: ana@x.fr  Bcc: evil@x\r\nSubject: =?UTF-8?B?"));
        assert_eq!(event_time("2026-12-17", "Europe/Paris"), Some(json!({ "date": "2026-12-17" })));
        assert_eq!(event_time("2026-12-17T14:00", "Europe/Paris"), Some(json!({ "dateTime": "2026-12-17T14:00:00", "timeZone": "Europe/Paris" })));
        assert_eq!(event_time("jeudi", "Europe/Paris"), None);
    }
}

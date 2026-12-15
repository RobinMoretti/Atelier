// Instagram limits: ~125 chars shown before "... plus", 2200 max, 5 hashtags max (since Dec 2025).
export function captionStats(text) {
  const tags = text.match(/#[\p{L}\p{N}_]+/gu) || [];
  return {
    length: text.length,
    visible: text.slice(0, 125),
    cut: text.length > 125,
    firstLineCut: text.split("\n")[0].length > 125,
    tags,
    tooManyTags: tags.length > 5,
    tooLong: text.length > 2200,
    badStart: /^\s*(#|@|bonjour|salut|hello|coucou|\p{Extended_Pictographic})/iu.test(text),
    dashes: /[—–]/.test(text),
    jargon: JARGON.filter((j) => text.toLowerCase().includes(j)),
    noAsk: !!text.trim() && !text.includes("?"),
  };
}

// Words from voice.md that Robin would never say.
const JARGON = ["ne manquez pas", "boostez", "à forte valeur", "game changer", "stop scrolling", "abonne-toi", "abonnez-vous", "incontournable", "n'attendez plus"];

// Caption skeleton from the brief fields, one paragraph each, empty ones skipped.
export function briefToCaption({ hook = "", seen = "", pain = "", next = "", when = "", ask = "" }) {
  const clean = (s) => s.trim().replace(/[.\s]+$/, "");
  const next2 = [clean(next) && `Plus qu'à ${clean(next)}`, clean(when)].filter(Boolean).join(", ");
  return [clean(hook), clean(seen) && `Au programme : ${clean(seen)}.`, clean(pain) && `${clean(pain)}.`, next2 && `${next2}.`, ask.trim()]
    .filter(Boolean)
    .join("\n\n");
}

// Hashtags and @mentions per project, inserted on the caption's last line.
const BANK_KEY = "atelier.tagBank";
const SEED_BANK = {};

// Bluesky: 300 graphemes per post. Thread posts are separated by a "---" line.
export function threadStats(text) {
  const seg = new Intl.Segmenter();
  return text
    .split(/^\s*---\s*$/m)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const length = [...seg.segment(p)].length;
      return { text: p, length, tooLong: length > 300 };
    });
}

// Monday of the week or first of the month, in local time: routine boxes reset when it changes.
export function periodKey(period, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), period === "month" ? 1 : now.getDate() - ((now.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Pad names from a project title: "Résidence d'été !" -> "residence-d-ete".
export const padSlug = (name) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// One idea per non-empty line, list markers ("-", "*", "•", "1.") stripped.
export const ideasFromText = (text) =>
  text.split("\n").map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s*/, "").trim()).filter(Boolean);

const FORMATS = { reel: "Reel", carousel: "Carrousel", story: "Story", post: "Post", thread: "Thread Bluesky", article: "Article blog" };
const STATUSES = { idea: "Idée", ready: "Prêt", posted: "Posté" };

// Keep only well-formed posts from an imported JSON array (trust boundary: user-picked file).
export function parseImport(json) {
  const data = JSON.parse(json);
  if (!Array.isArray(data)) throw new Error("Le fichier doit contenir une liste de posts.");
  return data
    .filter((p) => p && typeof p.caption === "string")
    .map((p) => ({
      id: typeof p.id === "string" ? p.id : crypto.randomUUID(),
      date: /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? p.date : "",
      format: p.format in FORMATS ? p.format : "post",
      status: p.status in STATUSES ? p.status : "posted",
      caption: p.caption,
    }));
}

const KEY = "atelier.posts";

// shortcut: posts live in the webview's localStorage, move to a JSON file via Tauri fs if they must sync or be backed up
function loadPosts() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {
    return [];
  }
}
function savePosts(posts) {
  try {
    localStorage.setItem(KEY, JSON.stringify(posts));
  } catch {
    alert("Impossible d'enregistrer le planning.");
  }
}

export function initSocial() {
  const $ = (s) => document.querySelector(s);
  const form = $("#post-form");
  let posts = loadPosts();

  function check() {
    if (form.format.value === "thread") {
      const posts = threadStats(form.caption.value);
      $("#caption-preview").textContent = posts[0]?.text || "";
      $("#caption-stats").replaceChildren(
        ...posts.map((p, i) => {
          const li = document.createElement("li");
          li.className = p.tooLong ? "warn" : "ok";
          li.textContent = `${p.tooLong ? "⚠" : "✓"} Post ${i + 1}/${posts.length} : ${p.length} / 300`;
          return li;
        })
      );
      return;
    }
    const s = captionStats(form.caption.value);
    $("#caption-preview").textContent = s.visible + (s.cut ? "… plus" : "");
    $("#caption-stats").replaceChildren(
      ...[
        [s.tooLong, `${s.length} / 2200 caractères`],
        [s.firstLineCut, s.firstLineCut ? "Première ligne coupée à 125 caractères : raccourcis-la" : "La première ligne tient dans le fil"],
        [s.tooManyTags, `${s.tags.length} / 5 hashtags`],
        [s.badStart, s.badStart ? "Commence par un emoji, un # ou une salutation : ouvre sur le contexte" : "Le début est propre"],
        [s.dashes, s.dashes ? "Tiret cadratin (—) : remplace par une virgule ou deux points" : "Pas de tiret cadratin"],
        [s.jargon.length, s.jargon.length ? `Jargon marketing : ${s.jargon.join(", ")}` : "Pas de jargon"],
        [s.noAsk, s.noAsk ? "Pas de question : termine par une seule demande" : "Il y a une demande"],
      ].map(([warn, msg]) => {
        const li = document.createElement("li");
        li.className = warn ? "warn" : "ok";
        li.textContent = (warn ? "⚠ " : "✓ ") + msg;
        return li;
      })
    );
  }

  function render() {
    posts.sort((a, b) => a.date.localeCompare(b.date));
    $("#post-list").replaceChildren(
      ...posts.map((p) => {
        const li = document.createElement("li");
        li.className = `post ${p.status}`;
        const info = document.createElement("button");
        info.className = "post-info";
        info.textContent = `${p.date || "sans date"} · ${FORMATS[p.format]} · ${STATUSES[p.status]} — ${p.caption.split("\n")[0].slice(0, 80) || "(vide)"}`;
        info.onclick = () => edit(p);
        const copy = document.createElement("button");
        copy.textContent = "Copier";
        copy.onclick = () => navigator.clipboard.writeText(p.caption);
        const del = document.createElement("button");
        del.textContent = "Supprimer";
        del.onclick = () => {
          if (!confirm("Supprimer ce post du planning ?")) return;
          posts = posts.filter((x) => x.id !== p.id);
          savePosts(posts);
          render();
        };
        li.append(info, copy, del);
        return li;
      })
    );
  }

  function edit(p) {
    form.id.value = p?.id || "";
    form.date.value = p?.date || "";
    form.format.value = p?.format || "reel";
    form.status.value = p?.status || "idea";
    form.caption.value = p?.caption || "";
    check();
  }

  form.caption.oninput = check;
  form.format.onchange = check;
  form.onsubmit = (e) => {
    e.preventDefault();
    const p = { id: form.id.value || crypto.randomUUID(), date: form.date.value, format: form.format.value, status: form.status.value, caption: form.caption.value };
    posts = posts.filter((x) => x.id !== p.id).concat(p);
    savePosts(posts);
    render();
    edit(null);
  };
  $("#post-new").onclick = () => edit(null);
  $("#post-import").onclick = () => $("#post-import-file").click();
  $("#post-import-file").onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const incoming = parseImport(await file.text());
      const ids = new Set(incoming.map((p) => p.id));
      posts = posts.filter((p) => !ids.has(p.id)).concat(incoming);
      savePosts(posts);
      render();
      alert(`${incoming.length} posts importés.`);
    } catch (err) {
      alert(`Import impossible : ${err.message}`);
    }
  };

  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const api = (method, params = {}) => invoke("pad_api", { method, params });
  const openPad = async (id) => {
    const { pad_url } = await invoke("profile_get");
    if (!pad_url) return alert("Adresse du pad manquante : ajoute « pad_url » dans profile.json.");
    invoke("plugin:opener|open_url", { url: pad_url.replace(/\/$/, "") + "/p/" + encodeURIComponent(id) });
  };
  const status = (msg) => ($("#pad-status").textContent = msg);
  // true if the pad was just created, false if it already existed
  const ensurePad = (padID) =>
    api("createPad", { padID }).then(
      () => true,
      (e) => {
        if (/already exist/i.test(e)) return false;
        throw e;
      }
    );
  const padAction = (fn) => async (e) => {
    e?.preventDefault();
    try {
      await fn(e);
    } catch (err) {
      status(`Pad : ${err}`);
    }
  };
  const draftPad = () => (form.id.value ? `atelier-${form.id.value}` : null);

  $("#pad-key").onsubmit = padAction(async (e) => {
    const key = e.target.key.value.trim();
    if (!key) return;
    await invoke("pad_set_key", { key });
    e.target.reset();
    status("Clé enregistrée.");
  });
  $("#pad-send").onclick = padAction(async () => {
    const padID = draftPad();
    if (!padID) return status("Enregistre le post d'abord.");
    // setText replaces the whole pad: don't silently erase what co-authors wrote there
    if (!(await ensurePad(padID))) {
      const { text } = await api("getText", { padID });
      if (text.trim() && text.trim() !== form.caption.value.trim() && !confirm("Le pad contient déjà un autre texte. Le remplacer ?")) return;
    }
    await api("setText", { padID, text: form.caption.value });
    await openPad(padID);
    status("Brouillon envoyé sur le pad.");
  });
  $("#pad-fetch").onclick = padAction(async () => {
    const padID = draftPad();
    if (!padID) return status("Enregistre le post d'abord.");
    const { text } = await api("getText", { padID });
    form.caption.value = text.replace(/\n$/, "");
    check();
    status("Texte récupéré : pense à enregistrer.");
  });
  $("#pad-new").onsubmit = padAction(async (e) => {
    const padID = padSlug(e.target.name.value);
    if (!padID) return;
    await ensurePad(padID);
    await openPad(padID);
    e.target.reset();
    status(`Pad « ${padID} » ouvert.`);
  });
  $("#pad-list").onclick = padAction(async () => {
    const { padIDs } = await api("listAllPads");
    status(`${padIDs.length} pad${padIDs.length > 1 ? "s" : ""}.`);
    $("#pad-pads").replaceChildren(
      ...padIDs.map((padID) => {
        const li = document.createElement("li");
        li.className = "post";
        const name = document.createElement("button");
        name.className = "post-info";
        name.textContent = padID;
        name.onclick = padAction(() => openPad(padID));
        const imp = document.createElement("button");
        imp.textContent = "Importer les idées";
        imp.onclick = padAction(async () => {
          const ideas = ideasFromText((await api("getText", { padID })).text);
          if (!ideas.length || !confirm(`Ajouter ${ideas.length} idée${ideas.length > 1 ? "s" : ""} au planning ?`)) return;
          posts = posts.concat(ideas.map((caption) => ({ id: crypto.randomUUID(), date: "", format: "post", status: "idea", caption })));
          savePosts(posts);
          render();
          status(`${ideas.length} idées importées depuis « ${padID} ».`);
        });
        li.append(name, imp);
        return li;
      })
    );
  });

  const brief = () => Object.fromEntries(["hook", "seen", "pain", "next", "when", "ask"].map((k) => [k, form[k].value]));
  $("#brief-fill").onclick = () => {
    if (form.caption.value.trim() && !confirm("Remplacer la légende actuelle ?")) return;
    form.caption.value = briefToCaption(brief());
    check();
  };
  const aiStatus = (msg) => ($("#ai-status").textContent = msg);
  const ai = async (mode, text) => {
    aiStatus("Claude écrit…");
    try {
      return await invoke("caption_ai", { mode, text });
    } finally {
      aiStatus("");
    }
  };
  const showOptions = (options) =>
    $("#ai-options").replaceChildren(
      ...options.map((o) => {
        const div = document.createElement("div");
        div.className = "ai-option";
        const p = document.createElement("p");
        p.textContent = o;
        const use = document.createElement("button");
        use.type = "button";
        use.textContent = "Utiliser";
        use.onclick = () => {
          form.caption.value = o;
          check();
        };
        div.append(p, use);
        return div;
      })
    );
  $("#brief-ai").onclick = async () => {
    const text = `Format : ${FORMATS[form.format.value]}\n${briefToCaption(brief())}\n\nBrouillon actuel :\n${form.caption.value}`;
    try {
      // the prompt asks for options separated by "---", same as a thread
      showOptions(threadStats(await ai("caption", text)).map((p) => p.text));
    } catch (err) {
      aiStatus(`Claude : ${err}`);
    }
  };
  // shown as a proposal, not applied: Robin compares before replacing his text
  $("#fix-ai").onclick = async () => {
    if (!form.caption.value.trim()) return aiStatus("Rien à corriger.");
    try {
      showOptions([await ai("fix", form.caption.value)]);
    } catch (err) {
      aiStatus(`Claude : ${err}`);
    }
  };
  $("#bluesky-ai").onclick = async () => {
    if (!form.caption.value.trim()) return aiStatus("Écris d'abord la légende Insta.");
    try {
      const caption = await ai("bluesky", form.caption.value);
      posts = posts.concat({ id: crypto.randomUUID(), date: form.date.value, format: "thread", status: "idea", caption });
      savePosts(posts);
      render();
      aiStatus("Thread Bluesky ajouté au planning.");
    } catch (err) {
      aiStatus(`Claude : ${err}`);
    }
  };

  let bank;
  try {
    bank = JSON.parse(localStorage.getItem(BANK_KEY)) || SEED_BANK;
  } catch {
    bank = SEED_BANK;
  }
  const saveBank = () => {
    try {
      localStorage.setItem(BANK_KEY, JSON.stringify(bank));
    } catch {
      alert("Impossible d'enregistrer les tags.");
    }
    renderBank();
  };
  function renderBank() {
    $("#tag-bank").replaceChildren(
      ...Object.entries(bank).map(([name, tags]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = name;
        b.title = `${tags}\n(clic droit : retirer)`;
        b.onclick = () => {
          form.caption.value = [form.caption.value.trimEnd(), tags].filter(Boolean).join("\n\n");
          check();
        };
        b.oncontextmenu = (e) => {
          e.preventDefault();
          if (!confirm(`Retirer « ${name} » de la banque ?`)) return;
          delete bank[name];
          saveBank();
        };
        return b;
      })
    );
  }
  $("#bank-add").onclick = () => {
    const m = $("#bank-new").value.match(/^([^:]+):(.+)$/);
    if (!m) return alert("Format attendu : Projet : #tags @comptes");
    bank[m[1].trim()] = m[2].trim();
    $("#bank-new").value = "";
    saveBank();
  };
  renderBank();

  render();
  check();
}

const TODO_KEY = "atelier.todos";
const ROUTINE_KEY = "atelier.routine";
const ROUTINE = [
  ["week", "Insta : 1 post (carrousel ou reel) recyclé des stories de la semaine"],
  ["week", "Bluesky : le même contenu en thread de 3-4 posts, en anglais"],
  ["week", "Bluesky : 1-2 photos d'atelier, une phrase en anglais"],
  ["month", "Blog : 1 article (log, tuto ou fiche projet)"],
  ["month", "Insta : carrousel tuto / log (DA v4) + story « nouveau sur le blog »"],
  ["month", "Bluesky : thread qui résume l'article, avec le lien"],
];

export function initRoutine() {
  const $ = (s) => document.querySelector(s);
  let done;
  try {
    done = JSON.parse(localStorage.getItem(ROUTINE_KEY)) || {};
  } catch {
    done = {};
  }
  function render() {
    const isDone = ([period, text]) => done[text] === periodKey(period);
    const left = ROUTINE.filter((r) => !isDone(r)).length;
    $("#routine-count").textContent = `${left} restante${left > 1 ? "s" : ""} / ${ROUTINE.length}`;
    $("#routine-list").replaceChildren(
      ...ROUTINE.map((r) => {
        const [period, text] = r;
        const li = document.createElement("li");
        li.className = isDone(r) ? "todo done" : "todo";
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = isDone(r);
        box.onchange = () => {
          if (box.checked) done[text] = periodKey(period);
          else delete done[text];
          try {
            localStorage.setItem(ROUTINE_KEY, JSON.stringify(done));
          } catch {
            alert("Impossible d'enregistrer la routine.");
          }
          render();
        };
        const tag = document.createElement("span");
        tag.className = "tag";
        tag.textContent = period === "week" ? "Semaine" : "Mois";
        label.append(box, tag, " " + text);
        li.append(label);
        return li;
      })
    );
  }
  render();
}
export function initTodos() {
  const $ = (s) => document.querySelector(s);
  let todos;
  try {
    todos = JSON.parse(localStorage.getItem(TODO_KEY));
  } catch {}
  if (!Array.isArray(todos)) todos = [];
  const save = () => {
    try {
      localStorage.setItem(TODO_KEY, JSON.stringify(todos));
    } catch {
      alert("Impossible d'enregistrer la liste.");
    }
  };
  save();

  function render() {
    const left = todos.filter((t) => !t.done).length;
    $("#todo-count").textContent = `${left} restante${left > 1 ? "s" : ""} / ${todos.length}`;
    $("#todo-list").replaceChildren(
      ...todos.map((t) => {
        const li = document.createElement("li");
        li.className = t.done ? "todo done" : "todo";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = t.done;
        box.setAttribute("aria-label", "Fait");
        box.onchange = () => {
          t.done = box.checked;
          save();
          render();
        };
        const tag = document.createElement("span");
        tag.className = "tag";
        tag.textContent = t.group;
        const text = document.createElement("span");
        text.className = "todo-text";
        text.contentEditable = "plaintext-only";
        text.textContent = t.text;
        text.onkeydown = (e) => e.key === "Enter" && (e.preventDefault(), text.blur());
        text.onblur = () => {
          const v = text.textContent.trim();
          if (v === t.text) return;
          if (v) t.text = v;
          else todos = todos.filter((x) => x !== t);
          save();
          render();
        };
        li.append(box, tag, text);
        (t.copy || []).forEach((text, i) => {
          const b = document.createElement("button");
          b.textContent = t.copy.length > 1 ? `Copier ${i + 1}` : "Copier";
          b.title = text;
          b.onclick = () => navigator.clipboard.writeText(text);
          li.append(b);
        });
        const del = document.createElement("button");
        del.textContent = "✕";
        del.setAttribute("aria-label", "Supprimer la tâche");
        del.onclick = () => {
          todos = todos.filter((x) => x !== t);
          save();
          render();
        };
        li.append(del);
        return li;
      })
    );
  }

  $("#todo-form").onsubmit = (e) => {
    e.preventDefault();
    const text = e.target.text.value.trim();
    if (!text) return;
    todos.push({ id: crypto.randomUUID(), group: "Perso", text, done: false });
    e.target.reset();
    save();
    render();
  };
  render();
}

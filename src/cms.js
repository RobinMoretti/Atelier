const $ = (s) => document.querySelector(s);
const RECO_KEY = "atelier.cmsRecos";
const choiceValue = (c) => (typeof c === "object" ? c.value : c);

// How a Directus field is edited here; null = not editable in this form (relations, files, ids, hidden).
export function fieldKind(f) {
  const m = f.meta || {};
  if (m.hidden || m.readonly || f.type === "alias" || f.schema?.is_primary_key) return null;
  if (f.type === "boolean") return "bool";
  if (m.options?.choices?.length) return f.type === "json" ? "multi" : "select";
  if (m.interface === "tags") return "tags";
  if (f.type === "text") return "textarea";
  if (f.type === "date") return "date";
  if (f.type === "dateTime" || f.type === "timestamp") return "datetime";
  if (["integer", "bigInteger", "float", "decimal"].includes(f.type)) return "number";
  if (f.type === "string") return "text";
  return null;
}

// Form value -> Directus value. Dates are stored at noon like the existing items, so time zones never shift the day.
export function fromForm(kind, raw) {
  if (kind === "bool") return raw;
  if (kind === "multi") return raw.length ? raw : null;
  if (kind === "tags") return raw.trim() ? raw.split(",").map((t) => t.trim()).filter(Boolean) : null;
  if (raw === "") return null;
  if (kind === "datetime") return `${raw}T12:00:00`;
  if (kind === "number") return Number(raw);
  return raw;
}

// Claude's answer -> { changes, recommendations }, keeping only fields the form knows.
export function parseAi(text, known) {
  const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  const changes = Object.fromEntries(Object.entries(json.changes || {}).filter(([k]) => known.includes(k)));
  const recommendations = (json.recommendations || []).filter((r) => typeof r === "string" && r.trim());
  return { changes, recommendations };
}

export function initCms() {
  const { invoke } = window.__TAURI__.core;
  const api = (method, path, body) => invoke("cms_api", { method, path, body });
  let fields = [];
  let items = [];
  let cur = null; // item being edited, {} for a new one
  let dirty = false;
  const status = (msg) => ($("#cv-status").textContent = msg);
  const coll = () => $("#cv-coll").value;
  const title = (it) => it.title || it.name || `#${it.id}`;
  const when = (it) => it.starting_date || it.date || "";
  const discard = () => !dirty || confirm("Modifications non enregistrées. Les abandonner ?");

  let recos = {};
  try {
    recos = JSON.parse(localStorage.getItem(RECO_KEY)) || {};
  } catch {}
  const saveRecos = () => localStorage.setItem(RECO_KEY, JSON.stringify(recos));
  const recoKey = () => `${coll()}:${cur?.id ?? "new"}`;

  $("#cv-token").onsubmit = async (e) => {
    e.preventDefault();
    const token = e.target.token.value.trim();
    if (!token) return;
    await invoke("cms_set_token", { token });
    e.target.reset();
    $("#cv-token-status").textContent = "Token enregistré.";
    load();
  };

  async function load() {
    status("Chargement…");
    try {
      const [f, it] = await Promise.all([api("GET", `fields/${coll()}`), api("GET", `items/${coll()}?fields=*&limit=-1`)]);
      fields = f.map((x) => ({ ...x, kind: fieldKind(x) })).filter((x) => x.kind);
      items = it.sort((a, b) => when(b).localeCompare(when(a)));
      status("");
      dirty = false;
      edit(null);
    } catch (e) {
      status(`Erreur : ${e}`);
    }
  }

  function renderList() {
    $("#cv-list").replaceChildren(
      ...items.map((it) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = it === cur ? "active" : "";
        b.append(Object.assign(document.createElement("strong"), { textContent: title(it) }));
        b.append(Object.assign(document.createElement("small"), { textContent: [it.status, when(it).slice(0, 10)].filter(Boolean).join(" · ") }));
        b.onclick = () => discard() && edit(it);
        const li = document.createElement("li");
        li.append(b);
        return li;
      })
    );
  }

  function edit(it) {
    cur = it;
    dirty = false;
    $("#cv-edit").hidden = !it;
    renderList();
    if (!it) return;
    $("#cv-fields").replaceChildren(...fields.map(fieldEl));
    $("#cv-ask").value = "";
    $("#cv-ai-status").textContent = "";
    renderRecos();
  }

  function fieldEl(f) {
    const label = document.createElement("label");
    label.className = `cv-field cv-${f.kind}`;
    label.dataset.field = f.field;
    label.append(f.meta?.note && !f.meta.note.startsWith("$t:") ? `${f.field} · ${f.meta.note}` : f.field);
    const choices = (f.meta.options?.choices || []).map(choiceValue);
    let el;
    if (f.kind === "textarea") el = Object.assign(document.createElement("textarea"), { rows: 5 });
    else if (f.kind === "select" || f.kind === "multi") {
      el = document.createElement("select");
      el.multiple = f.kind === "multi";
      el.append(...(el.multiple ? [] : [new Option("—", "")]), ...choices.map((c) => new Option(c, c)));
    } else {
      el = document.createElement("input");
      el.type = { bool: "checkbox", date: "date", datetime: "date", number: "number" }[f.kind] || "text";
    }
    el.name = f.field;
    setValue(f, el, cur[f.field]);
    el.oninput = el.onchange = () => (dirty = true);
    label.append(el);
    return label;
  }

  function setValue(f, el, v) {
    if (f.kind === "bool") el.checked = !!v;
    else if (f.kind === "multi") [...el.options].forEach((o) => (o.selected = (v || []).includes(o.value)));
    else if (f.kind === "tags") el.value = (v || []).join(", ");
    else if (f.kind === "date" || f.kind === "datetime") el.value = v ? String(v).slice(0, 10) : "";
    else el.value = v ?? "";
  }

  function formData() {
    const form = $("#cv-form");
    return Object.fromEntries(
      fields.map((f) => {
        const el = form.elements[f.field];
        const raw = f.kind === "bool" ? el.checked : f.kind === "multi" ? [...el.selectedOptions].map((o) => o.value) : el.value;
        return [f.field, fromForm(f.kind, raw)];
      })
    );
  }

  $("#cv-form").onsubmit = async (e) => {
    e.preventDefault();
    const data = formData();
    status("Enregistrement…");
    try {
      if (cur.id) {
        Object.assign(cur, await api("PATCH", `items/${coll()}/${cur.id}`, data));
      } else {
        const created = await api("POST", `items/${coll()}`, { ...Object.fromEntries(Object.entries(data).filter(([, v]) => v != null)), status: data.status || "draft" });
        recos[`${coll()}:${created.id}`] = recos[recoKey()] || [];
        delete recos[recoKey()];
        saveRecos();
        cur = created;
        items.unshift(created);
      }
      dirty = false;
      document.querySelectorAll(".cv-field.changed").forEach((l) => l.classList.remove("changed"));
      status("Enregistré dans Directus.");
      renderList();
    } catch (e) {
      status(`Erreur : ${e}`);
    }
  };

  $("#cv-new").onclick = () => discard() && edit({});
  let prevColl = coll();
  $("#cv-coll").onchange = () => {
    if (!discard()) return ($("#cv-coll").value = prevColl);
    prevColl = coll();
    load();
  };

  $("#cv-ai").onclick = async () => {
    $("#cv-ai").disabled = true;
    $("#cv-ai-status").textContent = "Claude travaille sur la fiche (jusqu'à 2 minutes)…";
    try {
      const desc = fields.map((f) => ({ field: f.field, type: f.type, interface: f.meta?.interface, choices: f.meta?.options?.choices?.map(choiceValue) }));
      const text = await invoke("cms_ai", { collection: coll(), fields: JSON.stringify(desc), item: JSON.stringify(formData()), ask: $("#cv-ask").value });
      const { changes, recommendations } = parseAi(text, fields.map((f) => f.field));
      for (const [k, v] of Object.entries(changes)) {
        setValue(fields.find((x) => x.field === k), $("#cv-form").elements[k], v);
        $(`.cv-field[data-field="${k}"]`).classList.add("changed");
      }
      if (Object.keys(changes).length) dirty = true;
      addRecos(recommendations);
      $("#cv-ai-status").textContent = `${Object.keys(changes).length} champ(s) proposé(s), surlignés : relis puis enregistre.`;
    } catch (e) {
      $("#cv-ai-status").textContent = `Erreur : ${e}`;
    } finally {
      $("#cv-ai").disabled = false;
    }
  };

  function addRecos(list) {
    const mine = (recos[recoKey()] ||= []);
    const seen = new Set(mine.map((r) => r.text.toLowerCase()));
    for (const text of list) if (!seen.has(text.toLowerCase())) mine.push({ text, done: false });
    saveRecos();
    renderRecos();
  }

  function renderRecos() {
    const list = recos[recoKey()] || [];
    const update = () => {
      recos[recoKey()] = list.filter((r) => r.text);
      saveRecos();
      renderRecos();
    };
    $("#cv-recos").replaceChildren(
      ...list.map((r) => {
        const li = document.createElement("li");
        li.className = r.done ? "todo done" : "todo";
        const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: r.done });
        box.setAttribute("aria-label", "Fait");
        box.onchange = () => ((r.done = box.checked), update());
        const text = Object.assign(document.createElement("span"), { className: "todo-text", textContent: r.text });
        text.contentEditable = "plaintext-only";
        text.onkeydown = (e) => e.key === "Enter" && (e.preventDefault(), text.blur());
        text.onblur = () => text.textContent.trim() !== r.text && ((r.text = text.textContent.trim()), update());
        const del = Object.assign(document.createElement("button"), { type: "button", textContent: "✕" });
        del.setAttribute("aria-label", "Supprimer la recommandation");
        del.onclick = () => ((r.text = ""), update());
        li.append(box, text, del);
        return li;
      })
    );
  }

  $("#cv-reco-form").onsubmit = (e) => {
    e.preventDefault();
    const text = e.target.text.value.trim();
    if (text) addRecos([text]);
    e.target.reset();
  };

  load();
}

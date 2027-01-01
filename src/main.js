import { initPaletteView } from "./palette.js";
import { initVideoView } from "./video.js";
import { initMailView, initTodoView, todoKey, reportsKey } from "./mail.js";
import { chatServer, initSettingsView, initBriqueSettings } from "./settings.js";

const { invoke } = window.__TAURI__.core;
const $ = (s) => document.querySelector(s);
const BRIQUES_KEY = "atelier.briques";
const VIEW_KEY = "atelier.view";

// The catalogue: what "+ Ajouter" offers. A brique is one configured instance of a type.
const types = {
  mail: {
    label: "Mails + Todo",
    name: "Mails",
    desc: "Analyse tes mails avec l'IA : rapport trié, brouillons de réponse, agenda et todo reliée aux mails. Un compte Gmail par brique : ajoute-en une par boîte (Pro, Perso…).",
    settingsHint: "Brique Mails + Todo. Chaque brique de ce type a son propre compte Gmail, sa propre todo et ses propres consignes.",
    views: { mail: ["Mails", "tpl-mail"], todo: ["Todo", "tpl-todo"] },
  },
  palette: {
    label: "Palette",
    name: "Palette",
    desc: "Extrait la palette de couleurs d'une image. Export .gpl (Godot, Aseprite, Krita, GIMP) ou hex (Lospec).",
    settingsHint: "Brique Palette : extraction des couleurs d'une image.",
    views: { palette: ["Palette", "tpl-palette"] },
  },
  video: {
    label: "Floutage vidéo",
    name: "Floutage",
    desc: "Floute automatiquement les visages d'une vidéo, son conservé. Nécessite uv et ffmpeg.",
    settingsHint: "Brique Floutage vidéo : floute les visages d'une vidéo (uv et ffmpeg nécessaires).",
    views: { video: ["Floutage", "tpl-video"] },
  },
};

const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

// First launch of the briques version: existing data becomes a "Pro" Mails + Todo brique, plus Palette and Floutage,
// so nothing is lost. Old keys are copied, not deleted. A brand new install starts with an empty menu.
async function migrate() {
  const legacy = ["atelier.esadTodos", "atelier.mailReports", "atelier.mailNotes"].some((k) => localStorage.getItem(k) !== null);
  if (!legacy) return [];
  const accounts = await invoke("google_accounts").catch(() => []);
  const pro = { id: "pro", type: "mail", name: "Pro", account: accounts[0] || "", notes: localStorage.getItem("atelier.mailNotes") ?? "" };
  if (localStorage.getItem("atelier.esadTodos") !== null) localStorage.setItem(todoKey("pro"), localStorage.getItem("atelier.esadTodos"));
  if (localStorage.getItem("atelier.mailReports") !== null) localStorage.setItem(reportsKey("pro"), localStorage.getItem("atelier.mailReports"));
  return [pro, { id: "palette", type: "palette", name: "Palette" }, { id: "video", type: "video", name: "Floutage" }];
}

let claudeCache = null;
const app = {
  types,
  briques: [],
  save() {
    localStorage.setItem(BRIQUES_KEY, JSON.stringify(app.briques));
  },
  // Claude Code installed? Checked once, or again when `fresh`.
  async claude(fresh = false) {
    if (fresh || claudeCache === null) claudeCache = await invoke("claude_available");
    return claudeCache;
  },
  renderNav,
  show,
  remove(b) {
    app.briques = app.briques.filter((x) => x !== b);
    for (const k of [todoKey(b.id), reportsKey(b.id)]) localStorage.removeItem(k);
    app.save();
    show(app.briques[0] ? { id: app.briques[0].id } : { page: "welcome" });
  },
};
let state = {};

// One block per brique: a single-view brique is one entry named after it; a multi-view one is its name over its views.
// The ⋮⋮ grip drags a block to reorder the menu.
function renderNav() {
  const blocks = app.briques.map((b) => {
    const block = document.createElement("div");
    block.className = "brique";
    block.dataset.id = b.id;
    const head = document.createElement("div");
    head.className = "brique-head";
    const views = Object.entries(types[b.type].views);
    const mine = state.id === b.id;
    if (views.length === 1) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = mine ? "active" : "";
      btn.textContent = b.name;
      btn.onclick = () => show({ id: b.id });
      head.append(btn);
    } else {
      const name = document.createElement("span");
      name.className = "nav-group" + (mine ? " current" : "");
      name.textContent = b.name;
      head.append(name);
    }
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "grip";
    grip.textContent = "⋮⋮";
    grip.title = "Glisser pour déplacer";
    grip.setAttribute("aria-label", `Déplacer ${b.name}`);
    grip.onpointerdown = (e) => dragBrique(e, block);
    head.append(grip);
    block.append(head);
    if (views.length > 1)
      for (const [v, [label]] of views) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sub" + (mine && state.view === v ? " active" : "");
        btn.textContent = label;
        btn.onclick = () => show({ id: b.id, view: v });
        block.append(btn);
      }
    return block;
  });
  $("#nav-briques").replaceChildren(...blocks);
  $("#nav-add").classList.toggle("active", state.page === "catalogue");
  $("#nav-settings").classList.toggle("active", state.page === "settings");
}

// Pointer events, not HTML5 drag and drop: Tauri captures native drags for file drops.
function dragBrique(e, block) {
  e.preventDefault();
  const list = block.parentElement;
  block.classList.add("dragging");
  const move = (ev) => {
    const after = [...list.children].find((x) => x !== block && ev.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
    list.insertBefore(block, after || null);
  };
  const drop = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", drop);
    const order = [...list.children].map((x) => x.dataset.id);
    app.briques.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    app.save();
    renderNav();
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", drop);
}

function mount(tplId) {
  const root = $("#view");
  root.replaceChildren($(`#${tplId}`).content.cloneNode(true));
  return root;
}

// state: { id, view } for a brique (view "settings" = its own settings), or { page: "catalogue" | "settings" | "welcome" }
async function show(next) {
  const b = app.briques.find((x) => x.id === next.id);
  if (next.id && !b) next = { page: app.briques.length ? "catalogue" : "welcome" };
  if (b && !next.view) next = { id: b.id, view: Object.keys(types[b.type].views)[0] };
  state = next;
  localStorage.setItem(VIEW_KEY, JSON.stringify(state));
  renderNav();

  if (state.page === "welcome") return mount("tpl-welcome");
  if (state.page === "settings") return initSettingsView(mount("tpl-settings"), app);
  if (state.page === "catalogue") {
    const root = mount("tpl-catalogue");
    root.querySelector(".catalogue").replaceChildren(
      ...Object.entries(types).map(([type, t]) => {
        const card = document.createElement("div");
        card.className = "card";
        card.innerHTML = "<h2></h2><p class='hint'></p><button type='button'>Ajouter</button>";
        card.querySelector("h2").textContent = t.label;
        card.querySelector("p").textContent = t.desc;
        card.querySelector("button").onclick = () => {
          const brique = { id: crypto.randomUUID().slice(0, 8), type, name: t.name };
          app.briques.push(brique);
          app.save();
          // base configuration right away
          show({ id: brique.id, view: "settings" });
        };
        return card;
      })
    );
    return;
  }

  if (state.view === "settings") {
    const root = mount("tpl-brique-settings");
    root.querySelector("[data-title]").textContent = `${b.name} · Réglages`;
    return initBriqueSettings(root, b, app);
  }
  const [label, tpl] = types[b.type].views[state.view];
  const root = mount(tpl);
  root.querySelector("[data-title]").textContent = `${b.name} · ${label}`;
  root.querySelectorAll("[data-settings]").forEach((x) => (x.onclick = () => show({ id: b.id, view: "settings" })));
  if (state.view === "palette") initPaletteView(root);
  if (state.view === "video") initVideoView(root);
  if (state.view === "todo") initTodoView(root, b);
  if (state.view === "mail") {
    const server = chatServer();
    initMailView(root, b, { server, claudeOk: !server && await app.claude() });
  }
}

$("#nav-add").onclick = () => show({ page: "catalogue" });
$("#nav-settings").onclick = () => show({ page: "settings" });

app.briques = load(BRIQUES_KEY, null) ?? (await migrate());
app.save();
show(load(VIEW_KEY, null) ?? (app.briques[0] ? { id: app.briques[0].id } : { page: "welcome" }));

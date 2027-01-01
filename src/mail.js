const TASK = /^(\s*[-*] )\[([ xX])\] /;

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s) =>
  esc(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|\W)[*_](\S.*?)[*_](?=\W|$)/g, "$1<em>$2</em>")
    .replace(/`(.+?)`/g, "<code>$1</code>");

// shortcut: covers what the report uses (titres, listes, cases, gras, italique, code), not tables or links; swap for a real parser if Claude starts using them
export function renderMd(md) {
  let html = "";
  let list = null;
  let task = 0;
  const close = () => list && ((html += `</${list}>`), (list = null));
  for (const line of md.split("\n")) {
    const h = line.match(/^(#{1,4})\s+(.*)/);
    const t = line.match(TASK);
    const li = line.match(/^\s*(?:[-*]|(\d+)\.)\s+(.*)/);
    if (h) {
      close();
      html += `<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`;
    } else if (t || li) {
      const tag = li?.[1] ? "ol" : "ul";
      if (list !== tag) close(), (html += `<${(list = tag)}>`);
      html += t
        ? `<li class="task"><label><input type="checkbox" data-i="${task++}"${t[2] === " " ? "" : " checked"} /> ${inline(line.slice(t[0].length))}</label></li>`
        : `<li>${inline(li[2])}</li>`;
    } else if (line.trim()) {
      close();
      html += `<p>${inline(line)}</p>`;
    } else close();
  }
  close();
  return html;
}

// Pulls the to-do and priority sections out of a report: their items go to the brique's to-do list, the rest stays as the report.
export function splitTodos(md) {
  let todo = false;
  let prio = false;
  const tasks = [];
  const keep = [];
  for (const l of md.split("\n")) {
    const h = l.match(/^#{1,4}\s+(.*)/);
    if (h) todo = (prio = /priorit/i.test(h[1])) || /faire|t[aâ]che|todo/i.test(h[1]);
    if (!todo) keep.push(l);
    else if (!h) {
      const t = l.match(TASK);
      const li = l.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
      if (!t && !li) continue;
      let text = t ? l.slice(t[0].length).trim() : li[1].trim();
      // "[fil:ID]" = Gmail thread the task comes from
      const fil = text.match(/\s*\[fil:\s*([\w-]+)\]\s*$/);
      if (fil) text = text.slice(0, fil.index).trim();
      tasks.push({ text, done: !!t && t[2] !== " ", prio, ...(fil && { thread: fil[1] }) });
    }
  }
  return { text: keep.join("\n").trim(), tasks };
}

const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const store = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    alert("Impossible d'enregistrer.");
  }
};
// Each Mails + Todo brique keeps its own to-do and reports.
export const todoKey = (id) => `atelier.${id}.todos`;
export const reportsKey = (id) => `atelier.${id}.reports`;

// Adds report tasks to a brique's to-do: skips tasks already listed (same text, case-insensitive), a priority task promotes its duplicate.
export function addTodos(id, tasks, from) {
  const todos = load(todoKey(id), []);
  for (const t of tasks) {
    const dup = todos.find((x) => x.text.toLowerCase() === t.text.toLowerCase());
    if (dup) {
      dup.prio ||= t.prio;
      dup.thread ||= t.thread;
    } else todos.push({ id: crypto.randomUUID(), text: t.text, done: t.done, prio: t.prio, from, thread: t.thread });
  }
  store(todoKey(id), todos);
}

const openTodos = (id) => load(todoKey(id), []).filter((t) => !t.done).map((t) => t.text);

export function initTodoView(root, brique) {
  const $ = (s) => root.querySelector(s);
  let todos = load(todoKey(brique.id), []);
  const save = () => store(todoKey(brique.id), todos);

  function render() {
    const left = todos.filter((t) => !t.done).length;
    $(".todo-count").textContent = `${left} restante${left > 1 ? "s" : ""} / ${todos.length}`;
    const items = todos.map((t) => {
        const li = document.createElement("li");
        li.className = t.done ? "todo done" : "todo";
        li.dataset.id = t.id;
        const grip = document.createElement("button");
        grip.className = "grip";
        grip.textContent = "⋮⋮";
        grip.title = "Glisser pour déplacer (ou ↑ / ↓)";
        grip.setAttribute("aria-label", "Déplacer la tâche");
        grip.onpointerdown = (e) => drag(e, li);
        grip.onkeydown = (e) => {
          const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
          // move within the item's own section
          const same = todos.filter((x) => !!x.prio === !!t.prio);
          const o = same[same.indexOf(t) + d];
          if (!d || !o) return;
          e.preventDefault();
          const i = todos.indexOf(t);
          const j = todos.indexOf(o);
          [todos[i], todos[j]] = [o, t];
          save();
          render();
          $(`[data-id="${t.id}"] .grip`).focus();
        };
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = t.done;
        box.setAttribute("aria-label", "Fait");
        box.onchange = () => {
          t.done = box.checked;
          save();
          render();
        };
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
        const star = document.createElement("button");
        star.textContent = t.prio ? "★" : "☆";
        star.title = t.prio ? "Retirer des prioritaires" : "Passer en prioritaire";
        star.setAttribute("aria-label", "Prioritaire");
        star.setAttribute("aria-pressed", !!t.prio);
        star.onclick = () => {
          t.prio = !t.prio;
          save();
          render();
        };
        li.append(grip, box, star, text);
        if (t.from) {
          const tag = document.createElement("span");
          tag.className = "tag";
          tag.textContent = t.from;
          li.append(tag);
        }
        if (t.thread) {
          const mail = document.createElement("button");
          mail.textContent = "✉";
          mail.title = "Ouvrir le fil Gmail";
          mail.setAttribute("aria-label", "Ouvrir le mail d'origine");
          // authuser picks the brique's mailbox when the browser holds several Google accounts (else Gmail opens the default one)
          mail.onclick = () => {
            const user = brique.account ? `?authuser=${encodeURIComponent(brique.account)}` : "";
            window.__TAURI__.core.invoke("plugin:opener|open_url", { url: `https://mail.google.com/mail/${user}#all/${t.thread}` });
          };
          li.append(mail);
        }
        const edit = document.createElement("button");
        edit.textContent = "✎";
        edit.setAttribute("aria-label", "Modifier la tâche");
        edit.onclick = () => {
          text.focus();
          getSelection().selectAllChildren(text);
          getSelection().collapseToEnd();
        };
        li.append(edit);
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
      });
    $(".prio-list").replaceChildren(...items.filter((_, i) => todos[i].prio));
    $(".rest-list").replaceChildren(...items.filter((_, i) => !todos[i].prio));
  }

  // Pointer events, not HTML5 drag and drop: Tauri captures native drags for the video tab's file drop.
  function drag(e, li) {
    e.preventDefault();
    const list = li.parentElement;
    li.classList.add("dragging");
    const move = (ev) => {
      const after = [...list.children].find((x) => x !== li && ev.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
      list.insertBefore(li, after || null);
    };
    const drop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", drop);
      const order = [...$(".prio-list").children, ...$(".rest-list").children].map((x) => x.dataset.id);
      todos.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      save();
      render();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", drop);
  }

  // Pointer events, not HTML5 drag and drop: Tauri captures native drags for the video brique's file drop.
  function drag(e, li) {
    e.preventDefault();
    const list = li.parentElement;
    li.classList.add("dragging");
    const move = (ev) => {
      const after = [...list.children].find((x) => x !== li && ev.clientY < x.getBoundingClientRect().top + x.offsetHeight / 2);
      list.insertBefore(li, after || null);
    };
    const drop = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", drop);
      const order = [...$(".prio-list").children, ...$(".rest-list").children].map((x) => x.dataset.id);
      todos.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      save();
      render();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", drop);
  }

  $(".todo-form").onsubmit = (e) => {
    e.preventDefault();
    const text = e.target.text.value.trim();
    if (!text) return;
    todos.push({ id: crypto.randomUUID(), text, done: false });
    e.target.reset();
    save();
    render();
  };
  $(".todo-clear").onclick = () => {
    todos = todos.filter((t) => !t.done);
    save();
    render();
  };
  render();
}

export function toggleTask(md, i) {
  let n = 0;
  return md.split("\n").map((l) => (TASK.test(l) && n++ === i ? l.replace(TASK, (_, p, c) => `${p}[${c === " " ? "x" : " "}] `) : l)).join("\n");
}

// shortcut: reports live in the webview's localStorage, keep the last 60; move to a file if they must be backed up
export function initMailView(root, brique, { claudeOk, server = null }) {
  const { invoke } = window.__TAURI__.core;
  const $ = (s) => root.querySelector(s);
  const key = reportsKey(brique.id);
  let reports = load(key, []);
  let cur = 0;
  const save = () => store(key, reports);
  const label = (r) => new Date(r.date).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
  // move the to-do section of every report (old ones included, oldest first) into the brique's to-do list
  const moveTodos = (r) => {
    const { text, tasks } = splitTodos(r.text);
    if (tasks.length) addTodos(brique.id, tasks, `mail ${label(r)}`);
    r.text = text;
  };
  [...reports].reverse().forEach(moveTodos);
  save();

  // what is missing before this brique can run, said where it is used
  const need = !brique.account
    ? "Pour utiliser cette brique, choisis le compte Gmail à analyser dans ses réglages."
    : !server && !claudeOk
      ? "Configure une API de chat ou installe Claude Code dans les réglages généraux."
      : "";
  $(".need").hidden = !need;
  $(".need-text").textContent = need;
  const consent = $(".ai-consent input");
  const allowed = () => !need && (!server || consent.checked);
  if (server && !need) {
    $(".ai-consent").hidden = false;
    $(".ai-consent span").textContent = `J’accepte l’envoi des mails, de l’agenda, des tâches, du profil et des consignes à ${server.base} (modèle ${server.model}) pour cette analyse potentiellement payante.`;
    consent.onchange = () => { $(".run").disabled = !allowed(); };
  }
  $(".run").disabled = !allowed();
  $(".account-hint").textContent = brique.account
    ? `Analyse les mails de ${brique.account} : rapport, brouillons de réponse (jamais envoyés), agenda (ajouts et corrections, jamais de suppression ni d'invité) et tâches vers la todo. Sans date : depuis hier (vendredi le lundi). Compte 1 à 3 minutes.`
    : "";

  const render = (i = cur) => {
    cur = i;
    $(".history").replaceChildren(
      ...reports.map((r, j) => new Option(new Date(r.date).toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" }) + (r.since ? ` · depuis le ${r.since.split("-").reverse().join("/")}` : ""), j))
    );
    $(".history").value = i;
    $(".report").innerHTML = reports[i] ? renderMd(reports[i].text) : "";
    $(".edit").hidden = !reports[i];
    $(".editor").hidden = true;
    $(".save").hidden = true;
    $(".report").hidden = false;
  };

  $(".report").onchange = (e) => {
    reports[cur].text = toggleTask(reports[cur].text, +e.target.dataset.i);
    save();
  };
  $(".edit").onclick = () => {
    $(".editor").value = reports[cur].text;
    $(".editor").hidden = $(".save").hidden = false;
    $(".report").hidden = $(".edit").hidden = true;
  };
  $(".save").onclick = () => {
    reports[cur].text = $(".editor").value;
    save();
    render();
  };
  // default "depuis le" to the last report's local day, so no mail falls between two reports
  const sinceLast = () => reports[0] && ($(".since").value = new Date(reports[0].date).toLocaleDateString("sv-SE"));
  $(".history").onchange = (e) => render(+e.target.value);
  $(".run").onclick = async () => {
    if (!allowed()) return;
    $(".run").disabled = true;
    consent.disabled = true;
    $(".status").textContent = "Analyse des mails en cours…";
    try {
      const since = $(".since").value || null;
      const text = await invoke("mail_report", { server, account: brique.account, since, notes: brique.notes || "", open: openTodos(brique.id) });
      // re-read: another view may have changed the list meanwhile
      reports = load(key, []);
      const report = { date: Date.now(), since, text };
      moveTodos(report);
      reports = [report, ...reports].slice(0, 60);
      save();
      $(".status").textContent = "Tâches ajoutées à la todo.";
      render(0);
      sinceLast();
    } catch (e) {
      $(".status").textContent = `Erreur : ${e}`;
    } finally {
      consent.checked = false;
      consent.disabled = false;
      $(".run").disabled = !allowed();
    }
  };
  render(0);
  sinceLast();
}

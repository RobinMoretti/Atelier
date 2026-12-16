const $ = (s) => document.querySelector(s);
const KEY = "atelier.mailReports";
const NOTES_KEY = "atelier.mailNotes";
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

// Pulls the to-do and priority sections out of a report: their items go to the school to-do list, the rest stays as the report.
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

// key name predates the rename to "school": changing it would drop saved to-dos
const TODO_KEY = "atelier.esadTodos";

// Returns { add(tasks, from), open() }: add skips tasks already listed (same text, case-insensitive), a priority task promotes its duplicate; open lists undone texts.
export function initSchoolTodos() {
  let todos = [];
  try {
    todos = JSON.parse(localStorage.getItem(TODO_KEY)) || [];
  } catch {}
  const save = () => {
    try {
      localStorage.setItem(TODO_KEY, JSON.stringify(todos));
    } catch {
      alert("Impossible d'enregistrer la todo.");
    }
  };

  function render() {
    const left = todos.filter((t) => !t.done).length;
    $("#school-todo-count").textContent = `${left} restante${left > 1 ? "s" : ""} / ${todos.length}`;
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
          $(`#school-todo-list [data-id="${t.id}"] .grip`).focus();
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
          mail.onclick = () => window.__TAURI__.core.invoke("plugin:opener|open_url", { url: `https://mail.google.com/mail/#all/${t.thread}` });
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
    $("#school-prio-list").replaceChildren(...items.filter((_, i) => todos[i].prio));
    $("#school-todo-list").replaceChildren(...items.filter((_, i) => !todos[i].prio));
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
      const order = [...$("#school-prio-list").children, ...$("#school-todo-list").children].map((x) => x.dataset.id);
      todos.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      save();
      render();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", drop);
  }

  $("#school-todo-form").onsubmit = (e) => {
    e.preventDefault();
    const text = e.target.text.value.trim();
    if (!text) return;
    todos.push({ id: crypto.randomUUID(), text, done: false });
    e.target.reset();
    save();
    render();
  };
  $("#school-todo-clear").onclick = () => {
    todos = todos.filter((t) => !t.done);
    save();
    render();
  };
  render();

  const add = (tasks, from) => {
    for (const t of tasks) {
      const dup = todos.find((x) => x.text.toLowerCase() === t.text.toLowerCase());
      if (dup) {
        dup.prio ||= t.prio;
        dup.thread ||= t.thread;
      } else todos.push({ id: crypto.randomUUID(), text: t.text, done: t.done, prio: t.prio, from, thread: t.thread });
    }
    save();
    render();
  };
  return { add, open: () => todos.filter((t) => !t.done).map((t) => t.text) };
}

export function toggleTask(md, i) {
  let n = 0;
  return md.split("\n").map((l) => (TASK.test(l) && n++ === i ? l.replace(TASK, (_, p, c) => `${p}[${c === " " ? "x" : " "}] `) : l)).join("\n");
}

// Google account connected by the app itself (OAuth in the browser, token in the OS keychain). The mail analysis switches to it with issue #5.
export function initGoogle() {
  const { invoke } = window.__TAURI__.core;
  const show = (email) => {
    $("#google-status").textContent = email || "non connecté";
    $("#google-connect").hidden = !!email;
    $("#google-disconnect").hidden = !email;
  };
  $("#google-connect").onclick = async () => {
    $("#google-connect").disabled = true;
    $("#google-status").textContent = "Termine la connexion dans ton navigateur…";
    try {
      show(await invoke("google_connect"));
    } catch (e) {
      $("#google-status").textContent = `Erreur : ${e}`;
    } finally {
      $("#google-connect").disabled = false;
    }
  };
  $("#google-disconnect").onclick = async () => {
    await invoke("google_disconnect");
    show(null);
  };
  invoke("google_status").then(show);
}

// shortcut: reports live in the webview's localStorage like the posts, keep the last 60; move to a file if they must be backed up
export function initMail(todo) {
  const { invoke } = window.__TAURI__.core;
  let reports = [];
  let cur = 0;
  try {
    reports = JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {}
  const save = () => localStorage.setItem(KEY, JSON.stringify(reports));
  const label = (r) => new Date(r.date).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
  // move the to-do section of every report (old ones included, oldest first) into the school to-do list
  const moveTodos = (r) => {
    const { text, tasks } = splitTodos(r.text);
    if (tasks.length) todo.add(tasks, `mail ${label(r)}`);
    r.text = text;
  };
  [...reports].reverse().forEach(moveTodos);
  save();

  const render = (i = cur) => {
    cur = i;
    $("#mail-history").replaceChildren(
      ...reports.map((r, j) => new Option(new Date(r.date).toLocaleString("fr-FR", { dateStyle: "full", timeStyle: "short" }) + (r.since ? ` · depuis le ${r.since.split("-").reverse().join("/")}` : ""), j))
    );
    $("#mail-history").value = i;
    $("#mail-report").innerHTML = reports[i] ? renderMd(reports[i].text) : "";
    $("#mail-edit").hidden = !reports[i];
    $("#mail-editor").hidden = true;
    $("#mail-save").hidden = true;
    $("#mail-report").hidden = false;
  };

  $("#mail-report").onchange = (e) => {
    reports[cur].text = toggleTask(reports[cur].text, +e.target.dataset.i);
    save();
  };
  $("#mail-edit").onclick = () => {
    $("#mail-editor").value = reports[cur].text;
    $("#mail-editor").hidden = $("#mail-save").hidden = false;
    $("#mail-report").hidden = $("#mail-edit").hidden = true;
  };
  $("#mail-save").onclick = () => {
    reports[cur].text = $("#mail-editor").value;
    save();
    render();
  };
  // default "depuis le" to the last report's local day, so no mail falls between two reports
  const sinceLast = () => reports[0] && ($("#mail-since").value = new Date(reports[0].date).toLocaleDateString("sv-SE"));
  $("#mail-history").onchange = (e) => render(+e.target.value);
  $("#mail-notes").value = localStorage.getItem(NOTES_KEY) || "";
  $("#mail-notes").oninput = (e) => localStorage.setItem(NOTES_KEY, e.target.value);
  $("#mail-run").onclick = async () => {
    $("#mail-run").disabled = true;
    $("#mail-status").textContent = "Claude lit tes mails…";
    try {
      const since = $("#mail-since").value || null;
      const text = await invoke("mail_report", { since, notes: $("#mail-notes").value, open: todo.open() });
      const report = { date: Date.now(), since, text };
      moveTodos(report);
      reports = [report, ...reports].slice(0, 60);
      save();
      $("#mail-status").textContent = "Tâches ajoutées à la todo Pro.";
      render(0);
      sinceLast();
    } catch (e) {
      $("#mail-status").textContent = `Erreur : ${e}`;
    } finally {
      $("#mail-run").disabled = false;
    }
  };
  render(0);
  sinceLast();
}

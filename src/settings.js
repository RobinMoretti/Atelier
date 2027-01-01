const { invoke } = window.__TAURI__.core;

// window.confirm() shows nothing in the Tauri webview: a destructive button asks for a second click instead.
function confirmClick(button, question, action) {
  const label = button.textContent;
  button.onclick = () => {
    if (!button.classList.contains("confirm")) {
      button.classList.add("confirm");
      button.textContent = question;
      setTimeout(() => {
        button.classList.remove("confirm");
        button.textContent = label;
      }, 5000);
      return;
    }
    action();
  };
}

const openExternal = (e) => {
  e.preventDefault();
  invoke("plugin:opener|open_url", { url: e.currentTarget.href });
};

// Opens Google's consent page; resolves to the connected email, or null (the error is shown in `status`).
async function connectGoogle(button, status) {
  button.disabled = true;
  status.textContent = "Termine la connexion dans ton navigateur…";
  try {
    const email = await invoke("google_connect");
    status.textContent = `Connecté : ${email}`;
    return email;
  } catch (e) {
    status.textContent = `Erreur : ${e}`;
    return null;
  } finally {
    button.disabled = false;
  }
}

const chatKey = "atelier.chat.server";

export function chatServer() {
  return JSON.parse(localStorage.getItem(chatKey) || "null");
}

function initChatSettings($) {
  const base = $(".ai-base"), model = $(".ai-model"), key = $(".ai-key");
  const form = $(".ai-form"), result = $(".ai-result"), forget = $(".ai-forget");
  function render() {
    const server = chatServer();
    $(".ai-active").textContent = server ? `Actif : ${server.base} · ${server.model}` : "Actif : Claude Code";
    base.value = server?.base || "https://api.openai.com/v1";
    model.value = server?.model || "";
    key.value = "";
    forget.hidden = !server;
  }
  base.oninput = () => { key.value = ""; };
  $(".ai-save").onclick = async () => {
    form.disabled = true;
    result.textContent = "Vérification du catalogue…";
    try {
      const server = await invoke("save_chat_server", {
        server: { base: base.value, model: model.value }, key: key.value,
      });
      localStorage.setItem(chatKey, JSON.stringify({ base: server.base, model: server.model }));
      render();
      result.textContent = "Modèle trouvé et sélectionné. Aucune analyse lancée.";
    } catch (e) {
      result.textContent = String(e);
    } finally {
      key.value = "";
      form.disabled = false;
    }
  };
  confirmClick(forget, "Effacer la clé et revenir à Claude Code ?", async () => {
    form.disabled = true;
    try {
      await invoke("forget_chat_server");
      localStorage.removeItem(chatKey);
      result.textContent = "Clé effacée.";
      render();
    } catch (e) {
      result.textContent = String(e);
    } finally {
      form.disabled = false;
    }
  });
  render();
}

// Réglages généraux: connected Google accounts (and which briques use them), AI status.
export async function initSettingsView(root, app) {
  const $ = (s) => root.querySelector(s);
  const render = async () => {
    const accounts = await invoke("google_accounts");
    $(".accounts").replaceChildren(
      ...accounts.map((email) => {
        const users = app.briques.filter((b) => b.account === email).map((b) => b.name);
        const li = document.createElement("li");
        li.className = "row";
        const name = document.createElement("span");
        name.textContent = email;
        const use = document.createElement("span");
        use.setAttribute("role", "status");
        use.textContent = users.length ? `utilisé par ${users.join(", ")}` : "non utilisé";
        const out = document.createElement("button");
        out.type = "button";
        out.textContent = "Déconnecter";
        confirmClick(out, users.length ? `Confirmer ? (${users.join(", ")} ne pourra plus analyser ses mails)` : "Confirmer ?", async () => {
          await invoke("google_disconnect", { email });
          app.briques.filter((b) => b.account === email).forEach((b) => (b.account = ""));
          app.save();
          render();
        });
        li.append(name, use, out);
        return li;
      })
    );
    if (!accounts.length) $(".accounts").innerHTML = '<li class="hint">Aucun compte connecté.</li>';
  };
  $(".connect").onclick = async () => (await connectGoogle($(".connect"), $(".connect-status"))) && render();
  initChatSettings($);
  $(".claude-help").onclick = openExternal;
  const ok = await app.claude(true);
  $(".claude-status").textContent = ok ? "installé" : "introuvable";
  $(".claude-help").hidden = ok;
  render();
}

// A brique's own settings, shown in place of its content.
export async function initBriqueSettings(root, brique, app) {
  const $ = (s) => root.querySelector(s);
  $(".type-hint").textContent = app.types[brique.type].settingsHint;
  $(".mail-only").hidden = brique.type !== "mail";
  $(".name").value = brique.name;
  $(".name").oninput = (e) => {
    brique.name = e.target.value.trim() || app.types[brique.type].name;
    app.save();
    app.renderNav();
  };
  const leave = () => app.show({ id: brique.id });
  $(".done").onclick = leave;
  $(".close").onclick = leave;
  confirmClick($(".delete"), "Confirmer : supprimer la brique et ses données ?", () => app.remove(brique));
  if (brique.type !== "mail") return;

  $(".notes").value = brique.notes || "";
  $(".notes").oninput = (e) => {
    brique.notes = e.target.value;
    app.save();
  };
  const fill = async () => {
    const accounts = await invoke("google_accounts");
    $(".account").replaceChildren(new Option("Choisir un compte…", ""), ...accounts.map((a) => new Option(a, a)));
    $(".account").value = accounts.includes(brique.account) ? brique.account : "";
  };
  $(".account").onchange = (e) => {
    brique.account = e.target.value;
    app.save();
  };
  $(".connect").onclick = async () => {
    const email = await connectGoogle($(".connect"), $(".connect-status"));
    if (!email) return;
    brique.account = email;
    app.save();
    fill();
  };
  const server = chatServer();
  $(".claude-status").textContent = server ? `${server.base} · ${server.model}`
    : (await app.claude()) ? "Claude Code" : "Configure une API ou installe Claude Code (Réglages généraux)";
  fill();
}

const $ = (s) => document.querySelector(s);
const { invoke } = window.__TAURI__.core;

// Google account connected by the app itself (OAuth in the browser, token in the OS keychain). The mail analysis switches to it with issue #5.
export function initGoogle() {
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

// Claude Code is what the mail analysis runs on today: a tool that needs it says so and points to the settings.
export async function initClaude() {
  const ok = await invoke("claude_available");
  $("#claude-status").textContent = ok ? "installé" : "introuvable";
  $("#claude-help").hidden = ok;
  $("#claude-help").onclick = (e) => {
    e.preventDefault();
    invoke("plugin:opener|open_url", { url: e.target.href });
  };
  $("#mail-need").hidden = ok;
  $("#mail-run").disabled = !ok;
}

// [data-goto="tab"] buttons open that tab, like a click in the menu
export function initGoto() {
  document.addEventListener("click", (e) => {
    const tab = e.target.closest("[data-goto]")?.dataset.goto;
    if (tab) $(`nav button[data-tab="${tab}"]`).click();
  });
}

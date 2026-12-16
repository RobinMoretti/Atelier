const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

// The view is rebuilt each time its brique is opened; Tauri listeners are global, so they target the view on screen.
let current = null;
let busy = false;
const $ = (s) => current?.querySelector(s) ?? document.createElement("span");
const onScreen = () => current?.isConnected;

listen("blur-progress", ({ payload }) => {
  const [n, total] = payload.split("/").map(Number);
  if (total) Object.assign($(".video-progress"), { value: n, max: total });
  $(".video-status").textContent = total ? `Image ${n} / ${total}` : `Image ${n}`;
});

// Tauri's drop event gives the real file path, which the HTML drop event hides.
listen("tauri://drag-drop", async ({ payload }) => {
  const path = payload.paths?.[0];
  if (!onScreen() || !path || busy) return;
  busy = true;
  $(".video-drop").classList.add("busy");
  $(".video-reveal").hidden = true;
  $(".video-progress").hidden = false;
  $(".video-progress").removeAttribute("value");
  $(".video-status").textContent = "Préparation… (la première fois, OpenCV se télécharge)";
  try {
    const out = await invoke("video_blur", { path });
    $(".video-status").textContent = `Fait : ${out.split(/[\\/]/).pop()}`;
    $(".video-reveal").hidden = false;
    $(".video-reveal").onclick = () => invoke("plugin:opener|reveal_item_in_dir", { paths: [out] });
  } catch (e) {
    $(".video-status").textContent = `Erreur : ${e}`;
  } finally {
    busy = false;
    $(".video-progress").hidden = true;
    $(".video-drop").classList.remove("busy");
  }
});

export function initVideoView(root) {
  current = root;
  if (busy) {
    $(".video-drop").classList.add("busy");
    $(".video-progress").hidden = false;
    $(".video-status").textContent = "Floutage en cours…";
  }
}

const $ = (s) => document.querySelector(s);

export function initVideo() {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  let out = null;

  listen("blur-progress", ({ payload }) => {
    const [n, total] = payload.split("/").map(Number);
    if (total) Object.assign($("#video-progress"), { value: n, max: total });
    $("#video-status").textContent = total ? `Image ${n} / ${total}` : `Image ${n}`;
  });

  // Tauri's drop event gives the real file path, which the HTML drop event hides.
  listen("tauri://drag-drop", async ({ payload }) => {
    const path = payload.paths?.[0];
    if ($("#tab-video").hidden || !path || $("#video-drop").classList.contains("busy")) return;
    $("#video-drop").classList.add("busy");
    $("#video-reveal").hidden = true;
    $("#video-progress").hidden = false;
    $("#video-progress").removeAttribute("value");
    $("#video-status").textContent = "Préparation… (la première fois, OpenCV se télécharge)";
    try {
      out = await invoke("video_blur", { path });
      $("#video-status").textContent = `Fait : ${out.split(/[\\/]/).pop()}`;
      $("#video-reveal").hidden = false;
    } catch (e) {
      $("#video-status").textContent = `Erreur : ${e}`;
    } finally {
      $("#video-progress").hidden = true;
      $("#video-drop").classList.remove("busy");
    }
  });

  $("#video-reveal").onclick = () => invoke("plugin:opener|reveal_item_in_dir", { paths: [out] });
}

export function initMask() {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  let outs = [];

  listen("tauri://drag-drop", async ({ payload }) => {
    if ($("#tab-mask").hidden || !payload.paths?.length) return;
    $("#mask-reveal").hidden = true;
    try {
      outs = await invoke("image_mask", { paths: payload.paths });
      $("#mask-status").textContent = `Fait : ${outs.map((p) => p.split(/[\\/]/).pop()).join(", ")}`;
      $("#mask-reveal").hidden = false;
    } catch (e) {
      $("#mask-status").textContent = `Erreur : ${e}`;
    }
  });

  $("#mask-reveal").onclick = () => invoke("plugin:opener|reveal_item_in_dir", { paths: outs });
}

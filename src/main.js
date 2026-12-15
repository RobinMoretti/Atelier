import { extractPalette, toHex, toGpl } from "./palette.js";
import { initSocial, initTodos, initRoutine } from "./social.js";
import { initVideo, initMask } from "./video.js";
import { initMail, initSchoolTodos } from "./mail.js";
import { initCms } from "./cms.js";

const $ = (s) => document.querySelector(s);
let palette = [];
let name = "palette";

async function load(file) {
  if (!file || !file.type.startsWith("image/")) return;
  name = file.name.replace(/\.[^.]+$/, "");
  const img = await createImageBitmap(file);
  // shortcut: downscale big images to ~200k px for speed, exact colors of tiny pixel art are kept
  const scale = Math.min(1, Math.sqrt(200000 / (img.width * img.height)));
  const canvas = new OffscreenCanvas(Math.ceil(img.width * scale), Math.ceil(img.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  $("#preview").src = URL.createObjectURL(file);
  $("#drop").hidden = true;
  $("#result").hidden = false;
  palette = extractPalette(ctx.getImageData(0, 0, canvas.width, canvas.height).data, +$("#count").value);
  render();
}

function render() {
  $("#swatches").replaceChildren(
    ...palette.map((c) => {
      const b = document.createElement("button");
      b.className = "swatch";
      b.style.background = `#${toHex(c)}`;
      b.title = `#${toHex(c)} — cliquer pour copier`;
      b.onclick = () => copy(`#${toHex(c)}`);
      return b;
    })
  );
}

async function copy(text) {
  await navigator.clipboard.writeText(text);
  $("#status").textContent = "Copié !";
  setTimeout(() => ($("#status").textContent = ""), 1500);
}

let lastFile;
$("#file").onchange = (e) => load((lastFile = e.target.files[0]));
$("#count").onchange = () => lastFile && load(lastFile);
$("#drop").onclick = () => $("#file").click();
$("#preview").onclick = () => $("#file").click();
document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  if ($("#tab-palette").hidden) return;
  load((lastFile = e.dataTransfer.files[0]));
});
document.addEventListener("paste", (e) => {
  if ($("#tab-palette").hidden) return;
  const item = [...e.clipboardData.items].find((i) => i.type.startsWith("image/"));
  if (item) load((lastFile = item.getAsFile()));
});
$("#copy-gpl").onclick = () => copy(toGpl(palette, name));
$("#copy-hex").onclick = () => copy(palette.map(toHex).join("\n"));

document.querySelectorAll("nav button[data-tab]").forEach((a) => {
  a.onclick = () => {
    document.querySelectorAll("nav button[data-tab]").forEach((x) => x.classList.toggle("active", x === a));
    document.querySelectorAll("main").forEach((m) => (m.hidden = m.id !== `tab-${a.dataset.tab}`));
  };
});
initSocial();
initTodos();
initRoutine();
initVideo();
initMask();
initMail(initSchoolTodos());
initCms();

// the style guide is personal: it lives in profile.json, not in the repo
window.__TAURI__.core.invoke("profile_get").then(({ style_html }) => {
  if (style_html) document.querySelector("#tab-style").innerHTML = style_html;
});

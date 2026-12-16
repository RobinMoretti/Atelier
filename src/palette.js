// Extract a palette from RGBA pixel data: exact colors if few (pixel art), median cut otherwise.
export function extractPalette(data, max) {
  const counts = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue; // skip transparent pixels
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2];
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const colors = [...counts].map(([k, n]) => ({ rgb: [k >> 16, (k >> 8) & 255, k & 255], n }));
  if (colors.length <= max) return colors.sort((a, b) => b.n - a.n).map((c) => c.rgb);

  let boxes = [colors];
  while (boxes.length < max) {
    // split the box with the widest channel range
    let best = null;
    for (const box of boxes) {
      if (box.length < 2) continue;
      for (let ch = 0; ch < 3; ch++) {
        const vals = box.map((c) => c.rgb[ch]);
        const range = Math.max(...vals) - Math.min(...vals);
        if (!best || range > best.range) best = { box, ch, range };
      }
    }
    if (!best) break;
    best.box.sort((a, b) => a.rgb[best.ch] - b.rgb[best.ch]);
    const mid = best.box.length >> 1;
    boxes.splice(boxes.indexOf(best.box), 1, best.box.slice(0, mid), best.box.slice(mid));
  }
  return boxes
    .map((box) => {
      const total = box.reduce((s, c) => s + c.n, 0);
      const rgb = [0, 1, 2].map((ch) => Math.round(box.reduce((s, c) => s + c.rgb[ch] * c.n, 0) / total));
      return { rgb, total };
    })
    .sort((a, b) => b.total - a.total)
    .map((b) => b.rgb);
}

export const toHex = (rgb) => rgb.map((v) => v.toString(16).padStart(2, "0")).join("");

export const toGpl = (palette, name) =>
  `GIMP Palette\nName: ${name}\nColumns: 8\n#\n` +
  palette.map((c) => `${c.map((v) => String(v).padStart(3)).join(" ")}\t#${toHex(c)}`).join("\n") + "\n";

// Palette brique view. Paste and drop listen on the document once (not in Node tests), and act on the view on screen.
let current = null;
if (typeof document !== "undefined") {
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    if (current?.isConnected) current.load(e.dataTransfer.files[0]);
  });
  document.addEventListener("paste", (e) => {
    const item = [...e.clipboardData.items].find((i) => i.type.startsWith("image/"));
    if (item && current?.isConnected) current.load(item.getAsFile());
  });
}

export function initPaletteView(root) {
  const $ = (s) => root.querySelector(s);
  let palette = [];
  let name = "palette";
  let lastFile;


  async function load(file) {
    if (!file || !file.type.startsWith("image/")) return;
    name = file.name.replace(/\.[^.]+$/, "");
    const img = await createImageBitmap(file);
    // shortcut: downscale big images to ~200k px for speed, exact colors of tiny pixel art are kept
    const scale = Math.min(1, Math.sqrt(200000 / (img.width * img.height)));
    const canvas = new OffscreenCanvas(Math.ceil(img.width * scale), Math.ceil(img.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    $(".preview").src = URL.createObjectURL(file);
    $(".drop").hidden = true;
    $(".result").hidden = false;
    palette = extractPalette(ctx.getImageData(0, 0, canvas.width, canvas.height).data, +$(".count").value);
    render();
  }

  function render() {
    $(".swatches").replaceChildren(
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
    $(".status").textContent = "Copié !";
    setTimeout(() => ($(".status").textContent = ""), 1500);
  }

  $(".file").onchange = (e) => load((lastFile = e.target.files[0]));
  $(".count").onchange = () => lastFile && load(lastFile);
  $(".drop").onclick = () => $(".file").click();
  $(".preview").onclick = () => $(".file").click();
  $(".copy-gpl").onclick = () => copy(toGpl(palette, name));
  $(".copy-hex").onclick = () => copy(palette.map(toHex).join("\n"));
  root.load = (file) => load((lastFile = file));
  current = root;
}

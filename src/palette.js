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

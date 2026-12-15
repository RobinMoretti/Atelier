import assert from "node:assert";
import { extractPalette, toGpl } from "./src/palette.js";

const px = (...cols) => new Uint8ClampedArray(cols.flatMap((c) => [...c, 255]));
// pixel art: exact colors, most frequent first
assert.deepStrictEqual(extractPalette(px([255,0,0],[0,0,255],[0,0,255]), 16), [[0,0,255],[255,0,0]]);
// transparent pixels ignored
assert.deepStrictEqual(extractPalette(new Uint8ClampedArray([9,9,9,0, 1,2,3,255]), 16), [[1,2,3]]);
// too many colors -> reduced to max, light vs dark groups averaged
const p = extractPalette(px([0,0,0],[10,10,10],[250,250,250],[240,240,240]), 2);
assert.strictEqual(p.length, 2);
assert.ok(p.some((c) => c[0] < 20) && p.some((c) => c[0] > 230));
assert.ok(toGpl([[255,0,16]], "x").includes("255   0  16\t#ff0010"));
console.log("ok");

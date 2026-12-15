import assert from "node:assert";
import { captionStats } from "./src/social.js";

const short = captionStats("Nouveau devlog Godot #gamedev #pixelart");
assert.deepStrictEqual(short.tags, ["#gamedev", "#pixelart"]);
assert.ok(!short.cut && !short.firstLineCut && !short.tooManyTags);
const long = captionStats("a".repeat(130) + "\nsuite");
assert.ok(long.cut && long.firstLineCut && long.visible.length === 125);
assert.ok(!captionStats("court\n" + "b".repeat(200)).firstLineCut);
assert.ok(captionStats("#a #b #c #d #e #f").tooManyTags);
assert.ok(captionStats("x".repeat(2201)).tooLong);
assert.deepStrictEqual(captionStats("#créa #jeu_vidéo").tags, ["#créa", "#jeu_vidéo"]);
console.log("ok");

import { parseImport } from "./src/social.js";
const imp = parseImport(JSON.stringify([
  { id: "a", date: "2025-05-05", format: "carousel", status: "posted", caption: "Expo" },
  { date: "pas une date", format: "tiktok", caption: "x" },
  { nope: 1 },
]));
assert.strictEqual(imp.length, 2);
assert.deepStrictEqual(imp[0], { id: "a", date: "2025-05-05", format: "carousel", status: "posted", caption: "Expo" });
assert.ok(imp[1].id && imp[1].date === "" && imp[1].format === "post" && imp[1].status === "posted");
assert.throws(() => parseImport("{}"));
console.log("import ok");

import { threadStats, periodKey } from "./src/social.js";
const th = threadStats("Premier post\n---\n" + "é".repeat(301) + "\n  ---  \n\n");
assert.strictEqual(th.length, 2);
assert.ok(!th[0].tooLong && th[1].tooLong && th[1].length === 301);
assert.strictEqual(threadStats("👩‍💻".repeat(300))[0].length, 300); // graphemes, not UTF-16 units
assert.strictEqual(periodKey("week", new Date(2026, 10, 8)), "2026-11-02"); // Sunday -> Monday before
assert.strictEqual(periodKey("week", new Date(2026, 10, 2)), "2026-11-02");
assert.strictEqual(periodKey("month", new Date(2026, 10, 30)), "2026-11-01");
assert.strictEqual(parseImport(JSON.stringify([{ caption: "x", format: "thread" }]))[0].format, "thread");
console.log("bluesky ok");

import { padSlug, ideasFromText } from "./src/social.js";
assert.strictEqual(padSlug("  Résidence Lyon ! 2026 "), "residence-lyon-2026");
assert.strictEqual(padSlug("!!!"), "");
assert.deepStrictEqual(ideasFromText("- reel manette\n\n* Tae! devlog\n• colle chaude\n2) tuto USB\n  idée libre  \n"), ["reel manette", "Tae! devlog", "colle chaude", "tuto USB", "idée libre"]);
console.log("pad ok");

import { briefToCaption } from "./src/social.js";
const lint = captionStats("🔥 Bonjour — ne manquez pas ça");
assert.ok(lint.badStart && lint.dashes && lint.noAsk && lint.jargon[0] === "ne manquez pas");
const clean = captionStats("3 semaines pour l'expo\n\nVous venez jouer ?");
assert.ok(!clean.badStart && !clean.dashes && !clean.noAsk && !clean.jargon.length);
assert.ok(captionStats("#wip c'est parti ?").badStart);
assert.strictEqual(
  briefToCaption({ hook: "3 semaines pour l'expo", seen: "des câbles.", next: "tout brancher", when: "le 28/11", ask: "Vous venez ?" }),
  "3 semaines pour l'expo\n\nAu programme : des câbles.\n\nPlus qu'à tout brancher, le 28/11.\n\nVous venez ?"
);
assert.strictEqual(briefToCaption({}), "");
console.log("lint ok");

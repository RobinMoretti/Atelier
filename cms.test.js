import assert from "node:assert/strict";
import { fieldKind, fromForm, parseAi } from "./src/cms.js";

const f = (type, meta = {}, schema = {}) => ({ type, meta, schema });
assert.equal(fieldKind(f("integer", {}, { is_primary_key: true })), null);
assert.equal(fieldKind(f("alias", { interface: "files" })), null);
assert.equal(fieldKind(f("uuid", { interface: "file-image" })), null);
assert.equal(fieldKind(f("string", { options: { choices: [{ text: "Brouillon", value: "draft" }] } })), "select");
assert.equal(fieldKind(f("json", { options: { choices: ["dev", "artist"] } })), "multi");
assert.equal(fieldKind(f("json", { interface: "tags" })), "tags");
assert.equal(fieldKind(f("dateTime")), "datetime");
assert.equal(fieldKind(f("text")), "textarea");

assert.equal(fromForm("datetime", "2026-11-09"), "2026-11-09T12:00:00");
assert.equal(fromForm("date", ""), null);
assert.deepEqual(fromForm("tags", " jeu, ,expo "), ["jeu", "expo"]);
assert.equal(fromForm("multi", []), null);
assert.equal(fromForm("number", "3"), 3);

const ai = 'Voici :\n```json\n{"changes": {"lieu": "La Halle, Lyon", "hack": 1}, "recommendations": ["Ajouter des photos", ""]}\n```';
assert.deepEqual(parseAi(ai, ["lieu"]), { changes: { lieu: "La Halle, Lyon" }, recommendations: ["Ajouter des photos"] });
console.log("cms ok");

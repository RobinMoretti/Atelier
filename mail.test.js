import assert from "node:assert/strict";
import { renderMd, toggleTask, splitTodos } from "./src/mail.js";

const md = "# Urgent\n- **Réunion** <demain>\n\n## Tâches\n- [ ] corriger\n- [x] préparer *cours*\n1. un";
const html = renderMd(md);
assert.match(html, /<h2>Urgent<\/h2><ul><li><strong>Réunion<\/strong> &lt;demain&gt;<\/li><\/ul>/);
assert.match(html, /data-i="0" \/> corriger/);
assert.match(html, /data-i="1" checked \/> préparer <em>cours<\/em>/);
assert.match(html, /<ol><li>un<\/li><\/ol>/);
assert.equal(toggleTask(md, 0), md.replace("- [ ] corriger", "- [x] corriger"));
assert.equal(toggleTask(md, 1), md.replace("- [x] préparer", "- [ ] préparer"));
const plain = "## Urgent\n- appeler\n## Prioritaire\n- [ ] jury\n## À faire\n- corriger\n- [x] rendu\n## Pour info\n- rien";
assert.deepEqual(splitTodos(plain), {
  text: "## Urgent\n- appeler\n## Pour info\n- rien",
  tasks: [{ text: "jury", done: false, prio: true }, { text: "corriger", done: false, prio: false }, { text: "rendu", done: true, prio: false }],
});
assert.deepEqual(splitTodos("## À faire\n- [ ] relire (de Ana, lundi) [fil:18c2f0a9b]").tasks, [{ text: "relire (de Ana, lundi)", done: false, prio: false, thread: "18c2f0a9b" }]);
console.log("mail ok");

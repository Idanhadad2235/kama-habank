// The versions in index.html must match the files. If this fails: python3 tools/stamp.py
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert";

const root = new URL("../", import.meta.url);
const html = readFileSync(new URL("index.html", root), "utf8");
const map = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/s)[1]).imports;
const files = readdirSync(root).filter((f) => f.endsWith(".js"));
for (const f of files) {
  const text = readFileSync(new URL(f, root), "utf8").replace(/\r\n/g, "\n");
  const v = createHash("sha256").update(text).digest("hex").slice(0, 10);
  assert.equal(map[`./${f}`], `./${f}?v=${v}`, `${f} changed: run python3 tools/stamp.py`);
}
assert.ok(html.includes(`<script type="module" src="${map["./app.js"]}">`));
console.log(`${files.length} file versions match`);

// Zero-dependency checker for local markdown links and GitHub-style heading anchors.
// Run with: node tools/check-links.mjs
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const docsDir = path.join(root, "docs");
const files = [
  "README.md",
  "README.en.md",
  ...fs
    .readdirSync(docsDir)
    .filter((f) => f.endsWith(".md"))
    .sort()
    .map((f) => path.join("docs", f)),
];

function slugify(heading) {
  return heading
    .toLowerCase()
    .trim()
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");
}

const anchorsByFile = new Map();
for (const file of files) {
  const fullPath = path.resolve(root, file);
  const text = fs.readFileSync(fullPath, "utf8");
  const anchors = new Set();
  for (const line of text.split(/\r?\n/)) {
    const match = /^#{1,6}\s+(.*)$/.exec(line);
    if (match) anchors.add(slugify(match[1]));
  }
  anchorsByFile.set(fullPath, anchors);
}

let checked = 0;
let broken = 0;
const linkRe = /\[[^\]]+\]\(([^)#]+)?(#[^)]+)?\)/g;

for (const file of files) {
  const text = fs.readFileSync(path.resolve(root, file), "utf8");
  let match;
  while ((match = linkRe.exec(text)) !== null) {
    const target = match[1] || "";
    const hash = match[2] || "";
    if (/^(?:https?:|mailto:)/i.test(target)) continue;
    if (!target && !hash) continue;
    checked++;

    const resolved = target ? path.resolve(root, path.dirname(file), target) : path.resolve(root, file);
    if (!fs.existsSync(resolved)) {
      console.error(`BROKEN FILE: ${file} -> ${target}${hash}`);
      broken++;
      continue;
    }
    if (hash && resolved.endsWith(".md")) {
      const anchor = decodeURIComponent(hash.slice(1)).toLowerCase();
      const anchors = anchorsByFile.get(resolved) || new Set();
      if (!anchors.has(anchor)) {
        console.error(`BROKEN ANCHOR: ${file} -> ${target}${hash} (normalized: ${anchor})`);
        broken++;
      }
    }
  }
}

console.log(`Checked ${checked} local links across ${files.length} markdown files, broken=${broken}`);
if (broken > 0) process.exit(1);

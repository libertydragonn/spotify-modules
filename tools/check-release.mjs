// Zero-dependency verifier ensuring:
//  1. All 15 manifest/BoxJs files pin every internal raw.githubusercontent.com URL to a SINGLE
//     40-character lowercase Commit SHA whose blob matches the working tree byte-for-byte.
//  2. All documentation entry-point raw URLs use the rolling `stable` branch and exist on disk.
//  3. Security docs and READMEs do not falsely claim Git tags are immutable.
// Run with: node tools/check-release.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const EXPECTED_REPO = "libertydragonn/spotify-modules";
const EXPECTED_DOC_REF = "stable";
const SHA_RE = /^[0-9a-f]{40}$/;

const PINNED_MANIFESTS = [
  "full/spotify-vip.module",
  "full/spotify-vip.lpx",
  "lite/spotify.module",
  "lite/spotify.plugin",
  "lite/spotify.conf",
  "lite/spotify.stoverride",
  "lyrics/spotify-lyrics.module",
  "lyrics/spotify-lyrics.lpx",
  "lyrics/spotify-lyrics.conf",
  "lyrics/spotify-lyrics.stoverride",
  "lyrics/spotify-lyrics-lite.module",
  "lyrics/spotify-lyrics-lite.lpx",
  "lyrics/spotify-lyrics-lite.conf",
  "lyrics/spotify-lyrics-lite.stoverride",
  "lyrics/spotify-lyrics.boxjs.json",
];

const DOC_FILES = [
  "lyrics/scripts/spotify-lyrics-qx-ui.js",
  "README.md",
  "README.en.md",
  "docs/modules.md",
  "docs/lyrics-setup.md",
];

const TAG_IMMUTABILITY_CHECK_FILES = ["README.md", "README.en.md", "docs/security.md"];

const RAW_URL_RE = /https:\/\/raw\.githubusercontent\.com\/([^/\s"'`,)>]+)\/([^/\s"'`,)>]+)\/([^/\s"'`,)>]+)\/([^\s"'`,)>]+)/g;
const BAD_TAG_CLAIM_RE = /(?:\bgit\s+tag|\btag\b)[^。\n]*?(?:不可變|immutable)|(?:不可變|immutable)[^。\n]*?(?:\bgit\s+tag|\btag\b)/gi;
const NEGATION_RE = /(?:並非|不是|不應|不可稱為|切勿|無法保證|not\s+immutable|never\s+immutable|can\s+be\s+moved)/i;

// git blobs are LF; a Windows checkout with core.autocrlf=true has CRLF on disk. Treat text files
// as LF-normalized when comparing, while still comparing binary assets byte-for-byte.
function normalizeEol(buf) {
  if (buf.includes(0)) return buf;
  return Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

let checked = 0;
let issues = 0;
const seenShas = new Set();
const pinnedAssets = new Map(); // sha -> Set(assetPath)

for (const relFile of PINNED_MANIFESTS) {
  const fullPath = path.resolve(root, relFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`MISSING MANIFEST FILE: ${relFile}`);
    issues++;
    continue;
  }
  const text = fs.readFileSync(fullPath, "utf8");
  let match;
  RAW_URL_RE.lastIndex = 0;
  while ((match = RAW_URL_RE.exec(text)) !== null) {
    checked++;
    const [fullUrl, owner, repo, ref, assetPath] = match;
    const repoSlug = `${owner}/${repo}`;
    if (repoSlug !== EXPECTED_REPO) {
      console.error(`THIRD-PARTY RAW URL in ${relFile}: ${fullUrl}`);
      issues++;
      continue;
    }
    if (!SHA_RE.test(ref)) {
      console.error(`UNPINNED REF (${ref}) in manifest ${relFile}: ${fullUrl} (expected 40-char commit SHA)`);
      issues++;
      continue;
    }
    seenShas.add(ref);
    const cleanAssetPath = assetPath.split(/[?#]/)[0];
    const resolvedAsset = path.resolve(root, cleanAssetPath);
    if (!fs.existsSync(resolvedAsset)) {
      console.error(`MISSING TARGET ASSET in ${relFile}: ${cleanAssetPath} (${fullUrl})`);
      issues++;
      continue;
    }
    if (!pinnedAssets.has(ref)) pinnedAssets.set(ref, new Set());
    pinnedAssets.get(ref).add(cleanAssetPath);
  }
}

if (seenShas.size > 1) {
  console.error(`MULTIPLE PINNED SHAS ACROSS MANIFESTS: ${[...seenShas].join(", ")}`);
  issues++;
} else if (seenShas.size === 1) {
  const [sha] = [...seenShas];
  let commitExists = false;
  try {
    execFileSync("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: root });
    commitExists = true;
  } catch {
    console.error(`PINNED COMMIT NOT FOUND IN GIT HISTORY: ${sha}`);
    issues++;
  }
  if (commitExists) {
    for (const assetPath of [...pinnedAssets.get(sha)].sort()) {
      const diskBytes = fs.readFileSync(path.resolve(root, assetPath));
      let gitBytes;
      try {
        gitBytes = execFileSync("git", ["show", `${sha}:${assetPath}`], {
          cwd: root,
          maxBuffer: 20 * 1024 * 1024,
        });
      } catch {
        console.error(`PINNED ASSET MISSING IN COMMIT ${sha}: ${assetPath}`);
        issues++;
        continue;
      }
      if (Buffer.compare(normalizeEol(diskBytes), normalizeEol(gitBytes)) !== 0) {
        console.error(`STALE PIN: ${assetPath} differs from pinned commit ${sha} (run npm run pin:release after committing)`);
        issues++;
      }
    }
  }
}

for (const relFile of DOC_FILES) {
  const fullPath = path.resolve(root, relFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`MISSING DOC FILE: ${relFile}`);
    issues++;
    continue;
  }
  const text = fs.readFileSync(fullPath, "utf8");
  let match;
  RAW_URL_RE.lastIndex = 0;
  while ((match = RAW_URL_RE.exec(text)) !== null) {
    checked++;
    const [fullUrl, owner, repo, ref, assetPath] = match;
    const repoSlug = `${owner}/${repo}`;
    if (repoSlug !== EXPECTED_REPO) {
      console.error(`THIRD-PARTY RAW URL in ${relFile}: ${fullUrl}`);
      issues++;
      continue;
    }
    if (ref !== EXPECTED_DOC_REF) {
      console.error(`NON-STABLE DOC REF (${ref}) in ${relFile}: ${fullUrl}`);
      issues++;
      continue;
    }
    const cleanAssetPath = assetPath.split(/[?#]/)[0];
    if (!fs.existsSync(path.resolve(root, cleanAssetPath))) {
      console.error(`MISSING DOC TARGET ASSET in ${relFile}: ${cleanAssetPath} (${fullUrl})`);
      issues++;
    }
  }
}

for (const relFile of TAG_IMMUTABILITY_CHECK_FILES) {
  const fullPath = path.resolve(root, relFile);
  if (!fs.existsSync(fullPath)) continue;
  const lines = fs.readFileSync(fullPath, "utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    BAD_TAG_CLAIM_RE.lastIndex = 0;
    const m = BAD_TAG_CLAIM_RE.exec(line);
    if (m && !NEGATION_RE.test(line)) {
      console.error(`MISLEADING TAG IMMUTABILITY CLAIM in ${relFile}:${i + 1}: ${line.trim()}`);
      issues++;
    }
  }
}

const totalFiles = PINNED_MANIFESTS.length + DOC_FILES.length;
const pinSummary = seenShas.size === 1 ? [...seenShas][0].slice(0, 12) : `${seenShas.size} sha(s)`;
console.log(`Checked ${checked} raw URLs across ${totalFiles} files (manifest pin=${pinSummary}), issues=${issues}`);
if (issues > 0) process.exit(1);

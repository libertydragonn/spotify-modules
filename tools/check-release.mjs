// Zero-dependency verifier ensuring all manifests and subscription docs use the stable release channel
// and contain no third-party raw.githubusercontent.com URLs or missing repo paths.
// Run with: node tools/check-release.mjs
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const EXPECTED_REPO = "libertydragonn/spotify-modules";
const EXPECTED_REF = "stable";

const TARGET_FILES = [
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
  "lyrics/scripts/spotify-lyrics-qx-ui.js",
  "README.md",
  "README.en.md",
  "docs/modules.md",
  "docs/lyrics-setup.md",
];

const RAW_URL_RE = /https:\/\/raw\.githubusercontent\.com\/([^/\s"'`,)>]+)\/([^/\s"'`,)>]+)\/([^/\s"'`,)>]+)\/([^\s"'`,)>]+)/g;

let checked = 0;
let issues = 0;

for (const relFile of TARGET_FILES) {
  const fullPath = path.resolve(root, relFile);
  if (!fs.existsSync(fullPath)) {
    console.error(`MISSING FILE: ${relFile}`);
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
    if (ref !== EXPECTED_REF) {
      console.error(`NON-STABLE REF (${ref}) in ${relFile}: ${fullUrl}`);
      issues++;
      continue;
    }
    const cleanAssetPath = assetPath.split(/[?#]/)[0];
    const resolvedAsset = path.resolve(root, cleanAssetPath);
    if (!fs.existsSync(resolvedAsset)) {
      console.error(`MISSING TARGET ASSET in ${relFile}: ${cleanAssetPath} (${fullUrl})`);
      issues++;
    }
  }
}

console.log(`Checked ${checked} raw URLs across ${TARGET_FILES.length} files, issues=${issues}`);
if (issues > 0) process.exit(1);

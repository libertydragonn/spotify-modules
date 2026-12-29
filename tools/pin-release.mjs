// Pins every raw.githubusercontent.com URL inside the 15 manifest/BoxJs files to a single
// 40-character Commit SHA after verifying that every referenced asset matches that commit
// (text assets compared LF-normalized so Windows core.autocrlf=true does not cause false stale warnings).
// Run with: node tools/pin-release.mjs [40-char-sha]   (defaults to HEAD)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const EXPECTED_REPO = "libertydragonn/spotify-modules";
const SHA_RE = /^[0-9a-f]{40}$/;
const RAW_URL_RE = /https:\/\/raw\.githubusercontent\.com\/([^/\s"'`,)>]+)\/([^/\s"'`,)>]+)\/([^/\s"'`,)>]+)\/([^\s"'`,)>]+)/g;

function normalizeEol(buf) {
  if (buf.includes(0)) return buf;
  return Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

export const PINNED_MANIFESTS = [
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

function git(args, options = {}) {
  return execFileSync("git", args, { cwd: root, ...options });
}

function main() {
  const targetSha = (process.argv[2] || git(["rev-parse", "HEAD"], { encoding: "utf8" }).trim()).toLowerCase();
  if (!SHA_RE.test(targetSha)) {
    console.error(`Invalid 40-char commit SHA: ${targetSha}`);
    process.exit(1);
  }
  try {
    git(["cat-file", "-e", `${targetSha}^{commit}`]);
  } catch {
    console.error(`Commit not found in local git history: ${targetSha}`);
    process.exit(1);
  }

  const assets = new Set();
  const fileContents = new Map();
  for (const relFile of PINNED_MANIFESTS) {
    const fullPath = path.resolve(root, relFile);
    if (!fs.existsSync(fullPath)) {
      console.error(`MISSING MANIFEST: ${relFile}`);
      process.exit(1);
    }
    const text = fs.readFileSync(fullPath, "utf8");
    fileContents.set(relFile, text);
    RAW_URL_RE.lastIndex = 0;
    let match;
    while ((match = RAW_URL_RE.exec(text)) !== null) {
      const [fullUrl, owner, repo, , assetPath] = match;
      const slug = `${owner}/${repo}`;
      if (slug !== EXPECTED_REPO) {
        console.error(`THIRD-PARTY RAW URL in ${relFile}: ${fullUrl}`);
        process.exit(1);
      }
      assets.add(assetPath.split(/[?#]/)[0]);
    }
  }

  if (assets.size === 0) {
    console.error("No raw asset URLs found to pin.");
    process.exit(1);
  }

  for (const assetPath of [...assets].sort()) {
    const resolved = path.resolve(root, assetPath);
    if (!fs.existsSync(resolved)) {
      console.error(`MISSING ASSET ON DISK: ${assetPath}`);
      process.exit(1);
    }
    const diskBytes = fs.readFileSync(resolved);
    let gitBytes;
    try {
      gitBytes = git(["show", `${targetSha}:${assetPath}`], { maxBuffer: 20 * 1024 * 1024 });
    } catch {
      console.error(`ASSET NOT IN COMMIT ${targetSha}: ${assetPath}`);
      console.error("Commit all script/icon changes first before running pin:release.");
      process.exit(1);
    }
    if (Buffer.compare(normalizeEol(diskBytes), normalizeEol(gitBytes)) !== 0) {
      console.error(`STALE PIN TARGET: ${assetPath} differs from commit ${targetSha}`);
      console.error("Commit all script/icon changes first before running pin:release.");
      process.exit(1);
    }
  }

  let updatedFiles = 0;
  let updatedUrls = 0;
  for (const relFile of PINNED_MANIFESTS) {
    const orig = fileContents.get(relFile);
    const next = orig.replace(RAW_URL_RE, (fullUrl, owner, repo, ref, assetPath) => {
      if (`${owner}/${repo}` !== EXPECTED_REPO) return fullUrl;
      if (ref !== targetSha) updatedUrls++;
      return `https://raw.githubusercontent.com/${owner}/${repo}/${targetSha}/${assetPath}`;
    });
    if (next !== orig) {
      fs.writeFileSync(path.resolve(root, relFile), next);
      updatedFiles++;
    }
  }

  console.log(
    `Pinned ${assets.size} verified asset(s) across ${PINNED_MANIFESTS.length} manifests to ${targetSha} ` +
      `(updated ${updatedUrls} URL(s) in ${updatedFiles} file(s))`,
  );
}

main();

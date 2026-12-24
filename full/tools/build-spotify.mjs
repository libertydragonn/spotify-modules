// Builds full/scripts/spot-proto-ev3.js from full/src/proto.js by inlining the configuration
// snapshots of full/src/config without minification so the generated script remains auditable.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const fullRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcPath = resolve(fullRoot, "src/proto.js");
const outPath = resolve(fullRoot, "scripts/spot-proto-ev3.js");
const snapshots = {
  SNAPSHOT_LEGACY: "src/config/resolveconfiguration.json",
  SNAPSHOT_9_1_76: "src/config/resolveconfiguration_9_1_76.json",
};

let source = await readFile(srcPath, "utf8");
const sha = createHash("sha256").update(source).digest("hex");
for (const [name, file] of Object.entries(snapshots)) {
  const json = JSON.parse(await readFile(resolve(fullRoot, file), "utf8"));
  const marker = `/*@${name}@*/ null`;
  if (!source.includes(marker)) throw new Error(`marker ${marker} not found in ${srcPath}`);
  source = source.replace(marker, JSON.stringify(json));
  console.log(`${name}: ${json.assignedValues.length} values from ${file}`);
}

const preamble = `/**\n * Author: devchristian1337\n * Purpose: auto-generated Spotify bootstrap/customize patch; original sources are kept in full/src/proto.js\n * and the configuration snapshots in full/src/config. Build: node full/tools/build-spotify.mjs (unminified JS for auditability). Source SHA-256: ${sha}\n */\n`;
const output = preamble + source;
await writeFile(outPath, output);
console.log(`spot-proto-ev3.js: ${output.length} bytes (unminified)`);

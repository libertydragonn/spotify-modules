// Builds full/scripts/spot-proto-ev3.js from full/src/proto.js by packing the configuration
// snapshots of full/src/config into a lossless, unminified shared-table + version-diff bundle
// (SNAPSHOT_BUNDLE) with build-time round-trip verification so the generated script stays auditable.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const fullRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcPath = resolve(fullRoot, "src/proto.js");
const outPath = resolve(fullRoot, "scripts/spot-proto-ev3.js");
const ALLOWED_META_KEYS = new Set(["policyId", "externalRealm", "externalRealmId"]);

function validateSnapshot(name, json) {
  if (!json || !Array.isArray(json.assignedValues)) {
    throw new Error(`${name}: missing assignedValues array`);
  }
  const seen = new Set();
  for (let i = 0; i < json.assignedValues.length; i++) {
    const v = json.assignedValues[i];
    if (!v || typeof v.scope !== "string" || typeof v.name !== "string") {
      throw new Error(`${name}[${i}]: invalid scope/name`);
    }
    const key = `${v.scope}\0${v.name}`;
    if (seen.has(key)) throw new Error(`${name}: duplicate key ${v.scope}.${v.name}`);
    seen.add(key);

    const kinds = [
      typeof v.boolValue === "boolean",
      typeof v.intValue === "number" && Number.isSafeInteger(v.intValue),
      typeof v.enumValue === "string",
    ].filter(Boolean).length;
    if (kinds !== 1) throw new Error(`${name}: invalid value kind for ${v.scope}.${v.name}`);

    if (v.metadata !== undefined && v.metadata !== null) {
      if (typeof v.metadata !== "object") throw new Error(`${name}: invalid metadata for ${v.scope}.${v.name}`);
      for (const mk of Object.keys(v.metadata)) {
        if (!ALLOWED_META_KEYS.has(mk)) {
          throw new Error(`${name}: unexpected metadata key "${mk}" on ${v.scope}.${v.name}`);
        }
      }
      const pid = Number(v.metadata.policyId || 0);
      const rid = Number(v.metadata.externalRealmId || 0);
      if (!Number.isSafeInteger(pid) || !Number.isSafeInteger(rid)) {
        throw new Error(`${name}: unsafe metadata integer on ${v.scope}.${v.name}`);
      }
    }
  }
}

function buildBundle(legacy, v9176) {
  validateSnapshot("legacy", legacy);
  validateSnapshot("9.1.76", v9176);

  const scopes = [];
  const scopeIndex = new Map();
  const realms = [];
  const realmIndex = new Map();

  const intern = (arr, map, value) => {
    if (!map.has(value)) {
      map.set(value, arr.length);
      arr.push(value);
    }
    return map.get(value);
  };

  const encodeRow = (v) => {
    const val =
      typeof v.boolValue === "boolean"
        ? v.boolValue
        : typeof v.intValue === "number"
          ? v.intValue
          : v.enumValue;
    const row = [intern(scopes, scopeIndex, v.scope), v.name, val];
    if (v.metadata) {
      const m = v.metadata;
      const pid = Number(m.policyId || 0);
      const rIdx = m.externalRealm ? intern(realms, realmIndex, m.externalRealm) : -1;
      const rid = Number(m.externalRealmId || 0);
      row.push(pid, rIdx, rid);
    }
    return row;
  };

  const legacyRows = new Map();
  const v9176Rows = new Map();
  for (const v of legacy.assignedValues) legacyRows.set(`${v.scope}\0${v.name}`, encodeRow(v));
  for (const v of v9176.assignedValues) v9176Rows.set(`${v.scope}\0${v.name}`, encodeRow(v));

  const shared = [];
  const legacyOnly = [];
  const v9176Only = [];
  for (const [key, rowNew] of v9176Rows) {
    const rowOld = legacyRows.get(key);
    if (rowOld && JSON.stringify(rowOld) === JSON.stringify(rowNew)) {
      shared.push(rowNew);
    } else {
      v9176Only.push(rowNew);
    }
  }
  for (const [key, rowOld] of legacyRows) {
    const rowNew = v9176Rows.get(key);
    if (!(rowNew && JSON.stringify(rowOld) === JSON.stringify(rowNew))) {
      legacyOnly.push(rowOld);
    }
  }

  return {
    scopes,
    realms,
    shared,
    legacy: {
      configurationAssignmentId: legacy.configurationAssignmentId,
      fetchTimeMillis: legacy.fetchTimeMillis,
      policySnapshotId: legacy.policySnapshotId,
      values: legacyOnly,
    },
    v9_1_76: {
      configurationAssignmentId: v9176.configurationAssignmentId,
      fetchTimeMillis: v9176.fetchTimeMillis,
      policySnapshotId: v9176.policySnapshotId,
      values: v9176Only,
    },
  };
}

function normalizeOriginal(v) {
  const out = {
    scope: v.scope,
    name: v.name,
    kind: typeof v.boolValue === "boolean" ? "bool" : typeof v.intValue === "number" ? "int" : "enum",
    value: typeof v.boolValue === "boolean" ? v.boolValue : typeof v.intValue === "number" ? v.intValue : v.enumValue,
    metadata: null,
  };
  if (v.metadata) {
    out.metadata = {
      policyId: Number(v.metadata.policyId || 0),
      externalRealm: v.metadata.externalRealm || "",
      externalRealmId: Number(v.metadata.externalRealmId || 0),
    };
  }
  return out;
}

function verifyRoundTrip(name, original, bundle, packed) {
  const origMap = new Map(original.assignedValues.map((v) => [`${v.scope}\0${v.name}`, normalizeOriginal(v)]));
  const unpackedMap = new Map();
  for (const rows of [bundle.shared, packed.values]) {
    for (const row of rows) {
      const scope = bundle.scopes[row[0]];
      const itemName = row[1];
      const val = row[2];
      const key = `${scope}\0${itemName}`;
      assert.ok(!unpackedMap.has(key), `${name}: duplicate unpacked key ${scope}.${itemName}`);
      unpackedMap.set(key, {
        scope,
        name: itemName,
        kind: typeof val === "boolean" ? "bool" : typeof val === "number" ? "int" : "enum",
        value: val,
        metadata:
          row.length > 3
            ? {
                policyId: row[3],
                externalRealm: row[4] >= 0 ? bundle.realms[row[4]] : "",
                externalRealmId: row[5],
              }
            : null,
      });
    }
  }
  assert.strictEqual(unpackedMap.size, origMap.size, `${name}: unpacked count mismatch`);
  for (const [key, expected] of origMap) {
    assert.deepStrictEqual(unpackedMap.get(key), expected, `${name}: round-trip mismatch for ${key}`);
  }
  assert.strictEqual(packed.configurationAssignmentId, original.configurationAssignmentId);
  assert.strictEqual(packed.fetchTimeMillis, original.fetchTimeMillis);
  assert.strictEqual(packed.policySnapshotId, original.policySnapshotId);
}

function toSingleQuotedJsString(str) {
  return (
    "'" +
    str
      .replace(/\\/g, "\\\\")
      .replace(/'/g, "\\'")
      .replace(/\r/g, "\\r")
      .replace(/\n/g, "\\n")
      .replace(/\u2028/g, "\\u2028")
      .replace(/\u2029/g, "\\u2029") +
    "'"
  );
}

const legacy = JSON.parse(await readFile(resolve(fullRoot, "src/config/resolveconfiguration.json"), "utf8"));
const v9176 = JSON.parse(await readFile(resolve(fullRoot, "src/config/resolveconfiguration_9_1_76.json"), "utf8"));
const bundle = buildBundle(legacy, v9176);

const commonJson = JSON.stringify({ scopes: bundle.scopes, realms: bundle.realms, shared: bundle.shared });
const legacyJson = JSON.stringify(bundle.legacy);
const v9176Json = JSON.stringify(bundle.v9_1_76);

const commonLit = toSingleQuotedJsString(commonJson);
const legacyLit = toSingleQuotedJsString(legacyJson);
const v9176Lit = toSingleQuotedJsString(v9176Json);

const evalCommonJson = vm.runInNewContext(commonLit);
const evalLegacyJson = vm.runInNewContext(legacyLit);
const evalV9176Json = vm.runInNewContext(v9176Lit);
assert.strictEqual(evalCommonJson, commonJson, "common JS string literal round-trip mismatch");
assert.strictEqual(evalLegacyJson, legacyJson, "legacy JS string literal round-trip mismatch");
assert.strictEqual(evalV9176Json, v9176Json, "9.1.76 JS string literal round-trip mismatch");

const parsedCommon = JSON.parse(evalCommonJson);
const reconstructedBundle = {
  scopes: parsedCommon.scopes,
  realms: parsedCommon.realms,
  shared: parsedCommon.shared,
  legacy: JSON.parse(evalLegacyJson),
  v9_1_76: JSON.parse(evalV9176Json),
};
verifyRoundTrip("legacy", legacy, reconstructedBundle, reconstructedBundle.legacy);
verifyRoundTrip("9.1.76", v9176, reconstructedBundle, reconstructedBundle.v9_1_76);

// Normalize CRLF so Source SHA-256 and generated output are identical across Windows/Linux/macOS.
let source = (await readFile(srcPath, "utf8")).replace(/\r\n/g, "\n");
const sha = createHash("sha256").update(source).digest("hex");
const markers = [
  ["/*@SNAPSHOT_COMMON_JSON@*/ \"\"", commonLit],
  ["/*@SNAPSHOT_LEGACY_JSON@*/ \"\"", legacyLit],
  ["/*@SNAPSHOT_V9176_JSON@*/ \"\"", v9176Lit],
];
for (const [marker, replacement] of markers) {
  if (!source.includes(marker)) throw new Error(`marker ${marker} not found in ${srcPath}`);
  source = source.replace(marker, () => replacement);
}

console.log(
  `SNAPSHOT_JSON: shared=${bundle.shared.length}, legacy-only=${bundle.legacy.values.length}, ` +
    `9.1.76-only=${bundle.v9_1_76.values.length}, scopes=${bundle.scopes.length}, realms=${bundle.realms.length} ` +
    `(common=${commonLit.length}B, legacy=${legacyLit.length}B, v9_1_76=${v9176Lit.length}B)`,
);

const preamble = `/**\n * Author: devchristian1337\n * Purpose: auto-generated Spotify bootstrap/customize patch; original sources are kept in full/src/proto.js\n * and the configuration snapshots in full/src/config (packed losslessly into lazy-parsed SNAPSHOT_*_JSON strings).\n * Build: node full/tools/build-spotify.mjs (unminified JS for auditability). Source SHA-256: ${sha}\n */\n`;
const output = preamble + source;
await writeFile(outPath, output);
console.log(`spot-proto-ev3.js: ${output.length} bytes (unminified)`);

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import ts from "typescript";

const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync("src/lib/tambon.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, require: createRequire(import.meta.url), process });
const { findTambon } = exports;
const collection = JSON.parse(readFileSync("public/gis/subdistricts.geojson", "utf8"));
const known = collection.features[0];
const ring = known.geometry.coordinates[0];
const longitudes = ring.map(([lng]) => lng), latitudes = ring.map(([, lat]) => lat);
let inside = null;
for (let lat = Math.min(...latitudes); lat <= Math.max(...latitudes) && !inside; lat += 0.002) {
  for (let lng = Math.min(...longitudes); lng <= Math.max(...longitudes); lng += 0.002) {
    const result = findTambon(lat, lng);
    if (result?.tambon === known.properties.TAMBON_T) { inside = result; break; }
  }
}
assert.ok(inside, "A point inside a known feature resolves its tambon");
assert.equal(inside.tambon, known.properties.TAMBON_T);
assert.equal(inside.district, known.properties.District_T);
assert.equal(findTambon(5, 99), null, "A point in the sea resolves to null");
assert.equal(findTambon(null, null), null, "Missing coordinates resolve to null");
console.log(`PASS: ${inside.tambon} (${inside.district}), sea point, and missing coordinates`);

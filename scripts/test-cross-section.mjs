import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const lib = {};
vm.runInNewContext(ts.transpileModule(fs.readFileSync("src/lib/cross-section.ts", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: lib });
const { alertStatus, canalSpan, waterSection, sensorLevel, freeboard, parsePastedPoints, validateCrossSection } = lib;
const plain = value => JSON.parse(JSON.stringify(value));
const p = (...rows) => rows.map(([distance, elevation]) => ({ distance, elevation }));
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

// Trapezoid: bed 4 m wide at 0, banks at 4 m elevation, 45 degree sides.
const canal = p([0, 4], [4, 0], [8, 0], [12, 4]);
let water = waterSection(canal, 2);
close(water.width, 8); close(water.depth, 2); close(water.area, 12);
assert.equal(water.beyondSurvey, false);
assert.equal(waterSection(canal, 0), null);
assert.equal(waterSection(canal, -1), null);
// Above both ends the survey cannot show the full width.
water = waterSection(canal, 5);
assert.equal(water.beyondSurvey, true); close(water.width, 12);
// Vertical walls keep the full width.
water = waterSection(p([0, 3], [0, 0], [5, 0], [5, 3]), 2);
close(water.width, 5); close(water.area, 10);
// A dip behind the bank stays dry until the canal overtops the bank.
const withDitch = p([0, 5], [2, 0], [4, 5], [5, 1], [6, 5]);
assert.ok(waterSection(withDitch, 3).polygon.every(point => point.distance <= 4));

// Flat ground beyond the banks is not part of the canal.
{
  const [left, right] = canalSpan(p([-30, 5], [0, 5], [0, 2], [5, 0], [10, 2], [10, 4], [40, 4]));
  close(left, 0); close(right, 10);
}
assert.equal(canalSpan(p([0, 1], [5, 1])), null);

// Distance sensors: larger reading means lower water; zero means no echo.
const reading = water_level => ({ recorded_at: "2026-12-24T05:00:00Z", water_level });
const section = { points: canal, sensor_mode: "distance", sensor_reference_msl: 6 };
close(sensorLevel(section, { latest: reading(0), latest_positive: reading(4) }).level, 2);
assert.equal(sensorLevel(section, { latest: reading(0), latest_positive: null }).status, "no-reading");
assert.equal(sensorLevel(section, { latest: reading(7), latest_positive: reading(7) }).status, "below-bed");
assert.equal(sensorLevel({ ...section, sensor_reference_msl: null }, { latest: reading(4), latest_positive: reading(4) }).status, "uncalibrated");
close(sensorLevel({ ...section, sensor_mode: "height", sensor_reference_msl: 1 }, { latest: reading(0), latest_positive: reading(4) }).level, 1);
close(freeboard({ left_bank_msl: 4, right_bank_msl: 3.5 }, 4), -.5);
assert.equal(freeboard({ left_bank_msl: null, right_bank_msl: null }, 4), null);

// Limits: reaching a limit counts, and nothing is claimed without one.
const limits = { warning_msl: 2, critical_msl: 3 };
assert.deepEqual([1.99, 2, 2.99, 3, 9].map(level => alertStatus(limits, level)), ["normal", "warning", "warning", "critical", "critical"]);
assert.equal(alertStatus(limits, null), null);
assert.equal(alertStatus({ warning_msl: null, critical_msl: null }, 9), null);
assert.equal(alertStatus({ warning_msl: null, critical_msl: 3 }, 2), "normal");
assert.equal(alertStatus({ warning_msl: 2, critical_msl: null }, 9), "warning");

// Excel clipboard: header, vertical walls, reversed order, two rows, bad rows.
assert.deepEqual(plain(parsePastedPoints("ระยะ\tระดับ\n0\t21.4\n0\t18.9\n2\t18.7\n").points), p([0, 21.4], [0, 18.9], [2, 18.7]));
assert.deepEqual(plain(parsePastedPoints("2\t1\n0\t2\n0\t3").points), p([0, 3], [0, 2], [2, 1]));
assert.deepEqual(plain(parsePastedPoints("ระยะ\t-5\t0\t5\nระดับ\t3\t1\t3").points), p([-5, 3], [0, 1], [5, 3]));
assert.match(parsePastedPoints("0\t1\n2\tx\n3\t1").error, /แถวที่ 2/);
assert.match(parsePastedPoints("0 1 2\n1 2").error, /ไม่เท่ากัน/);
assert.ok(parsePastedPoints("ไม่มีตัวเลข").error);

const body = { id: null, device_id: "WS004", survey_year: 2569, title: "", surveyed_on: "", points: canal, sensor_mode: "distance", sensor_reference_msl: 6 };
assert.equal(validateCrossSection(body).value.title, null);
for (const bad of [{ device_id: "x y" }, { survey_year: 1 }, { survey_year: "2569" }, { surveyed_on: "2026-02-31" }, { points: canal.slice(0, 1) }, { points: [canal[1], canal[0]] }, { points: [null, null] }, { points: p([0, 1], [0, 2]) }, { left_bank_msl: "3" }, { sensor_mode: "guess" }, { warning_msl: 3, critical_msl: 3 }, { warning_msl: 3, critical_msl: 2 }, { warning_msl: 0 }, { critical_msl: "3" }, { id: "1; drop" }])
  assert.ok(validateCrossSection({ ...body, ...bad }).error, JSON.stringify(bad));
assert.equal(validateCrossSection(body).value.warning_msl, null);
assert.equal(validateCrossSection({ ...body, ...limits }).value.critical_msl, 3);
console.log("cross-section tests passed");

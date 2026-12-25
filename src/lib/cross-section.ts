export type CrossPoint = { distance: number; elevation: number };
export type SensorMode = "distance" | "height";
export type CrossSection = {
  id: string;
  device_id: string;
  survey_year: number;
  title: string | null;
  surveyed_on: string | null;
  points: CrossPoint[];
  left_bank_msl: number | null;
  right_bank_msl: number | null;
  survey_water_msl: number | null;
  sensor_mode: SensorMode | null;
  sensor_reference_msl: number | null;
  sensor_distance: number | null;
  warning_msl: number | null;
  critical_msl: number | null;
  updated_at: string;
};
export type CrossSectionInput = Omit<CrossSection, "id" | "updated_at"> & { id: string | null };
export type LevelReading = { recorded_at: string; water_level: number };
/** `latest` may be 0 when the sensor got no echo; `latest_positive` skips those. */
export type LevelReadings = { latest: LevelReading | null; latest_positive: LevelReading | null };

export const MAX_POINTS = 200;

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function bedPoint(points: CrossPoint[]): CrossPoint | null {
  return points.reduce<CrossPoint | null>((low, point) => !low || point.elevation < low.elevation ? point : low, null);
}

/**
 * The body of water at `level` that is connected to the lowest point of the canal.
 * Separate dips outside the banks are not filled: the canal has not reached them.
 */
export function waterSection(points: CrossPoint[], level: number) {
  const bed = bedPoint(points);
  if (!bed || points.length < 2 || !Number.isFinite(level) || level <= bed.elevation) return null;
  const bedIndex = points.indexOf(bed);
  let first = bedIndex, last = bedIndex;
  while (first > 0 && points[first - 1].elevation < level) first--;
  while (last < points.length - 1 && points[last + 1].elevation < level) last++;
  const crossing = (inside: CrossPoint, outside: CrossPoint | undefined): CrossPoint => {
    if (!outside) return { distance: inside.distance, elevation: level };
    const ratio = (level - inside.elevation) / (outside.elevation - inside.elevation);
    return { distance: inside.distance + (outside.distance - inside.distance) * ratio, elevation: level };
  };
  const polygon = [crossing(points[first], points[first - 1]), ...points.slice(first, last + 1), crossing(points[last], points[last + 1])];
  const area = polygon.slice(1).reduce((sum, point, index) => {
    const previous = polygon[index];
    return sum + (point.distance - previous.distance) * (2 * level - point.elevation - previous.elevation) / 2;
  }, 0);
  return {
    polygon, area,
    width: polygon[polygon.length - 1].distance - polygon[0].distance,
    depth: level - bed.elevation,
    // Water reaches the end of the surveyed line, so width and area are minimums.
    beyondSurvey: first === 0 || last === points.length - 1,
  };
}

/** Left and right edges of the canal itself, without the flat ground beyond the banks. */
export function canalSpan(points: CrossPoint[]): [number, number] | null {
  const bed = bedPoint(points);
  if (!bed) return null;
  const index = points.indexOf(bed), top = (side: CrossPoint[]) => Math.max(...side.map(point => point.elevation));
  const brim = Math.min(top(points.slice(0, index + 1)), top(points.slice(index)));
  const full = waterSection(points, brim - (brim - bed.elevation) * .02);
  return full ? [full.polygon[0].distance, full.polygon[full.polygon.length - 1].distance] : null;
}

export type SensorLevel =
  | { status: "uncalibrated" | "no-reading" }
  | { status: "ok" | "below-bed"; level: number; reading: LevelReading };

/** Converts the raw sensor value to an elevation. Never guesses a missing reference level. */
export function sensorLevel(section: Pick<CrossSection, "points" | "sensor_mode" | "sensor_reference_msl">, readings: LevelReadings | null): SensorLevel {
  if (!section.sensor_mode || !isNumber(section.sensor_reference_msl)) return { status: "uncalibrated" };
  // A distance of zero would put the water at the sensor face: it means no echo.
  const reading = section.sensor_mode === "distance" ? readings?.latest_positive : readings?.latest;
  if (!reading || !isNumber(reading.water_level)) return { status: "no-reading" };
  const level = section.sensor_mode === "distance"
    ? section.sensor_reference_msl - reading.water_level
    : section.sensor_reference_msl + reading.water_level;
  const bed = bedPoint(section.points);
  return { status: bed && level < bed.elevation ? "below-bed" : "ok", level, reading };
}

/** Distance from the water up to the lower bank; negative once the water is over it. */
export function freeboard(section: Pick<CrossSection, "left_bank_msl" | "right_bank_msl">, level: number) {
  const banks = [section.left_bank_msl, section.right_bank_msl].filter(isNumber);
  return banks.length ? Math.min(...banks) - level : null;
}

export type AlertLevels = Pick<CrossSection, "warning_msl" | "critical_msl">;
export type AlertStatus = "normal" | "warning" | "critical";
export const alertLabels: Record<AlertStatus, string> = { normal: "ปกติ", warning: "เฝ้าระวัง", critical: "วิกฤต" };

/** Water exactly at a limit counts as having reached it. Returns null when the limits cannot answer the question. */
export function alertStatus(levels: AlertLevels, level: number | null): AlertStatus | null {
  if (!isNumber(level)) return null;
  if (isNumber(levels.critical_msl) && level >= levels.critical_msl) return "critical";
  if (isNumber(levels.warning_msl)) return level >= levels.warning_msl ? "warning" : "normal";
  return isNumber(levels.critical_msl) ? "normal" : null;
}

export function alertLevelsError(points: CrossPoint[], { warning_msl, critical_msl }: AlertLevels): string | null {
  const bed = bedPoint(points);
  if (bed && [warning_msl, critical_msl].some(value => value !== null && value <= bed.elevation)) return "ระดับเฝ้าระวังและระดับวิกฤตต้องสูงกว่าท้องคลอง";
  if (warning_msl !== null && critical_msl !== null && warning_msl >= critical_msl) return "ระดับเฝ้าระวังต้องต่ำกว่าระดับวิกฤต";
  return null;
}

/** Keeps the order of points that share a distance, so vertical walls survive. */
export function orderPoints<T extends CrossPoint>(points: T[]): T[] {
  const descending = points.length > 1 && points[0].distance > points[points.length - 1].distance
    && points.every((point, index) => !index || point.distance <= points[index - 1].distance);
  return (descending ? [...points].reverse() : [...points]).sort((a, b) => a.distance - b.distance);
}

/** Reads "distance, elevation" cells copied from a spreadsheet, as two columns or two rows. */
export function parsePastedPoints(text: string): { points: CrossPoint[]; error?: string } {
  const rows = text.replace(/[−–]/g, "-").split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .map(line => line.split(/[\t;,\s]+/).filter(Boolean));
  const numeric = rows.map(row => row.map(Number).filter(Number.isFinite));
  let pairs: number[][];
  if (rows.length === 2 && numeric[0].length > 2) {
    if (numeric[0].length !== numeric[1].length) return { points: [], error: "จำนวนระยะกับจำนวนระดับไม่เท่ากัน" };
    pairs = numeric[0].map((distance, index) => [distance, numeric[1][index]]);
  } else {
    // Header rows are allowed above the numbers, not between them.
    const start = numeric.findIndex((row, index) => row.length === 2 && rows[index].length === 2);
    if (start < 0) return { points: [], error: "ไม่พบตัวเลขสองคอลัมน์ (ระยะ และ ระดับ)" };
    const bad = rows.findIndex((row, index) => index >= start && (row.length !== 2 || numeric[index].length !== 2));
    if (bad >= 0) return { points: [], error: `แถวที่ ${bad + 1} ต้องมีตัวเลขสองช่อง (ระยะ และ ระดับ)` };
    pairs = numeric.slice(start);
  }
  const points = orderPoints(pairs.map(([distance, elevation]) => ({ distance, elevation })));
  const error = pointsError(points);
  return error ? { points: [], error } : { points };
}

export function pointsError(points: CrossPoint[]): string | null {
  if (points.length < 2) return "ต้องมีอย่างน้อย 2 จุด";
  if (points.length > MAX_POINTS) return `ใส่ได้ไม่เกิน ${MAX_POINTS} จุด`;
  if (points.some(point => !isNumber(point.distance) || Math.abs(point.distance) > 5000)) return "ระยะต้องเป็นตัวเลขระหว่าง -5,000 ถึง 5,000 ม.";
  if (points.some(point => !isNumber(point.elevation) || point.elevation < -100 || point.elevation > 3000)) return "ระดับต้องเป็นตัวเลขระหว่าง -100 ถึง 3,000 ม.รทก.";
  if (points.some((point, index) => index > 0 && point.distance < points[index - 1].distance)) return "ระยะต้องเรียงจากฝั่งซ้ายไปฝั่งขวา";
  if (points[0].distance === points[points.length - 1].distance) return "จุดแรกและจุดสุดท้ายต้องอยู่คนละระยะ";
  return null;
}

export function validateCrossSection(body: unknown): { value: CrossSectionInput } | { error: string } {
  if (!body || typeof body !== "object") return { error: "ข้อมูลไม่ถูกต้อง" };
  const input = body as Record<string, unknown>;
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  const device_id = text(input.device_id);
  if (!/^[A-Za-z0-9_-]{2,64}$/.test(device_id)) return { error: "รหัสสถานีไม่ถูกต้อง" };
  const id = text(input.id) || null;
  if (id && !/^\d{1,18}$/.test(id)) return { error: "รหัสรูปตัดขวางไม่ถูกต้อง" };
  const survey_year = input.survey_year;
  if (!isNumber(survey_year) || !Number.isInteger(survey_year) || survey_year < 2400 || survey_year > 2700) return { error: "ปีสำรวจต้องเป็น พ.ศ. เช่น 2569" };
  const title = text(input.title);
  if (title.length > 200) return { error: "ชื่อรูปตัดขวางยาวได้ไม่เกิน 200 ตัวอักษร" };
  const surveyed_on = text(input.surveyed_on) || null;
  if (surveyed_on && (!/^\d{4}-\d{2}-\d{2}$/.test(surveyed_on) || Number.isNaN(Date.parse(surveyed_on)) || new Date(surveyed_on).toISOString().slice(0, 10) !== surveyed_on)) return { error: "วันที่สำรวจไม่ถูกต้อง" };
  if (!Array.isArray(input.points)) return { error: "ต้องมีจุดสำรวจ" };
  const points: CrossPoint[] = input.points.map(point => ({ distance: point?.distance, elevation: point?.elevation }));
  const problem = pointsError(points);
  if (problem) return { error: problem };

  const optional: Record<string, number | null> = {};
  for (const [key, label] of [["left_bank_msl", "ระดับตลิ่งซ้าย"], ["right_bank_msl", "ระดับตลิ่งขวา"], ["survey_water_msl", "ระดับน้ำขณะสำรวจ"], ["sensor_reference_msl", "ระดับอ้างอิงเซ็นเซอร์"], ["sensor_distance", "ตำแหน่งเซ็นเซอร์"], ["warning_msl", "ระดับเฝ้าระวัง"], ["critical_msl", "ระดับวิกฤต"]]) {
    const value = input[key] ?? null;
    if (value !== null && (!isNumber(value) || Math.abs(value) > 5000)) return { error: `${label}ต้องเป็นตัวเลข` };
    optional[key] = value;
  }
  const alerts = { warning_msl: optional.warning_msl, critical_msl: optional.critical_msl };
  const alertProblem = alertLevelsError(points, alerts);
  if (alertProblem) return { error: alertProblem };
  const mode = input.sensor_mode ?? null;
  if (mode !== null && mode !== "distance" && mode !== "height") return { error: "วิธีอ่านค่าเซ็นเซอร์ไม่ถูกต้อง" };
  return { value: {
    id, device_id, survey_year, title: title || null, surveyed_on, points, sensor_mode: mode,
    left_bank_msl: optional.left_bank_msl, right_bank_msl: optional.right_bank_msl, survey_water_msl: optional.survey_water_msl,
    sensor_reference_msl: optional.sensor_reference_msl, sensor_distance: optional.sensor_distance, ...alerts,
  } };
}

export const formatMetres = (value: number, digits = 2) => value.toLocaleString("th-TH", { minimumFractionDigits: digits, maximumFractionDigits: digits });

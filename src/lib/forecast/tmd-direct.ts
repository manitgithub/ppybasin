import "server-only";

import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { rainNumber, type TmdForecast, type TmdFrame, type TmdPoint } from "./basin";
import gridData from "./data/tmd-basin-grid.json";

type GridPoint = { lat: number; lon: number; areaKm2: number };
type Grid = { domain: number; boundary: { area_km2_equal_area: number }; points: GridPoint[] };
type ApiResponse = { WeatherForecasts?: { location?: { lat?: number; lon?: number }; forecasts?: { time?: string; data?: { rain?: unknown } }[] }[] };
type Result = { forecast: TmdForecast | null; status: "ok" | "stale" | "warming" | "no_token" | "error"; message?: string; quota?: { datapointRemaining: number | null; rateLimitRemaining: number | null } };
type Stored = { forecast: TmdForecast; savedAt: string; quota?: Result["quota"] };

const grid = gridData as Grid;
const API = "https://data.tmd.go.th/nwpapi/v1/forecast/location/hourly/at";
let cached: Stored | null = null;
let refreshPromise: Promise<void> | null = null;
let refreshError: string | null = null;
let lastFailureAt = 0;
const RETRY_AFTER_FAILURE_MS = 15 * 60000;
let lastRequestStarted = 0;

const bounded = (value: string | undefined, fallback: number, min: number, max: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.floor(parsed))) : fallback;
};
const cacheFile = () => process.env.TMD_NWP_CACHE_FILE || path.join(os.tmpdir(), "ppybasin-tmd-basin.json");
const timestamp = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
function quotaNumber(value: string | null): number | null { if (value === null) return null; const n = Number(value); return Number.isFinite(n) ? n : null; }

export function buildTmdFrames(responses: ApiResponse[], gridData: Grid, fetchedAt: string): TmdForecast {
  const totalArea = gridData.boundary.area_km2_equal_area;
  const byTime = new Map<string, Map<number, number | null>>();
  for (const response of responses) for (const weather of response.WeatherForecasts ?? []) {
    const location = weather.location;
    if (typeof location?.lat !== "number" || typeof location.lon !== "number") continue;
    const pointIndex = gridData.points.findIndex(point => Math.abs(point.lat - location.lat!) <= .005 && Math.abs(point.lon - location.lon!) <= .005);
    if (pointIndex < 0) continue;
    for (const forecast of weather.forecasts ?? []) {
      if (!timestamp(forecast.time)) continue;
      const values = byTime.get(forecast.time) ?? new Map<number, number | null>();
      values.set(pointIndex, rainNumber(forecast.data?.rain));
      byTime.set(forecast.time, values);
    }
  }
  const frames: TmdFrame[] = [...byTime.keys()].sort((a, b) => Date.parse(a) - Date.parse(b)).map(time => {
    const values = byTime.get(time)!;
    const points: TmdPoint[] = gridData.points.map((point, i) => ({ ...point, rain: values.get(i) ?? null }));
    const contributing = points.filter(point => point.areaKm2 > 0), valid = contributing.filter(point => point.rain !== null);
    const validArea = valid.reduce((sum, point) => sum + point.areaKm2, 0);
    const coverage = totalArea > 0 ? Math.min(1, validArea / totalArea) : 0;
    return { time, requestedTime: time, fetchedAt, missing: false, points, coverage,
      meanMm: coverage >= .999 && validArea > 0 ? valid.reduce((sum, point) => sum + point.rain! * point.areaKm2, 0) / validArea : null,
      maxMm: valid.length ? Math.max(...valid.map(point => point.rain!)) : null };
  });
  return { frames, createdAt: fetchedAt, modelRunVerified: false, issuedAt: null };
}

async function loadCache() {
  if (cached) return cached;
  try {
    const raw = JSON.parse(await fs.readFile(cacheFile(), "utf8")) as Stored;
    if (raw?.forecast && Array.isArray(raw.forecast.frames) && timestamp(raw.savedAt)) cached = raw;
  } catch { /* Cache absent or invalid; the refresh path will create it. */ }
  return cached;
}

async function requestPoint(point: GridPoint, duration: number, token: string, onQuota: (value: Result["quota"]) => void) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const delay = Math.max(0, 1100 - (Date.now() - lastRequestStarted));
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    lastRequestStarted = Date.now();
    const url = new URL(API);
    url.search = new URLSearchParams({ lat: String(point.lat), lon: String(point.lon), fields: "rain", duration: String(duration) }).toString();
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, signal: AbortSignal.timeout(25000), cache: "no-store" });
    const quota = { datapointRemaining: quotaNumber(response.headers.get("x-datapoint-remaining")), rateLimitRemaining: quotaNumber(response.headers.get("x-ratelimit-remaining")) };
    onQuota(quota);
    if (response.status === 429 && attempt === 0) { await new Promise(resolve => setTimeout(resolve, 65000)); continue; }
    if (!response.ok) throw new Error(`TMD NWP HTTP ${response.status}`);
    return await response.json() as ApiResponse;
  }
  throw new Error("TMD NWP rate limited after retry");
}

async function refresh(token: string) {
  const fetchedAt = new Date().toISOString();
  const duration = bounded(process.env.TMD_NWP_HOURS, 24, 1, 48);
  let quota: Result["quota"] = { datapointRemaining: null, rateLimitRemaining: null };
  const responses: ApiResponse[] = [];
  let failed = 0;
  for (const point of grid.points) {
    try { responses.push(await requestPoint(point, duration, token, value => { quota = value; })); }
    catch { failed++; responses.push({}); }
  }
  const contributing = grid.points.filter(point => point.areaKm2 > 0).length;
  const successfulContributing = grid.points.map((point, i) => ({ point, response: responses[i] })).filter(item => item.point.areaKm2 > 0 && item.response.WeatherForecasts?.length).length;
  const failedContributing = contributing - successfulContributing;
  if (failedContributing / contributing > .2) throw new Error(`Too many contributing point failures (${failedContributing}/${contributing})`);
  const forecast = buildTmdFrames(responses, grid, fetchedAt);
  if (!forecast.frames.length) throw new Error("TMD NWP returned no forecast frames");
  const stored: Stored = { forecast, savedAt: fetchedAt, quota };
  await fs.mkdir(path.dirname(cacheFile()), { recursive: true });
  const temp = `${cacheFile()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(stored), { mode: 0o600 });
  await fs.rename(temp, cacheFile());
  cached = stored;
  refreshError = null;
  console.info(`[tmd-direct] refresh complete points=${grid.points.length} failed=${failed} contributingFailed=${failedContributing} frames=${forecast.frames.length} datapointRemaining=${quota.datapointRemaining ?? "unknown"} rateLimitRemaining=${quota.rateLimitRemaining ?? "unknown"}`);
}

export async function getTmdBasinForecast(): Promise<Result> {
  const token = process.env.TMD_NWP_TOKEN;
  if (!token) return { forecast: null, status: "no_token", message: "ยังไม่ได้ตั้งค่าโทเค็น TMD NWP" };
  const current = await loadCache();
  const refreshHours = bounded(process.env.TMD_NWP_REFRESH_HOURS, 6, 1, 24);
  const now = Date.now();
  const isStale = current && (now - Date.parse(current.savedAt) > refreshHours * 3600000 || current.forecast.frames.at(-1) && Date.parse(current.forecast.frames.at(-1)!.time) < now);
  // After a failed refresh, wait before spending quota on another full pass.
  const coolingDown = now - lastFailureAt < RETRY_AFTER_FAILURE_MS;
  if ((isStale || !current) && !coolingDown) {
    if (!refreshPromise) refreshPromise = refresh(token).catch(error => {
      refreshError = error instanceof Error ? error.message : "unknown error";
      lastFailureAt = Date.now();
      console.error(`[tmd-direct] refresh failed: ${refreshError}`);
    }).finally(() => { refreshPromise = null; });
  }
  if (current) return { forecast: current.forecast, status: isStale ? "stale" : "ok", ...(isStale && refreshError ? { message: `อัปเดตไม่สำเร็จ จะลองใหม่ภายหลัง (${refreshError})` } : {}), quota: current.quota };
  if (coolingDown) return { forecast: null, status: "error", message: refreshError ?? "TMD NWP unavailable" };
  return { forecast: null, status: "warming", message: "กำลังดึงพยากรณ์ TMD รายลุ่มน้ำครั้งแรก ใช้เวลาประมาณ 3 นาที ระหว่างนี้แสดงค่าจุดตัวแทนจังหวัด" };
}

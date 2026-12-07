import { DAILY_FORECAST_API, TMD_POINT_API, parseDailyForecast, parseTmdPointForecast, type BasinForecast } from "@/lib/forecast/basin";
import { getTmdBasinForecast } from "@/lib/forecast/tmd-direct";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function json(url: string, revalidate = 600) {
  const response = await fetch(url, { next: { revalidate }, signal: AbortSignal.timeout(25000), headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error("Forecast upstream unavailable");
  return response.json();
}
export async function GET() {
  const [daily, direct] = await Promise.allSettled([
    json(DAILY_FORECAST_API).then(payload => parseDailyForecast(payload)),
    getTmdBasinForecast(),
  ]);
  const directResult = direct.status === "fulfilled" ? direct.value : { forecast: null, status: "error" as const };
  const point = directResult.forecast ? null : await json(TMD_POINT_API, 3600).then(parseTmdPointForecast).catch(() => null);
  const payload: BasinForecast = { checkedAt: new Date().toISOString(), daily: daily.status === "fulfilled" ? daily.value : null,
    tmd: directResult.forecast, tmdPoint: point, errors: {} };
  if (daily.status === "rejected") payload.errors.daily = "ยังอ่านพยากรณ์รายวันจาก สสน. ไม่ได้ กรุณาลองอัปเดตอีกครั้ง";
  if (directResult.status === "warming") payload.errors.tmd = "กำลังดึงพยากรณ์ TMD รายลุ่มน้ำครั้งแรก ใช้เวลาประมาณ 3 นาที ระหว่างนี้แสดงค่าจุดตัวแทนจังหวัด";
  else if (directResult.status === "no_token") payload.errors.tmd = "ยังไม่ได้ตั้งค่าโทเค็น TMD NWP จึงแสดงค่าจุดพยากรณ์พัทลุงแทน";
  else if (directResult.status === "stale" && directResult.message) payload.errors.tmd = `ข้อมูล TMD ลุ่มน้ำเดิมยังแสดงอยู่ · ${directResult.message}`;
  else if (directResult.status === "error") payload.errors.tmd = "ยังอ่านพยากรณ์ TMD รายลุ่มน้ำไม่ได้ กรุณาลองอัปเดตอีกครั้ง";
  if (!payload.tmd && !payload.tmdPoint && !payload.errors.tmd) payload.errors.tmd = "ยังอ่านพยากรณ์รายชั่วโมงจาก TMD ไม่ได้ กรุณาลองอัปเดตอีกครั้ง";
  return Response.json(payload, { status: !payload.daily && !payload.tmd && !payload.tmdPoint ? 502 : 200, headers: { "Cache-Control": "no-store" } });
}

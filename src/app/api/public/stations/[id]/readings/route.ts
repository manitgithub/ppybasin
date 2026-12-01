import { getPool } from "@/lib/db";
import { isStationId, json, parseRange, preflight, publishedStation, readingColumns, toCsv } from "@/lib/public-api/stations";

export const dynamic = "force-dynamic";

export const OPTIONS = preflight;

// GET /api/public/stations/{id}/readings?from=&to=&limit=&format=csv — readings in a time range, oldest first.
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isStationId(id)) return json({ ok: false, error: "ไม่พบสถานี" }, 404);
  const range = parseRange(new URL(request.url).searchParams);
  if ("error" in range) return json({ ok: false, error: range.error }, 400);
  const db = getPool();
  if (!db) return json({ ok: false, error: "ระบบยังไม่พร้อมใช้งาน" }, 503);
  try {
    const station = await db.query(`select 1 from public.sensor_devices d where d.device_id = $1 and ${publishedStation}`, [id]);
    if (!station.rowCount) return json({ ok: false, error: "ไม่พบสถานี" }, 404);
    const result = await db.query(`
      select ${readingColumns} from public.sensor_readings
      where device_id = $1 and recorded_at >= $2 and recorded_at < $3
      order by recorded_at, id limit $4`, [id, range.from, range.to, range.limit]);
    if (new URL(request.url).searchParams.get("format") === "csv") {
      return new Response(toCsv(id, result.rows), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${id}-readings.csv"`,
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=60",
        },
      });
    }
    return json({ ok: true, station_id: id, from: range.from.toISOString(), to: range.to.toISOString(), count: result.rowCount, readings: result.rows });
  } catch (error) {
    console.error("Public API: unable to load readings", error);
    return json({ ok: false, error: "โหลดข้อมูลไม่สำเร็จ" }, 500);
  }
}

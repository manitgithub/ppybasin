import { getPool } from "@/lib/db";
import { json, preflight, publishedStation, readingColumns } from "@/lib/public-api/stations";

export const dynamic = "force-dynamic";

export const OPTIONS = preflight;

// GET /api/public/stations — every published station with its latest reading.
export async function GET() {
  const db = getPool();
  if (!db) return json({ ok: false, error: "ระบบยังไม่พร้อมใช้งาน" }, 503);
  try {
    const result = await db.query(`
      select d.device_id as id, d.name, d.location_name, d.latitude, d.longitude, d.status,
        (select row_to_json(r) from (
          select ${readingColumns} from public.sensor_readings
          where device_id = d.device_id
          order by recorded_at desc, id desc limit 1) r) as latest_reading
      from public.sensor_devices d
      where ${publishedStation}
      order by d.device_id`);
    return json({ ok: true, generated_at: new Date().toISOString(), stations: result.rows });
  } catch (error) {
    console.error("Public API: unable to list stations", error);
    return json({ ok: false, error: "โหลดข้อมูลไม่สำเร็จ" }, 500);
  }
}

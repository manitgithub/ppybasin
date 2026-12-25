import { getCurrentUser } from "@/lib/auth";
import { validateCrossSection } from "@/lib/cross-section";
import { getPool } from "@/lib/db";
import { isSameOriginRequest } from "@/lib/same-origin";

export const dynamic = "force-dynamic";

const columns = `id::text, device_id, survey_year, title, surveyed_on::text, points, left_bank_msl, right_bank_msl,
  survey_water_msl, sensor_mode, sensor_reference_msl, sensor_distance, warning_msl, critical_msl, updated_at`;

const fail = (error: string, status: number) => Response.json({ ok: false, error }, { status });
const errorCode = (error: unknown) => (error as { code?: string } | null)?.code;

function databaseError(error: unknown, action: string) {
  if (errorCode(error) === "42P01" || errorCode(error) === "42703") return fail("ยังไม่ได้เตรียมตารางรูปตัดขวางในฐานข้อมูล ผู้ดูแลระบบต้องรัน npm run db:migrate:cross-sections", 503);
  if (errorCode(error) === "23505") return fail("สถานีนี้มีรูปตัดขวางของปีนี้แล้ว กรุณาเปิดปีนั้นขึ้นมาแก้ไข", 409);
  if (errorCode(error) === "23503") return fail("ไม่พบสถานีนี้ในทะเบียน", 404);
  console.error(`Unable to ${action} cross-section`, error);
  return fail("ระบบฐานข้อมูลขัดข้อง กรุณาลองใหม่", 500);
}

async function editor(request: Request) {
  if (!isSameOriginRequest(request)) return null;
  const user = await getCurrentUser();
  return user && (user.role === "admin" || user.permissions.includes("sensors:manage")) ? user : null;
}

export async function GET(request: Request) {
  const deviceId = new URL(request.url).searchParams.get("device_id")?.trim() ?? "";
  if (deviceId && !/^[A-Za-z0-9_-]{2,64}$/.test(deviceId)) return fail("รหัสสถานีไม่ถูกต้อง", 400);
  const db = getPool();
  if (!db) return fail("เชื่อมต่อฐานข้อมูลไม่ได้", 503);
  try {
    if (!deviceId) {
      const result = await db.query("select device_id, array_agg(survey_year order by survey_year desc) as years from public.canal_cross_sections group by device_id");
      return Response.json({ ok: true, stations: result.rows });
    }
    const latest = (condition: string) => `(select json_build_object('recorded_at', recorded_at, 'water_level', water_level::double precision)
      from public.sensor_readings where device_id = $1 and ${condition} order by recorded_at desc, id desc limit 1)`;
    const [sections, readings] = await Promise.all([
      db.query(`select ${columns} from public.canal_cross_sections where device_id = $1 order by survey_year desc`, [deviceId]),
      db.query(`select ${latest("water_level is not null")} as latest, ${latest("water_level > 0")} as latest_positive`, [deviceId]),
    ]);
    return Response.json({ ok: true, sections: sections.rows, readings: readings.rows[0] }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return databaseError(error, "load");
  }
}

export async function POST(request: Request) {
  const user = await editor(request);
  if (!user) return fail("บัญชีนี้ไม่มีสิทธิ์แก้ไขรูปตัดขวาง", 403);
  let body: unknown;
  try { body = await request.json(); } catch { return fail("ข้อมูลไม่ถูกต้อง", 400); }
  const parsed = validateCrossSection(body);
  if ("error" in parsed) return fail(parsed.error, 422);
  const db = getPool();
  if (!db) return fail("เชื่อมต่อฐานข้อมูลไม่ได้", 503);
  const { value } = parsed;
  const values = [value.device_id, value.survey_year, value.title, value.surveyed_on, JSON.stringify(value.points), value.left_bank_msl, value.right_bank_msl,
    value.survey_water_msl, value.sensor_mode, value.sensor_reference_msl, value.sensor_distance, user.id, value.warning_msl, value.critical_msl];
  try {
    const result = value.id
      ? await db.query(`update public.canal_cross_sections set survey_year = $2, title = $3, surveyed_on = $4, points = $5::jsonb,
          left_bank_msl = $6, right_bank_msl = $7, survey_water_msl = $8, sensor_mode = $9, sensor_reference_msl = $10,
          sensor_distance = $11, updated_by = $12, warning_msl = $13, critical_msl = $14, updated_at = now()
          where device_id = $1 and id = $15::bigint returning ${columns}`, [...values, value.id])
      : await db.query(`insert into public.canal_cross_sections (device_id, survey_year, title, surveyed_on, points, left_bank_msl,
          right_bank_msl, survey_water_msl, sensor_mode, sensor_reference_msl, sensor_distance, updated_by, warning_msl, critical_msl)
          values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning ${columns}`, values);
    if (!result.rows[0]) return fail("ไม่พบรูปตัดขวางนี้แล้ว กรุณาโหลดใหม่", 404);
    return Response.json({ ok: true, section: result.rows[0] }, { status: value.id ? 200 : 201 });
  } catch (error) {
    return databaseError(error, "save");
  }
}

export async function DELETE(request: Request) {
  if (!(await editor(request))) return fail("บัญชีนี้ไม่มีสิทธิ์ลบรูปตัดขวาง", 403);
  let id: unknown;
  try { id = (await request.json())?.id; } catch { return fail("ข้อมูลไม่ถูกต้อง", 400); }
  if (typeof id !== "string" || !/^\d{1,18}$/.test(id)) return fail("รหัสรูปตัดขวางไม่ถูกต้อง", 400);
  const db = getPool();
  if (!db) return fail("เชื่อมต่อฐานข้อมูลไม่ได้", 503);
  try {
    const result = await db.query("delete from public.canal_cross_sections where id = $1::bigint", [id]);
    return result.rowCount ? Response.json({ ok: true }) : fail("ไม่พบรูปตัดขวางนี้แล้ว", 404);
  } catch (error) {
    return databaseError(error, "delete");
  }
}

// Public, read-only station data for external agencies. Never returns raw device payloads.

export const MAX_LIMIT = 1000;

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };

export function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { ...cors, "Cache-Control": status === 200 ? "public, max-age=60" : "no-store" },
  });
}

export function preflight() {
  return new Response(null, { status: 204, headers: cors });
}

export const isStationId = (id: string) => /^[A-Za-z0-9_-]{2,64}$/.test(id);

// Same columns for the latest reading and for history. Times are always UTC ISO 8601.
export const readingColumns = `to_char(recorded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as recorded_at, temperature::float8, humidity::float8, wind_speed::float8,
  direction as wind_direction, rainfall::float8, water_level::float8, coalesce(battery_1, battery)::float8 as battery_voltage`;

// Stations hidden or deleted in the dashboard are not published.
export const publishedStation = `coalesce(d.metadata->>'excluded_from_installation_list', 'false') <> 'true'
  and coalesce(d.metadata->>'deleted_at', '') = ''`;

/** Read ?from=&to=&limit= (defaults: last 24 hours, 200 rows). */
export function parseRange(params: URLSearchParams, now = Date.now()) {
  const to = new Date(params.get("to") ?? now);
  const from = new Date(params.get("from") ?? to.getTime() - 24 * 3_600_000);
  const limit = Number(params.get("limit") ?? 200);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) return { error: "from/to ต้องเป็นวันเวลา ISO 8601 และ from ต้องอยู่ก่อน to" };
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) return { error: `limit ต้องเป็นจำนวนเต็ม 1–${MAX_LIMIT}` };
  return { from, to, limit };
}

const csvFields = ["recorded_at", "temperature", "humidity", "wind_speed", "wind_direction", "rainfall", "water_level", "battery_voltage"];

/** Readings as CSV (UTF-8 with BOM so Excel shows Thai correctly). */
export function toCsv(stationId: string, rows: Record<string, unknown>[]) {
  const cell = (value: unknown) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = rows.map((row) => [stationId, ...csvFields.map((field) => row[field])].map(cell).join(","));
  return "\uFEFF" + ["station_id," + csvFields.join(","), ...lines].join("\r\n") + "\r\n";
}

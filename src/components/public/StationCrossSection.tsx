"use client";

import { useEffect, useState } from "react";
import CrossSectionChart from "@/components/cross-section/CrossSectionChart";
import { alertLabels, alertStatus, formatMetres, freeboard, sensorLevel, waterSection, type CrossSection, type LevelReadings } from "@/lib/cross-section";
import { isRecentObservation, observationLabel } from "@/lib/public-situation";
import styles from "./StationWaterHistory.module.css";

/** Canal shape and water position in the station popup. Shows nothing until staff have added a survey. */
export default function StationCrossSection({ deviceId, now: pageNow }: { deviceId: string; now: number }) {
  const [data, setData] = useState<{ section: CrossSection; readings: LevelReadings; loadedAt: number } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/cross-sections?device_id=${encodeURIComponent(deviceId)}`, { cache: "no-store", signal: controller.signal })
      .then(response => response.json())
      .then(payload => { if (payload.ok && payload.sections[0]) setData({ section: payload.sections[0], readings: payload.readings, loadedAt: Date.now() }); })
      .catch(() => undefined);
    return () => controller.abort();
  }, [deviceId]);
  if (!data) return null;

  const { section, readings } = data;
  // The page clock only ticks now and then, so a reading that just arrived can be ahead of it.
  const now = Math.max(pageNow, data.loadedAt);
  const measured = sensorLevel(section, readings);
  const live = measured.status === "ok" && "level" in measured ? measured : null;
  const level = live?.level ?? section.survey_water_msl;
  const water = level === null ? null : waterSection(section.points, level);
  const room = level === null ? null : freeboard(section, level);
  // Old readings and survey levels say nothing about the canal now, so they get no status.
  const status = live && water && isRecentObservation(live.reading.recorded_at, now) ? alertStatus(section, live.level) : null;
  return <section className={styles.history} aria-label="รูปตัดขวางลำคลอง">
    <div className={styles.heading}><h3>รูปตัดขวางลำคลอง</h3><span>สำรวจปี {section.survey_year}</span></div>
    {water && <div className={styles.selection}>
      {status && <strong style={{ color: { normal: "#166534", warning: "#854d0e", critical: "#b91c1c" }[status] }}>{alertLabels[status]}</strong>}
      <strong>{room === null ? `น้ำลึก ${formatMetres(water.depth)} ม.` : room < 0 ? `สูงกว่าตลิ่ง ${formatMetres(-room)} ม.` : `ต่ำกว่าตลิ่ง ${formatMetres(room)} ม.`}</strong>
      <span>{live ? `${observationLabel(live.reading.recorded_at)}${isRecentObservation(live.reading.recorded_at, now) ? "" : " · ข้อมูลเก่า"}` : "ระดับน้ำวันสำรวจ ไม่ใช่ปัจจุบัน"}</span>
    </div>}
    <CrossSectionChart compact points={section.points} waterLevel={level} waterLabel={live ? "น้ำ" : "วันสำรวจ"} leftBank={section.left_bank_msl} rightBank={section.right_bank_msl} warning={section.warning_msl} critical={section.critical_msl} />
  </section>;
}

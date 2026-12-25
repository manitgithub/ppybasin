"use client";

import { BellRing, ClipboardPaste, Droplets, Pencil, Plus, Save, Trash2, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CrossSectionChart, { type AlertKind } from "@/components/cross-section/CrossSectionChart";
import type { SensorDevice } from "@/components/dashboard/types";
import {
  alertLabels, alertStatus, bedPoint, formatMetres, freeboard, orderPoints, parsePastedPoints, sensorLevel, validateCrossSection, waterSection,
  type CrossPoint, type CrossSection, type LevelReadings, type SensorMode,
} from "@/lib/cross-section";
import { isRecentObservation, observationLabel } from "@/lib/public-situation";

const numericFields = ["left_bank_msl", "right_bank_msl", "survey_water_msl", "sensor_reference_msl", "sensor_distance", "warning_msl", "critical_msl"] as const;
type NumericField = (typeof numericFields)[number];
type Draft = { id: string | null; survey_year: string; title: string; surveyed_on: string; points: CrossPoint[]; sensor_mode: SensorMode } & Record<NumericField, string>;
type LevelSource = "sensor" | "survey" | "custom";

const inputClass = "mt-1 h-11 w-full rounded-[8px] border border-slate-300 bg-white px-3 text-sm font-semibold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-[8px] border border-slate-300 bg-white px-4 text-sm font-extrabold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";
const primaryClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-[8px] bg-[#0879df] px-4 text-sm font-extrabold text-white hover:bg-[#076bc5] disabled:cursor-not-allowed disabled:opacity-60";
const cardClass = "rounded-[8px] border border-slate-200 bg-white p-4 md:p-5";

const toNumber = (value: string) => value.trim() === "" ? null : Number(value);
const thaiYear = () => new Date().getFullYear() + 543;

function draftFrom(section: CrossSection | null, asNew = false): Draft {
  const value = (field: NumericField) => section?.[field] === null || section?.[field] === undefined ? "" : String(section[field]);
  return {
    id: asNew ? null : section?.id ?? null,
    survey_year: String(section ? section.survey_year + (asNew ? 1 : 0) : thaiYear()),
    title: section?.title ?? "", surveyed_on: asNew ? "" : section?.surveyed_on ?? "", points: section?.points ?? [],
    sensor_mode: section?.sensor_mode ?? "distance",
    left_bank_msl: value("left_bank_msl"), right_bank_msl: value("right_bank_msl"), survey_water_msl: asNew ? "" : value("survey_water_msl"),
    sensor_reference_msl: value("sensor_reference_msl"), sensor_distance: value("sensor_distance"),
    warning_msl: value("warning_msl"), critical_msl: value("critical_msl"),
  };
}

function draftSection(draft: Draft, deviceId: string) {
  const numbers = Object.fromEntries(numericFields.map(field => [field, toNumber(draft[field])])) as Record<NumericField, number | null>;
  return {
    id: draft.id, device_id: deviceId, survey_year: Number(draft.survey_year), title: draft.title || null, surveyed_on: draft.surveyed_on || null,
    points: draft.points, sensor_mode: numbers.sensor_reference_msl === null ? null : draft.sensor_mode, ...numbers,
  };
}

/** Commits on blur or Enter, so half-typed values such as "-" do not move the drawing. */
function PointInput({ value, label, onCommit, onFocus }: { value: number; label: string; onCommit: (value: number) => void; onFocus: () => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const commit = () => {
    if (typed !== null && typed.trim() !== "" && Number.isFinite(Number(typed)) && Number(typed) !== value) onCommit(Number(typed));
    setTyped(null);
  };
  return <input aria-label={label} inputMode="decimal" value={typed ?? String(value)} onFocus={onFocus} onChange={event => setTyped(event.target.value)} onBlur={commit}
    onKeyDown={event => { if (event.key === "Enter") commit(); if (event.key === "Escape") setTyped(null); }}
    className="h-10 w-full min-w-20 rounded-[6px] border border-slate-300 px-2 text-right text-sm font-semibold tabular-nums outline-none focus:border-blue-500" />;
}

function StartPanel({ onPoints }: { onPoints: (points: CrossPoint[], bank?: number) => void }) {
  const [text, setText] = useState(""), [error, setError] = useState<string | null>(null);
  const [shape, setShape] = useState({ width: "", bank: "", bed: "" });
  const createShape = () => {
    const width = toNumber(shape.width), bank = toNumber(shape.bank), bed = toNumber(shape.bed);
    if (width === null || bank === null || bed === null || ![width, bank, bed].every(Number.isFinite) || width <= 0 || bank <= bed) { setError("ใส่ความกว้างมากกว่า 0 และระดับตลิ่งต้องสูงกว่าท้องคลอง"); return; }
    const at = (ratio: number) => Number((width * ratio).toFixed(2));
    onPoints([{ distance: -at(.2), elevation: bank }, { distance: 0, elevation: bank }, { distance: at(.3), elevation: bed }, { distance: at(.7), elevation: bed }, { distance: width, elevation: bank }, { distance: at(1.2), elevation: bank }], bank);
  };
  return <div className="grid gap-4 lg:grid-cols-2">
    {error && <p role="alert" className="rounded-[8px] border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700 lg:col-span-2">{error}</p>}
    <div>
      <h4 className="text-sm font-extrabold text-slate-800">วางตัวเลขจาก Excel</h4>
      <p className="mt-1 text-sm text-slate-600">คัดลอกสองคอลัมน์ ระยะ (ม.) และ ระดับ (ม.รทก.) แล้ววางที่นี่</p>
      <textarea aria-label="ตัวเลขระยะและระดับจาก Excel" rows={6} value={text} onChange={event => setText(event.target.value)} placeholder={"ระยะ\tระดับ\n0\t…\n2\t…"}
        className="mt-2 w-full rounded-[8px] border border-slate-300 p-3 font-mono text-sm outline-none focus:border-blue-500" />
      <button type="button" className={`${primaryClass} mt-2`} disabled={!text.trim()} onClick={() => {
        const parsed = parsePastedPoints(text);
        if (parsed.error) setError(parsed.error); else onPoints(parsed.points);
      }}><ClipboardPaste size={17} />วาดจากตัวเลขนี้</button>
    </div>
    <div>
      <h4 className="text-sm font-extrabold text-slate-800">เริ่มจากรูปคลองอย่างง่าย</h4>
      <p className="mt-1 text-sm text-slate-600">ใส่ค่าคร่าว ๆ แล้วลากจุดปรับให้เหมือนคลองจริง</p>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {([["width", "ความกว้างคลอง (ม.)"], ["bank", "ระดับตลิ่ง (ม.รทก.)"], ["bed", "ระดับท้องคลอง (ม.รทก.)"]] as const).map(([key, label]) => <label key={key} className="text-xs font-bold text-slate-600">{label}
          <input className={inputClass} inputMode="decimal" value={shape[key]} onChange={event => setShape({ ...shape, [key]: event.target.value })} /></label>)}
      </div>
      <button type="button" className={`${buttonClass} mt-3`} onClick={createShape}><Pencil size={17} />สร้างรูปเริ่มต้น</button>
    </div>
  </div>;
}

export default function CrossSectionView({ canEdit }: { canEdit: boolean }) {
  const [devices, setDevices] = useState<SensorDevice[]>([]);
  const [years, setYears] = useState<Record<string, number[]>>({});
  const [deviceId, setDeviceId] = useState("");
  const [sections, setSections] = useState<CrossSection[]>([]);
  const [readings, setReadings] = useState<LevelReadings | null>(null);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [undo, setUndo] = useState<CrossPoint[][]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [chosenSource, setChosenSource] = useState<LevelSource | null>(null);
  const [customLevel, setCustomLevel] = useState<number | null>(null);
  const [surveyReading, setSurveyReading] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const request = useRef(0);

  const loadStation = useCallback(async (id: string, keepSection?: string) => {
    const current = ++request.current;
    setLoading(true); setError(null);
    try {
      const response = await fetch(`/api/cross-sections?device_id=${encodeURIComponent(id)}`, { cache: "no-store" });
      const payload = await response.json();
      if (current !== request.current) return;
      if (!response.ok || !payload.ok) throw new Error(payload.error);
      const list: CrossSection[] = payload.sections;
      setSections(list); setReadings(payload.readings); setNow(Date.now());
      setSectionId(list.find(section => section.id === keepSection)?.id ?? list[0]?.id ?? null);
      setYears(all => ({ ...all, [id]: list.map(section => section.survey_year) }));
    } catch (loadError) {
      if (current !== request.current) return;
      setSections([]); setReadings(null); setSectionId(null);
      setError(loadError instanceof Error && loadError.message ? loadError.message : "โหลดรูปตัดขวางไม่สำเร็จ");
    } finally { if (current === request.current) setLoading(false); }
  }, []);

  const resetEditing = useCallback(() => {
    setDraft(null); setDirty(false); setUndo([]); setSelected(null); setAdding(false); setReplacing(false); setSurveyReading("");
  }, []);

  useEffect(() => {
    const requested = () => decodeURIComponent(window.location.hash.match(/^#cross-section=(.+)$/)?.[1] ?? "");
    const timer = window.setTimeout(async () => {
      const [stationResult, yearResult] = await Promise.all([
        fetch("/api/sensor/devices", { cache: "no-store" }).then(response => response.json()).catch(() => null),
        fetch("/api/cross-sections", { cache: "no-store" }).then(response => response.json()).catch(() => null),
      ]);
      const list: SensorDevice[] = stationResult?.devices ?? [];
      const drawn: Record<string, number[]> = Object.fromEntries((yearResult?.stations ?? []).map((row: { device_id: string; years: number[] }) => [row.device_id, row.years]));
      setDevices(list); setYears(drawn);
      const first = list.find(device => device.device_id === requested()) ?? list.find(device => drawn[device.device_id]) ?? list[0];
      if (!first) { setLoading(false); setError(stationResult?.ok ? "ยังไม่มีสถานีในทะเบียน เพิ่มที่เมนูสถานีตรวจวัดก่อน" : "โหลดรายชื่อสถานีไม่สำเร็จ กรุณาโหลดหน้าใหม่"); return; }
      setDeviceId(first.device_id);
      await loadStation(first.device_id);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadStation]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const confirmLeave = () => !dirty || window.confirm("ยังไม่ได้บันทึกรูปที่แก้ไข ต้องการทิ้งการแก้ไขหรือไม่?");
  const device = devices.find(item => item.device_id === deviceId);
  const section = sections.find(item => item.id === sectionId) ?? null;
  const shown = useMemo(() => draft ? draftSection(draft, deviceId) : section, [draft, deviceId, section]);

  const change = (next: Partial<Draft>) => { setDraft(current => current && { ...current, ...next }); setDirty(true); };
  const changePoints = (points: CrossPoint[], keepUndo = true) => {
    if (!draft) return;
    if (keepUndo) setUndo(steps => [...steps.slice(-49), draft.points]);
    change({ points });
  };
  const beginEdit = (next: Draft) => { resetEditing(); setDraft(next); setMessage(null); setError(null); };

  const measured = shown && shown.points.length > 1 ? sensorLevel(shown, readings) : null;
  const surveyLevel = shown?.survey_water_msl ?? null;
  const sensorUsable = measured?.status === "ok" || measured?.status === "below-bed";
  const source: LevelSource = chosenSource ?? (sensorUsable ? "sensor" : surveyLevel !== null ? "survey" : "custom");
  const bed = shown ? bedPoint(shown.points) : null;
  const top = shown && bed ? Math.max(...shown.points.map(point => point.elevation), bed.elevation + 1) : 0;
  const custom = bed ? Math.min(top + 1, Math.max(bed.elevation, customLevel ?? bed.elevation + (top - bed.elevation) / 3)) : 0;
  const level = !bed ? null : source === "sensor" ? (sensorUsable && "level" in measured! ? measured.level : null) : source === "survey" ? surveyLevel : custom;
  const water = shown && level !== null && Number.isFinite(level) ? waterSection(shown.points, level) : null;
  const room = shown && level !== null ? freeboard(shown, level) : null;
  const sensorPoint = shown?.sensor_mode === "distance" && shown.sensor_reference_msl !== null && shown.sensor_distance !== null && Number.isFinite(shown.sensor_reference_msl) && Number.isFinite(shown.sensor_distance)
    ? { distance: shown.sensor_distance, elevation: shown.sensor_reference_msl } : null;
  const finite = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? value : null;

  const alertLevels = { warning_msl: finite(shown?.warning_msl), critical_msl: finite(shown?.critical_msl) };
  const status = water ? alertStatus(alertLevels, level) : null;
  const lowerBank = shown ? [shown.left_bank_msl, shown.right_bank_msl].filter((value): value is number => finite(value) !== null).reduce<number | null>((low, value) => low === null ? value : Math.min(low, value), null) : null;
  const fromBank = (value: number | null) => value === null || lowerBank === null ? null : value > lowerBank ? `สูงกว่าตลิ่ง ${formatMetres(value - lowerBank)} ม.` : `ต่ำกว่าตลิ่ง ${formatMetres(lowerBank - value)} ม.`;
  /** Puts the missing lines somewhere visible. The position is only a start for dragging, not advice. */
  const placeAlerts = () => {
    if (!bed) return;
    const brim = lowerBank !== null && lowerBank > bed.elevation ? lowerBank : top;
    const at = (ratio: number) => bed.elevation + (brim - bed.elevation) * ratio;
    const { warning_msl: warning, critical_msl: critical } = alertLevels;
    const nextCritical = critical ?? (warning === null ? at(.8) : Math.max(at(.8), warning + .1));
    const nextWarning = warning ?? Math.min(at(.6), (bed.elevation + nextCritical) / 2 + (nextCritical - bed.elevation) * .25);
    change({ warning_msl: String(Number(nextWarning.toFixed(2))), critical_msl: String(Number(nextCritical.toFixed(2))) });
  };

  const save = async () => {
    if (!draft) return;
    const parsed = validateCrossSection(draftSection(draft, deviceId));
    if ("error" in parsed) { setError(parsed.error); return; }
    setBusy(true); setError(null); setMessage(null);
    try {
      const response = await fetch("/api/cross-sections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.value) });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error);
      resetEditing();
      setMessage(`บันทึกรูปตัดขวาง ${deviceId} ปี ${payload.section.survey_year} แล้ว`);
      await loadStation(deviceId, payload.section.id);
    } catch (saveError) { setError(saveError instanceof Error && saveError.message ? saveError.message : "บันทึกไม่สำเร็จ รูปที่แก้ไขยังอยู่ ลองใหม่อีกครั้ง"); }
    finally { setBusy(false); }
  };
  const remove = async () => {
    if (!section || !window.confirm(`ลบรูปตัดขวาง ${deviceId} ปี ${section.survey_year} ถาวรหรือไม่?`)) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const response = await fetch("/api/cross-sections", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: section.id }) });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.error);
      resetEditing(); setMessage(`ลบรูปตัดขวางปี ${section.survey_year} แล้ว`);
      await loadStation(deviceId);
    } catch (removeError) { setError(removeError instanceof Error && removeError.message ? removeError.message : "ลบไม่สำเร็จ"); }
    finally { setBusy(false); }
  };

  const addPoint = (point: CrossPoint) => {
    if (!draft) return;
    const found = draft.points.findIndex(item => item.distance > point.distance);
    const index = found < 0 ? draft.points.length : found;
    changePoints([...draft.points.slice(0, index), point, ...draft.points.slice(index)]);
    setSelected(index); setAdding(false);
  };
  const deletePoint = (index: number) => {
    if (!draft || draft.points.length <= 2) return;
    changePoints(draft.points.filter((_, position) => position !== index)); setSelected(null);
  };
  const editCell = (index: number, field: keyof CrossPoint, value: number) => {
    if (!draft) return;
    const edited = { ...draft.points[index], [field]: value };
    const points = orderPoints(draft.points.map((point, position) => position === index ? edited : point));
    changePoints(points); setSelected(points.indexOf(edited));
  };
  const calibrate = () => {
    if (!draft) return;
    const reading = toNumber(surveyReading), level = toNumber(draft.survey_water_msl);
    if (reading === null || level === null || !Number.isFinite(reading) || !Number.isFinite(level)) { setError("ใส่ทั้งระดับน้ำขณะสำรวจ และค่าที่เซ็นเซอร์อ่านได้เวลาเดียวกัน"); return; }
    setError(null); change({ sensor_reference_msl: String(Number((draft.sensor_mode === "distance" ? level + reading : level - reading).toFixed(3))) });
  };

  const latest = readings?.latest_positive ?? readings?.latest;
  const field = (key: NumericField, label: string, hint?: string) => draft && <label className="text-xs font-bold text-slate-600">{label}
    <input className={inputClass} inputMode="decimal" value={draft[key]} onChange={event => change({ [key]: event.target.value })} />
    {hint && <span className="mt-1 block font-medium text-slate-500">{hint}</span>}
  </label>;

  return <section className="space-y-4">
    <div>
      <h2 className="text-2xl font-extrabold text-slate-800 md:text-3xl">รูปตัดขวางลำคลอง</h2>
      <p className="mt-1 text-sm font-medium text-slate-600">วาดรูปคลองที่จุดติดตั้งเซ็นเซอร์ เพื่อดูว่าน้ำอยู่ตรงไหนเมื่อเทียบกับท้องคลองและตลิ่ง</p>
    </div>

    <div className={`${cardClass} flex flex-wrap items-end gap-3`}>
      <label className="min-w-0 flex-1 basis-64 text-xs font-bold text-slate-600">จุดติดตั้งเซ็นเซอร์
        <select className={inputClass} value={deviceId} disabled={busy || !devices.length} onChange={event => {
          if (!confirmLeave()) return;
          const id = event.target.value;
          resetEditing(); setMessage(null); setChosenSource(null); setCustomLevel(null); setDeviceId(id);
          window.history.replaceState(null, "", `#cross-section=${encodeURIComponent(id)}`);
          void loadStation(id);
        }}>
          {devices.map(item => <option key={item.device_id} value={item.device_id}>{item.device_id} · {item.name ?? "ไม่มีชื่อ"}{years[item.device_id]?.length ? " (มีรูปตัดขวาง)" : ""}</option>)}
        </select>
      </label>
      {sections.length > 0 && !draft && <label className="basis-36 text-xs font-bold text-slate-600">ปีสำรวจ (พ.ศ.)
        <select className={inputClass} value={sectionId ?? ""} onChange={event => { setSectionId(event.target.value); setChosenSource(null); setMessage(null); }}>
          {sections.map(item => <option key={item.id} value={item.id}>{item.survey_year}</option>)}
        </select>
      </label>}
      {canEdit && !draft && section && <>
        <button type="button" className={primaryClass} disabled={busy} onClick={() => beginEdit(draftFrom(section))}><Pencil size={17} />แก้ไขรูป</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => beginEdit(draftFrom(section, true))}><Plus size={17} />เพิ่มปีใหม่</button>
        <button type="button" className={`${buttonClass} text-red-700`} disabled={busy} onClick={() => void remove()}><Trash2 size={17} />ลบ</button>
      </>}
      {draft && <>
        <button type="button" className={primaryClass} disabled={busy || draft.points.length < 2} onClick={() => void save()}><Save size={17} />{busy ? "กำลังบันทึก" : "บันทึก"}</button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => { if (confirmLeave()) { resetEditing(); setError(null); } }}><X size={17} />ยกเลิก</button>
      </>}
    </div>

    {(error || message) && <p role={error ? "alert" : "status"} className={`rounded-[8px] border px-4 py-3 text-sm font-semibold ${error ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>{error ?? message}</p>}

    {loading && !draft && <p role="status" className={`${cardClass} text-sm font-semibold text-slate-600`}>กำลังโหลดรูปตัดขวาง…</p>}
    {!loading && !draft && !section && device && !error && <div className={`${cardClass} text-center`}>
      <p className="text-base font-extrabold text-slate-800">{device.device_id} · {device.name} ยังไม่มีรูปตัดขวาง</p>
      <p className="mt-1 text-sm text-slate-600">{canEdit ? "วางตัวเลขสำรวจจาก Excel หรือวาดเองได้" : "เจ้าหน้าที่ที่ดูแลสถานีเป็นผู้เพิ่มรูปนี้"}</p>
      {canEdit && <button type="button" className={`${primaryClass} mt-4`} onClick={() => beginEdit(draftFrom(null))}><Plus size={17} />เพิ่มรูปตัดขวาง</button>}
    </div>}

    {draft && (draft.points.length < 2 || replacing) && <div className={cardClass}>
      <StartPanel onPoints={(points, bank) => {
        changePoints(points, draft.points.length > 1); setSelected(null); setReplacing(false); setError(null);
        if (bank !== undefined) change({ points, left_bank_msl: String(bank), right_bank_msl: String(bank) });
      }} />
      {replacing && <button type="button" className={`${buttonClass} mt-4`} onClick={() => setReplacing(false)}><X size={17} />ใช้รูปเดิม</button>}
    </div>}

    {shown && shown.points.length > 1 && !replacing && (draft || !loading) && <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className={`${cardClass} min-w-0`}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-extrabold text-slate-800">{shown.title || `รูปตัดขวาง ${device?.name ?? deviceId}`} <span className="whitespace-nowrap font-bold text-slate-500">ปี {shown.survey_year || "–"}</span></h3>
          {draft && <div className="flex flex-wrap gap-2">
            <button type="button" className={`${buttonClass} ${adding ? "border-blue-600 bg-blue-50 text-blue-800" : ""}`} aria-pressed={adding} onClick={() => setAdding(value => !value)}><Plus size={16} />เพิ่มจุด</button>
            <button type="button" className={buttonClass} disabled={selected === null || draft.points.length <= 2} onClick={() => selected !== null && deletePoint(selected)}><Trash2 size={16} />ลบจุด</button>
            <button type="button" className={buttonClass} disabled={!undo.length} onClick={() => { change({ points: undo[undo.length - 1] }); setUndo(undo.slice(0, -1)); setSelected(null); }}><Undo2 size={16} />ย้อนกลับ</button>
            <button type="button" className={buttonClass} onClick={() => setReplacing(true)}><ClipboardPaste size={16} />วางจาก Excel</button>
          </div>}
        </div>
        {draft && <p className="mb-2 text-sm font-semibold text-blue-800">{adding ? "แตะบนรูปตรงตำแหน่งที่ต้องการเพิ่มจุด" : "ลากจุดเพื่อปรับรูปคลอง หรือแก้ตัวเลขในตารางด้านล่าง"}</p>}
        <CrossSectionChart points={shown.points} waterLevel={finite(level)} waterLabel={source === "sensor" ? "น้ำล่าสุด" : source === "survey" ? "น้ำขณะสำรวจ" : "น้ำสมมติ"}
          leftBank={finite(shown.left_bank_msl)} rightBank={finite(shown.right_bank_msl)} warning={alertLevels.warning_msl} critical={alertLevels.critical_msl} sensor={sensorPoint}
          editing={draft ? {
            selected, adding, onSelect: setSelected, onAdd: addPoint, onDelete: deletePoint,
            onAlert: (kind: AlertKind, value) => change({ [`${kind}_msl`]: String(value) }),
            onMove: (index, point, start) => changePoints(draft.points.map((item, position) => position === index ? point : item), start),
          } : undefined} />
      </div>

      <aside className={`${cardClass} space-y-4`} aria-label="สภาพน้ำในคลอง">
        <fieldset>
          <legend className="flex items-center gap-2 text-base font-extrabold text-slate-800"><Droplets size={18} className="text-[#0b6fae]" />แสดงระดับน้ำ</legend>
          <div className="mt-2 grid grid-cols-3 gap-1 rounded-[8px] bg-slate-100 p-1">
            {([["sensor", "ล่าสุด", sensorUsable], ["survey", "วันสำรวจ", surveyLevel !== null], ["custom", "ลองปรับ", true]] as const).map(([id, label, available]) =>
              <button key={id} type="button" aria-pressed={source === id} disabled={!available} onClick={() => setChosenSource(id)}
                className={`min-h-10 rounded-[6px] px-1 text-sm font-extrabold disabled:cursor-not-allowed disabled:text-slate-400 ${source === id ? "bg-white text-blue-800 shadow-sm" : "text-slate-600"}`}>{label}</button>)}
          </div>
        </fieldset>
        {source === "custom" && bed && <label className="block text-xs font-bold text-slate-600">ลากเพื่อลองระดับน้ำ
          <input type="range" className="mt-1 h-9 w-full accent-[#0879df]" min={bed.elevation} max={top + 1} step="0.01" value={custom} onChange={event => setCustomLevel(Number(event.target.value))} aria-valuetext={`${formatMetres(custom)} เมตร รทก.`} />
        </label>}

        {level !== null && Number.isFinite(level) && <>
          <p className={`rounded-[8px] border p-3 text-sm font-bold ${!water ? "border-slate-200 bg-slate-50 text-slate-700" : status === "critical" || room !== null && room < 0 ? "border-red-300 bg-red-50 text-red-800" : status === "warning" ? "border-amber-300 bg-amber-50 text-amber-900" : "border-blue-200 bg-blue-50 text-blue-900"}`}>
            {status && <span className="block text-base font-extrabold">{source === "sensor" ? "" : source === "survey" ? "วันสำรวจ: " : "ถ้าน้ำอยู่ระดับนี้: "}{alertLabels[status]}{source === "sensor" && latest && now > 0 && !isRecentObservation(latest.recorded_at, now) ? " (ข้อมูลเก่า)" : ""}</span>}
            {!water ? source === "sensor" && measured?.status === "below-bed" ? "ค่าที่คำนวณได้ต่ำกว่าท้องคลอง ตรวจระดับอ้างอิงของเซ็นเซอร์ก่อนใช้" : "ไม่มีน้ำเหนือท้องคลอง"
              : room === null ? `น้ำลึก ${formatMetres(water.depth)} ม. ณ จุดต่ำสุด` : room < 0 ? `น้ำสูงกว่าตลิ่ง ${formatMetres(-room)} ม.` : `น้ำต่ำกว่าตลิ่ง ${formatMetres(room)} ม.`}
          </p>
          <dl className="divide-y divide-slate-100 text-sm">
            {[["ระดับน้ำ", `${formatMetres(level, 3)} ม.รทก.`],
              ["ความลึก ณ จุดต่ำสุด", water ? `${formatMetres(water.depth)} ม.` : "–"],
              ["ความกว้างผิวน้ำ", water ? `${water.beyondSurvey ? "อย่างน้อย " : ""}${formatMetres(water.width, 1)} ม.` : "–"],
              ["พื้นที่หน้าตัดน้ำ", water ? `${water.beyondSurvey ? "อย่างน้อย " : ""}${formatMetres(water.area, 1)} ตร.ม.` : "–"],
            ].map(([term, value]) => <div key={term} className="flex justify-between gap-3 py-2"><dt className="text-slate-600">{term}</dt><dd className="text-right font-extrabold tabular-nums text-slate-800">{value}</dd></div>)}
          </dl>
        </>}
        <div className="border-t border-slate-100 pt-3">
          <h4 className="flex items-center gap-2 text-base font-extrabold text-slate-800"><BellRing size={17} className="text-amber-700" />ระดับเตือนของคลองนี้</h4>
          {draft ? <>
            <p className="mt-1 text-sm text-slate-600">ลากเส้นบนรูป หรือใส่ตัวเลข (ม.รทก.) เว้นว่างได้ถ้าไม่ใช้</p>
            <div className="mt-2 grid grid-cols-2 gap-3">
              {field("warning_msl", "เฝ้าระวัง (Warning)", fromBank(alertLevels.warning_msl) ?? undefined)}
              {field("critical_msl", "วิกฤต (Critical)", fromBank(alertLevels.critical_msl) ?? undefined)}
            </div>
            {(!draft.warning_msl.trim() || !draft.critical_msl.trim()) && <>
              <button type="button" className={`${buttonClass} mt-3 w-full`} onClick={placeAlerts}>วางเส้นเตือนบนรูป</button>
              <p className="mt-1 text-xs text-slate-600">เส้นที่วางให้เป็นแค่จุดเริ่ม ต้องลากไปยังระดับที่ต้องการเอง</p>
            </>}
          </> : <>
            <dl className="mt-1 divide-y divide-slate-100 text-sm">
              {([["warning", "bg-yellow-600"], ["critical", "bg-red-600"]] as const).map(([kind, color]) => {
                const value = alertLevels[`${kind}_msl`];
                return <div key={kind} className="flex justify-between gap-3 py-2">
                  <dt className="flex items-center gap-2 text-slate-600"><span aria-hidden="true" className={`h-1 w-4 rounded-full ${color}`} />{alertLabels[kind]}</dt>
                  <dd className="text-right font-extrabold tabular-nums text-slate-800">{value === null ? "ยังไม่ได้ตั้ง" : `${formatMetres(value)} ม.รทก.`}{fromBank(value) && <span className="block text-xs font-medium text-slate-600">{fromBank(value)}</span>}</dd>
                </div>;
              })}
            </dl>
            {canEdit && section && <button type="button" className={`${buttonClass} mt-2 w-full`} disabled={busy} onClick={() => beginEdit(draftFrom(section))}>{alertLevels.warning_msl === null && alertLevels.critical_msl === null ? "ตั้งระดับเตือน" : "แก้ระดับเตือน"}</button>}
          </>}
        </div>
        <div className="border-t border-slate-100 pt-3 text-sm text-slate-600">
          <p className="font-extrabold text-slate-800">เซ็นเซอร์</p>
          {latest ? <p>อ่านได้ {formatMetres(latest.water_level, 3)} ม. เมื่อ {observationLabel(latest.recorded_at)}{now > 0 && !isRecentObservation(latest.recorded_at, now) && <b className="text-amber-800"> (ข้อมูลเก่า)</b>}</p> : <p>ยังไม่มีค่าที่เซ็นเซอร์ส่งเข้ามา</p>}
          {measured?.status === "uncalibrated" && <p className="mt-1 font-semibold text-amber-800">ยังแปลงเป็นระดับน้ำ ม.รทก. ไม่ได้ เพราะยังไม่ได้ตั้งระดับอ้างอิงของเซ็นเซอร์{canEdit && !draft ? " กดแก้ไขรูปเพื่อใส่ค่า" : ""}</p>}
        </div>
      </aside>
    </div>}

    {draft && draft.points.length > 1 && !replacing && <div className="grid gap-4 xl:grid-cols-2">
      <div className={`${cardClass} space-y-5`}>
        <div className="grid gap-3 sm:grid-cols-2">
          <h3 className="text-base font-extrabold text-slate-800 sm:col-span-2">ข้อมูลการสำรวจ</h3>
          <label className="text-xs font-bold text-slate-600 sm:col-span-2">ชื่อรูป<input className={inputClass} maxLength={200} value={draft.title} placeholder="คลอง… บ้าน…" onChange={event => change({ title: event.target.value })} /></label>
          <label className="text-xs font-bold text-slate-600">ปีสำรวจ (พ.ศ.)<input className={inputClass} inputMode="numeric" value={draft.survey_year} onChange={event => change({ survey_year: event.target.value })} /></label>
          <label className="text-xs font-bold text-slate-600">วันที่สำรวจ (ถ้ามี)<input type="date" className={inputClass} value={draft.surveyed_on} onChange={event => change({ surveyed_on: event.target.value })} /></label>
          {field("left_bank_msl", "ระดับตลิ่งหรือคอสะพานซ้าย L.B. (ม.รทก.)")}
          {field("right_bank_msl", "ระดับตลิ่งหรือคอสะพานขวา R.B. (ม.รทก.)")}
          {field("survey_water_msl", "ระดับน้ำขณะสำรวจ (ม.รทก.)")}
        </div>
        <div className="grid gap-3 border-t border-slate-100 pt-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <h3 className="text-base font-extrabold text-slate-800">ผูกกับเซ็นเซอร์</h3>
            <p className="mt-1 text-sm text-slate-600">ใส่เพื่อให้รูปแสดงน้ำตามค่าล่าสุดของเซ็นเซอร์ ถ้ายังไม่มีข้อมูลเว้นไว้ได้</p>
          </div>
          <label className="text-xs font-bold text-slate-600 sm:col-span-2">ค่าที่เซ็นเซอร์ส่งมาหมายถึง
            <select className={inputClass} value={draft.sensor_mode} onChange={event => change({ sensor_mode: event.target.value as SensorMode })}>
              <option value="distance">ระยะจากเซ็นเซอร์ลงไปถึงผิวน้ำ (เลขมาก = น้ำน้อย)</option>
              <option value="height">ความสูงของน้ำจากศูนย์วัด (เลขมาก = น้ำมาก)</option>
            </select>
          </label>
          {field("sensor_reference_msl", draft.sensor_mode === "distance" ? "ระดับหน้าเซ็นเซอร์ (ม.รทก.)" : "ระดับศูนย์วัด (ม.รทก.)")}
          {draft.sensor_mode === "distance" && field("sensor_distance", "ตำแหน่งเซ็นเซอร์ในรูป (ระยะ ม.)")}
          <div className="rounded-[8px] bg-slate-50 p-3 sm:col-span-2">
            <label className="text-xs font-bold text-slate-600">ไม่รู้ระดับอ้างอิง? ใส่ค่าที่เซ็นเซอร์อ่านได้ตอนสำรวจ (ม.)
              <span className="mt-1 flex gap-2"><input className={`${inputClass} mt-0`} inputMode="decimal" value={surveyReading} onChange={event => setSurveyReading(event.target.value)} />
                <button type="button" className={`${buttonClass} shrink-0`} onClick={calibrate}>คำนวณให้</button></span></label>
            <p className="mt-2 text-xs text-slate-600">คำนวณจากระดับน้ำขณะสำรวจ{draft.sensor_mode === "distance" ? " บวก" : " ลบ"}ค่าที่เซ็นเซอร์อ่านได้เวลาเดียวกัน</p>
          </div>
        </div>
      </div>

      <div className={cardClass}>
        <h3 className="text-base font-extrabold text-slate-800">จุดสำรวจ {draft.points.length} จุด</h3>
        <p className="mt-1 text-sm text-slate-600">เรียงจากฝั่งซ้ายไปขวา ใช้ระยะเท่ากันสองจุดได้เมื่อเป็นผนังตั้ง</p>
        <div className="mt-3 max-h-[560px] overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-white text-xs font-extrabold text-slate-600"><tr><th className="py-2 text-left">จุด</th><th className="px-1 text-right">ระยะ (ม.)</th><th className="px-1 text-right">ระดับ (ม.รทก.)</th><th><span className="sr-only">ลบ</span></th></tr></thead>
            <tbody>{draft.points.map((point, index) => <tr key={index} className={selected === index ? "bg-blue-50" : ""}>
              <td className="px-1 font-bold text-slate-600">{index + 1}</td>
              <td className="p-1"><PointInput label={`ระยะของจุดที่ ${index + 1}`} value={point.distance} onFocus={() => setSelected(index)} onCommit={value => editCell(index, "distance", value)} /></td>
              <td className="p-1"><PointInput label={`ระดับของจุดที่ ${index + 1}`} value={point.elevation} onFocus={() => setSelected(index)} onCommit={value => editCell(index, "elevation", value)} /></td>
              <td className="w-11 text-center"><button type="button" aria-label={`ลบจุดที่ ${index + 1}`} disabled={draft.points.length <= 2} className="grid size-10 place-items-center rounded-[6px] text-slate-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-40" onClick={() => deletePoint(index)}><Trash2 size={16} /></button></td>
            </tr>)}</tbody>
          </table>
        </div>
      </div>
    </div>}
  </section>;
}

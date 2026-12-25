"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { alertLabels, bedPoint, canalSpan, formatMetres, waterSection, type CrossPoint } from "@/lib/cross-section";

type Domain = { x0: number; x1: number; y0: number; y1: number };
export type AlertKind = "warning" | "critical";
export type ChartEditing = {
  selected: number | null;
  adding: boolean;
  onSelect: (index: number | null) => void;
  /** `start` is true for the first change of a drag or a key press, so it can be undone as one step. */
  onMove: (index: number, point: CrossPoint, start: boolean) => void;
  onAdd: (point: CrossPoint) => void;
  onDelete: (index: number) => void;
  onAlert: (kind: AlertKind, level: number) => void;
};

function ticks(from: number, to: number, count: number) {
  const rough = (to - from) / Math.max(1, count), power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map(factor => factor * power).find(candidate => candidate >= rough) ?? rough;
  const result: number[] = [];
  for (let index = Math.ceil(from / step); index * step <= to + step * 1e-6; index++) result.push(Number((index * step).toFixed(6)));
  return result;
}

const alertColors = { warning: { line: "#ca8a04", text: "#854d0e" }, critical: { line: "#dc2626", text: "#b91c1c" } };
const round = (value: number, step: number) => Number((Math.round(value / step) * step).toFixed(3));

export default function CrossSectionChart({ points, waterLevel, waterLabel, leftBank, rightBank, warning = null, critical = null, sensor, compact = false, editing }: {
  points: CrossPoint[]; waterLevel: number | null; waterLabel?: string;
  leftBank: number | null; rightBank: number | null;
  warning?: number | null; critical?: number | null;
  sensor?: CrossPoint | null; compact?: boolean; editing?: ChartEditing;
}) {
  const clipId = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(compact ? 320 : 800);
  // The scale stays still during a drag, otherwise the point runs away from the finger.
  const [drag, setDrag] = useState<{ index: number | AlertKind; domain: Domain; moved: boolean } | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  const isEditing = Boolean(editing);
  useEffect(() => {
    const view = box.current?.parentElement;
    if (isEditing) view?.scrollTo({ left: (view.scrollWidth - view.clientWidth) / 2 });
  }, [isEditing]);

  const height = compact ? 190 : Math.min(460, Math.max(280, Math.round(width * .48)));
  const margin = compact ? { left: 32, right: 8, top: 20, bottom: 22 } : { left: 48, right: 16, top: 30, bottom: 40 };
  const elevations = [...points.map(point => point.elevation), leftBank, rightBank, waterLevel, warning, critical, sensor?.elevation].filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  const low = Math.min(...elevations), high = Math.max(...elevations), rise = Math.max(high - low, 1);
  const start = points[0].distance, end = points[points.length - 1].distance, run = Math.max(end - start, 1);
  const sidePadding = editing ? run * .05 : 0;
  const bed = bedPoint(points)!;
  const water = waterLevel === null ? null : waterSection(points, waterLevel);
  // Small screens show the canal rather than the ground beyond it, unless the water is out there too.
  const span = !editing && width < 560 ? canalSpan(points) : null;
  let from = start - sidePadding, to = end + sidePadding;
  if (span) {
    const last = water ? water.polygon[water.polygon.length - 1].distance : span[1], room = (span[1] - span[0]) * .25;
    from = Math.max(start, Math.min(span[0], water?.polygon[0].distance ?? span[0], sensor?.distance ?? span[0]) - room);
    to = Math.min(end, Math.max(span[1], last, sensor?.distance ?? span[1]) + room);
  }
  const domain = drag?.domain ?? { x0: from, x1: to, y0: low - rise * .16, y1: high + rise * .1 };
  const plotWidth = width - margin.left - margin.right, plotHeight = height - margin.top - margin.bottom;
  const x = (value: number) => margin.left + (value - domain.x0) / (domain.x1 - domain.x0) * plotWidth;
  const y = (value: number) => margin.top + (domain.y1 - value) / (domain.y1 - domain.y0) * plotHeight;
  const line = (list: CrossPoint[]) => list.map((point, index) => `${index ? "L" : "M"}${x(point.distance).toFixed(1)},${y(point.elevation).toFixed(1)}`).join("");

  const bottom = height - margin.bottom;
  const ground = `${line(points)}L${x(end).toFixed(1)},${bottom}L${x(start).toFixed(1)},${bottom}Z`;
  const waterMiddle = water ? (water.polygon[0].distance + water.polygon[water.polygon.length - 1].distance) / 2 : 0;
  const exaggeration = (plotHeight / (domain.y1 - domain.y0)) / (plotWidth / (domain.x1 - domain.x0));

  const at = (event: PointerEvent): CrossPoint => {
    const frame = event.currentTarget.closest("svg")!.getBoundingClientRect();
    const px = (event.clientX - frame.left) * width / frame.width, py = (event.clientY - frame.top) * height / frame.height;
    return {
      distance: round(domain.x0 + (px - margin.left) / plotWidth * (domain.x1 - domain.x0), .1),
      elevation: round(domain.y1 - (py - margin.top) / plotHeight * (domain.y1 - domain.y0), .01),
    };
  };
  // A point may reach its neighbour's distance (vertical wall) but never pass it.
  const between = (index: number, point: CrossPoint): CrossPoint => ({
    distance: Math.min(points[index + 1]?.distance ?? Infinity, Math.max(points[index - 1]?.distance ?? -Infinity, point.distance)),
    elevation: point.elevation,
  });
  const onKey = (event: KeyboardEvent, index: number) => {
    if (!editing) return;
    if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); editing.onDelete(index); return; }
    const step = event.shiftKey ? 1 : .1;
    const change = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
    if (!change) return;
    event.preventDefault();
    const point = points[index];
    editing.onMove(index, between(index, { distance: round(point.distance + change[0], .001), elevation: round(point.elevation + change[1], .001) }), !event.repeat);
  };

  const alerts = ([["critical", critical], ["warning", warning]] as const).flatMap(([kind, level]) => level === null ? [] : [{ kind, level }]);
  // The two limits may meet but never cross, and stay above the bed.
  const alertAt = (kind: AlertKind, level: number) => round(kind === "warning"
    ? Math.max(bed.elevation + .01, Math.min(level, (critical ?? Infinity) - .01))
    : Math.max(bed.elevation + .01, (warning ?? -Infinity) + .01, level), .01);

  const text = compact ? 10 : 12;
  const short = width < 560;
  // Bank names sit at the edges and the water level in the middle, so the limits use the space between.
  const alertX = margin.left + plotWidth * (short ? .5 : editing ? .34 : .27);
  const alertY = (kind: AlertKind, level: number) => y(level) + (kind === "critical" ? -5 : text + 2);
  // Close together, each limit keeps its own half to grab, so neither covers the other.
  const alertsMeet = warning !== null && critical !== null && Math.abs(y(warning) - y(critical)) < 22;
  const handleX = { warning: margin.left + plotWidth * .44, critical: margin.left + plotWidth * .6 };
  const waterLabelHidden = short && water !== null && alerts.some(({ kind, level }) => Math.abs(alertY(kind, level) - (y(waterLevel!) - 8)) < text + 1);
  const halo = { paintOrder: "stroke", stroke: "#ffffff", strokeWidth: 3, strokeLinejoin: "round" } as const;
  const summary = `รูปตัดขวางลำคลอง กว้าง ${formatMetres(end - start, 1)} เมตร ท้องคลอง ${formatMetres(bed.elevation, 3)} เมตร รทก.${waterLevel !== null ? ` ${waterLabel ?? "ระดับน้ำ"} ${formatMetres(waterLevel, 3)} เมตร รทก.` : ""}${water ? ` น้ำลึก ${formatMetres(water.depth)} เมตร` : ""}${[...alerts].reverse().map(({ kind, level }) => ` ระดับ${alertLabels[kind]} ${formatMetres(level, 2)} เมตร รทก.`).join("")}`;

  // On a phone the drawing scrolls sideways while editing, so neighbouring points stay far enough apart to touch.
  return <div className={editing ? "overflow-x-auto" : undefined}><div ref={box} className={`w-full ${editing ? "min-w-[720px]" : "min-w-0"}`}>
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} role={editing ? "group" : "img"} aria-label={summary}
      className={`block select-none ${editing?.adding ? "cursor-crosshair" : ""}`} fontFamily="inherit" fontSize={text}
      onClick={event => {
        if (!editing || event.target !== event.currentTarget && (event.target as Element).closest("[data-point]")) return;
        if (editing.adding) editing.onAdd(at(event as unknown as PointerEvent)); else editing.onSelect(null);
      }}>
      <clipPath id={clipId}><rect x={margin.left} y={margin.top - 6} width={plotWidth} height={plotHeight + 6} /></clipPath>
      {ticks(domain.y0, domain.y1, compact ? 4 : 8).map(value => <g key={`y${value}`}>
        <line x1={margin.left} x2={width - margin.right} y1={y(value)} y2={y(value)} stroke="#e2e8f0" />
        <text x={margin.left - 6} y={y(value) + 4} textAnchor="end" fill="#64748b">{value.toLocaleString("th-TH")}</text>
      </g>)}
      {ticks(domain.x0, domain.x1, Math.max(3, Math.floor(plotWidth / (compact ? 50 : 70)))).map(value => <g key={`x${value}`}>
        <line x1={x(value)} x2={x(value)} y1={bottom} y2={bottom + 4} stroke="#94a3b8" />
        <text x={x(value)} y={bottom + 16} textAnchor="middle" fill="#64748b">{value.toLocaleString("th-TH")}</text>
      </g>)}
      {!compact && <>
        <text x={margin.left - 40} y={14} fill="#475569" fontWeight="700">ระดับ (ม.รทก.)</text>
        <text x={margin.left + plotWidth / 2} y={height - 5} textAnchor="middle" fill="#475569" fontWeight="700">ระยะจากฝั่งซ้ายไปฝั่งขวา (ม.)</text>
        <text x={width - margin.right} y={14} textAnchor="end" fill="#64748b" fontSize={11}>ขยายแนวตั้ง {exaggeration.toLocaleString("th-TH", { maximumFractionDigits: 1 })} เท่า</text>
      </>}

      <g clipPath={`url(#${clipId})`} pointerEvents="none">
        <path d={ground} fill="#d9c6a5" />
        {water && <path d={`${line(water.polygon)}Z`} fill="#38a3dd" fillOpacity=".72" />}
        <path d={line(points)} fill="none" stroke="#6f5636" strokeWidth={compact ? 2 : 2.5} strokeLinejoin="round" />
        {water && <line x1={x(water.polygon[0].distance)} x2={x(water.polygon[water.polygon.length - 1].distance)} y1={y(waterLevel!)} y2={y(waterLevel!)} stroke="#0b6fae" strokeWidth="2" />}
        {[leftBank, rightBank].map((bank, side) => bank !== null && <line key={side} y1={y(bank)} y2={y(bank)} stroke="#b45309" strokeWidth="1.5" strokeDasharray="6 4"
          x1={side ? x(bed.distance) : margin.left} x2={side ? width - margin.right : x(bed.distance)} />)}
        {alerts.map(({ kind, level }) => <line key={kind} x1={margin.left} x2={width - margin.right} y1={y(level)} y2={y(level)} stroke={alertColors[kind].line} strokeWidth="2" />)}
        {sensor && <>
          {waterLevel !== null && sensor.elevation > waterLevel && <line x1={x(sensor.distance)} x2={x(sensor.distance)} y1={y(sensor.elevation)} y2={y(Math.max(waterLevel, bed.elevation))} stroke="#334155" strokeDasharray="2 3" />}
          <rect x={x(sensor.distance) - 7} y={y(sensor.elevation) - 5} width="14" height="9" rx="2" fill="#0f172a" />
        </>}
      </g>

      <g pointerEvents="none" fontWeight="700">
        {leftBank !== null && <text x={margin.left + 4} y={y(leftBank) - 7} fill="#92400e" {...halo}>{short ? "ซ้าย" : "ตลิ่งซ้าย (L.B.)"} {formatMetres(leftBank, short ? 2 : 3)}</text>}
        {rightBank !== null && <text x={width - margin.right - 4} y={y(rightBank) - 7} textAnchor="end" fill="#92400e" {...halo}>{short ? "ขวา" : "ตลิ่งขวา (R.B.)"} {formatMetres(rightBank, short ? 2 : 3)}</text>}
        {sensor && !compact && <text x={x(sensor.distance)} y={y(sensor.elevation) - 10} textAnchor="middle" fill="#0f172a" {...halo}>เซ็นเซอร์ {formatMetres(sensor.elevation, 3)}</text>}
        {alerts.map(({ kind, level }) => <text key={kind} x={alertX} y={alertY(kind, level)} textAnchor="middle" fill={alertColors[kind].text} {...halo}>{alertLabels[kind]} {formatMetres(level)}</text>)}
        {water && !waterLabelHidden && <text x={x(waterMiddle)} y={y(waterLevel!) - 8} textAnchor="middle" fill="#075985" {...halo}>▽ {waterLabel ?? "ระดับน้ำ"} {formatMetres(waterLevel!, compact ? 2 : 3)}</text>}
        <text x={x(bed.distance)} y={y(bed.elevation) + (compact ? 14 : 20)} textAnchor="middle" fill="#4a3820">ท้องคลอง {formatMetres(bed.elevation, compact ? 2 : 3)}</text>
      </g>

      {editing && !editing.adding && alerts.map(({ kind, level }) => <g key={kind} data-point tabIndex={0} role="slider" aria-orientation="vertical"
        aria-label={`เส้นระดับ${alertLabels[kind]}`} aria-valuenow={level} aria-valuemin={bed.elevation} aria-valuemax={Number(domain.y1.toFixed(2))} aria-valuetext={`${formatMetres(level)} เมตร รทก.`}
        className="cursor-ns-resize outline-none [&:focus-visible>rect]:stroke-[#0f172a]" style={{ touchAction: "none" }}
        onKeyDown={event => {
          const step = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
          if (!step) return;
          event.preventDefault();
          editing.onAlert(kind, alertAt(kind, level + step * (event.shiftKey ? .1 : .01)));
        }}
        onPointerDown={event => {
          if (event.button) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          editing.onSelect(null); setDrag({ index: kind, domain, moved: false });
        }}
        onPointerMove={event => {
          if (drag?.index !== kind) return;
          const next = alertAt(kind, at(event).elevation);
          if (next !== level) editing.onAlert(kind, next);
        }}
        onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
        <line x1={alertsMeet && kind === "critical" ? margin.left + plotWidth / 2 : margin.left} x2={alertsMeet && kind === "warning" ? margin.left + plotWidth / 2 : width - margin.right} y1={y(level)} y2={y(level)} stroke="transparent" strokeWidth="22" />
        <rect x={handleX[kind] - 13} y={y(level) - 7} width="26" height="14" rx="7" fill="#ffffff" stroke={alertColors[kind].line} strokeWidth="2.5" />
        <path d={`M${handleX[kind] - 5},${y(level) - 2}h10m-10,4h10`} stroke={alertColors[kind].line} strokeWidth="1.5" />
      </g>)}

      {editing && points.map((point, index) => <g key={index} data-point tabIndex={0} role="button"
        aria-label={`จุดที่ ${index + 1} ระยะ ${point.distance} เมตร ระดับ ${point.elevation} เมตร ใช้ปุ่มลูกศรเพื่อขยับ`} aria-pressed={editing.selected === index}
        className="cursor-grab outline-none [&:focus-visible>circle:last-child]:stroke-[#0f172a]" style={{ touchAction: "none" }}
        onFocus={() => editing.onSelect(index)} onKeyDown={event => onKey(event, index)}
        onPointerDown={event => {
          if (event.button) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          editing.onSelect(index); setDrag({ index, domain, moved: false });
        }}
        onPointerMove={event => {
          if (drag?.index !== index) return;
          const next = between(index, at(event));
          if (next.distance === point.distance && next.elevation === point.elevation) return;
          editing.onMove(index, next, !drag.moved);
          if (!drag.moved) setDrag({ ...drag, moved: true });
        }}
        onPointerUp={() => setDrag(null)} onPointerCancel={() => setDrag(null)}>
        <circle cx={x(point.distance)} cy={y(point.elevation)} r="14" fill="transparent" />
        <circle cx={x(point.distance)} cy={y(point.elevation)} r={editing.selected === index ? 7 : 5} fill={editing.selected === index ? "#0879df" : "#ffffff"} stroke="#0879df" strokeWidth="2.5" />
      </g>)}
    </svg>
  </div></div>;
}

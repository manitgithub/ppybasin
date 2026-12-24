"use client";

import RoadClosureLayer from "@/components/public/RoadClosureLayer";
import CitizenReportLayer from "@/components/public/CitizenReportLayer";

import L from "leaflet";
import { BASIN_MARKER_HTML } from "@/lib/basin-map-symbols";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, GeoJSON, MapContainer, Marker, Pane, Popup, ScaleControl, TileLayer, useMap, ZoomControl } from "react-leaflet";
import type { RainStation, WaterLevelStation } from "@/lib/situation/adapters";
import type { RegisteredRainStation } from "@/lib/rain-stations";
import type { RainMethod, RainSurfaceStatus } from "@/lib/rain-interpolation";
import RainSurfaceLayer from "@/components/public/RainSurfaceLayer";
import { isCurrentStationObservation } from "@/lib/public-situation";
import type { RadarOverlay } from "@/lib/rainviewer";
import type { PublicAlert } from "@/components/public/PublicDashboard";
import type { SensorDevice, ShelterRecord } from "@/components/dashboard/types";
import CctvMapMarkers from "@/components/public/CctvMapMarkers";
import GisMapLayers from "@/components/public/GisMapLayers";
import type { GisLayerStatus } from "@/lib/gis-layers";
import NearbyShelterRoute from "@/components/public/NearbyShelterRoute";
import { isBasinMapShelter } from "@/lib/shelter-map";
import { basinOutsideMask, combineBasinBoundaries, type BasinBoundary } from "@/lib/basin-boundaries";
import type { FeatureCollection, LineString } from "geojson";
import styles from "./BasinMap.module.css";
import StationCatalogMarkers, { StationCatalogFocus, StationCatalogPopup } from "./public/StationCatalogMarkers";
import type { CatalogStation, FocusedStation, StationCategory } from "@/lib/station-catalog";
import MapDetailsCard, { mapCoordinates, mapDetailsPopupOptions, type MapDetailMetric } from "./public/MapDetailsCard";
import StationCrossSection from "./public/StationCrossSection";
import StationWaterHistory from "./public/StationWaterHistory";

type WaterwayData = {
  waterways: Array<{ id: number; type: string; name: string; points: [number, number][] }>;
};

const center: [number, number] = [7.807, 100.025];
const paPhayomBounds: [[number, number], [number, number]] = [
  [7.72, 99.82],
  [7.89, 100.23],
];

type Located<T> = { record: T; position: [number, number] };
type DatabaseLayer<T> = { points: Located<T>[]; loading: boolean; error: boolean; skipped: number };

function positionAt(lat: unknown, lng: unknown): [number, number] | null {
  const parse = (value: unknown) => typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  const latitude = parse(lat);
  const longitude = parse(lng);
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? [latitude, longitude] : null;
}

function sensorStationIcon(station: SensorDevice, now: number) {
  const raw = station.latest_reading?.water_level;
  const level = raw === null || raw === undefined || typeof raw === "string" && !raw.trim() ? NaN : Number(raw);
  const available = Number.isFinite(level);
  const current = isCurrentStationObservation(station.latest_reading?.recorded_at, now);
  const value = available ? level.toLocaleString("th-TH", { maximumFractionDigits: 2 }) : "—";
  return L.divIcon({
    className: `basin-sensor-marker ${styles.rainMarker} ${!available || !current ? `${styles.muted} ${styles.emptyStation}` : ""}`,
    html: `<span class="${styles.symbol}">${BASIN_MARKER_HTML.stations}</span>${available && current ? `<span class="${styles.value}">${value}<small> ม.</small></span>` : ""}`,
    iconSize: [72, 50], iconAnchor: [36, 16], popupAnchor: [0, -18],
  });
}

function sensorMetrics(station: SensorDevice): MapDetailMetric[] {
  const reading = station.latest_reading;
  if (!reading) return [{ label: "ข้อมูลตรวจวัดล่าสุด", value: null }];
  const numeric = (value: string | number | null | undefined) => value === null || value === undefined || value === "" ? null : Number(value);
  return [
    { label: "ระดับน้ำ", value: numeric(reading.water_level), unit: "ม." },
    { label: "ปริมาณฝนที่อุปกรณ์รายงาน", value: numeric(reading.rainfall), unit: "มม." },
    { label: "อุณหภูมิ", value: numeric(reading.temperature), unit: "°C" },
    { label: "ความชื้น", value: numeric(reading.humidity), unit: "%" },
    { label: "ความเร็วลม", value: numeric(reading.wind_speed), unit: "ม./วินาที" },
    { label: "ทิศทางลม", value: reading.direction },
  ].map(metric => ({ ...metric, observedAt: reading.recorded_at }));
}
function rainStationIcon(rainfallMm: number | null, recent: boolean) {
  const available = rainfallMm !== null && Number.isFinite(rainfallMm) && rainfallMm >= 0;
  // Only a formatted finite number enters this static HTML; never source-provided text.
  const value = available ? rainfallMm.toLocaleString("th-TH", { maximumFractionDigits: 1 }) : "—";
  return L.divIcon({
    className: `basin-rain-marker ${styles.rainMarker} ${!available || !recent ? styles.muted : ""}`,
    html: `<span class="${styles.symbol}">${BASIN_MARKER_HTML.rain}</span>${available && recent ? `<span class="${styles.value}">${value}<small> มม.</small></span>` : ""}`,
    iconSize: [72, 50], iconAnchor: [36, 16], popupAnchor: [0, -18],
  });
}
const shelterIcon = L.divIcon({
  className: "",
  html: BASIN_MARKER_HTML.shelters,
  iconSize: [32, 32], iconAnchor: [16, 16], popupAnchor: [0, -18],
});

function layerMessage<T>(label: string, layer: DatabaseLayer<T>) {
  if (layer.loading) return `กำลังโหลด${label}จากฐานข้อมูล…`;
  if (layer.error) return `โหลด${label}จากฐานข้อมูลไม่ได้ กรุณาโหลดหน้าใหม่`;
  return `${label}: ${layer.points.length} จุด${layer.skipped ? ` · ไม่แสดง ${layer.skipped} รายการที่ไม่มีพิกัดถูกต้อง` : ""}`;
}

function BoundsUpdater({ boundary, navigating, revision }: { boundary: BasinBoundary | null; navigating: boolean; revision: number }) {
  const map = useMap();

  useEffect(() => {
    const fit = () => {
      map.invalidateSize();
      if (navigating) return;
      map.fitBounds(boundary ? L.geoJSON(boundary).getBounds() : paPhayomBounds, {
        animate: false,
        padding: [32, 32],
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map, boundary, navigating, revision]);

  return null;
}

function BasinMap({ showWaterways = true, showStations = true, showShelters = true, showBoundary = true, showThaNaeBoundary = false, boundaryViewRevision = 0, showAlerts = true, alerts = [], nearby = false, nearbyPanelContainer, rainStations = [], waterLevels = [], showRain = false, showWaterLevels = false, now = 0, radar = null, onRadarTileError, showCctv = false, focusedCctv = null, gisSelected = [], onGisStatus, rainSurface = null, onRainSurfaceStatus, stationCatalog, stationCategory = "all", focusedStation }: {
  stationCatalog?: CatalogStation[]; stationCategory?: StationCategory; focusedStation?: FocusedStation | null;
  rainSurface?: { method: RainMethod; opacity: number } | null; onRainSurfaceStatus?: (status: RainSurfaceStatus) => void;
  showThaNaeBoundary?: boolean; boundaryViewRevision?: number;
  gisSelected?: readonly string[]; onGisStatus?: (id: string, status: GisLayerStatus) => void;
  focusedCctv?: { code: string; revision: number } | null;
  showCctv?: boolean;
  radar?: RadarOverlay | null; onRadarTileError?: (path: string) => void;
  rainStations?: (RainStation | RegisteredRainStation)[]; waterLevels?: WaterLevelStation[]; showRain?: boolean; showWaterLevels?: boolean; now?: number;
  nearbyPanelContainer?: HTMLElement | null;
  nearby?: boolean; showWaterways?: boolean; showStations?: boolean; showShelters?: boolean; showBoundary?: boolean; showAlerts?: boolean; alerts?: PublicAlert[];
}) {
  const catalogMarkers = useRef(new Map<string, L.Marker>());
  const [boundary, setBoundary] = useState<BasinBoundary | null>(null);
  const [boundaryError, setBoundaryError] = useState(false);
  const [thaNaeBoundary, setThaNaeBoundary] = useState<BasinBoundary | null>(null);
  const [thaNaeBoundaryError, setThaNaeBoundaryError] = useState(false);
  const [waterways, setWaterways] = useState<WaterwayData | null>(null);
  const [waterwaysError, setWaterwaysError] = useState(false);
  const [stations, setStations] = useState<DatabaseLayer<SensorDevice>>({ points: [], loading: true, error: false, skipped: 0 });
  const refreshStations = useRef<() => void>(() => {});
  const [openSensorId, setOpenSensorId] = useState<string | null>(null);
  const [shelters, setShelters] = useState<DatabaseLayer<ShelterRecord>>({ points: [], loading: true, error: false, skipped: 0 });

  useEffect(() => {
    const controller = new AbortController();
    async function load<T>(url: string, key: string, locate: (record: T) => [number, number] | null, update: (layer: DatabaseLayer<T>) => void, include: (record: T) => boolean = () => true) {
      try {
        const response = await fetch(url, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]), cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const payload = await response.json();
        if (!payload.ok || !Array.isArray(payload[key])) throw new Error("Invalid database response");
        const records: T[] = payload[key].filter(include);
        const points = records.flatMap((record) => {
          const position = locate(record);
          return position ? [{ record, position }] : [];
        });
        if (!controller.signal.aborted) update({ points, loading: false, error: false, skipped: records.length - points.length });
      } catch {
        if (!controller.signal.aborted) update({ points: [], loading: false, error: true, skipped: 0 });
      }
    }
    let refreshing = false;
    const refresh = async () => {
      if (refreshing || controller.signal.aborted) return;
      refreshing = true;
      try {
        await load<SensorDevice>("/api/sensor/devices", "devices", (record) => positionAt(record.latitude, record.longitude), layer => {
          setStations(previous => layer.error ? { ...previous, loading: false, error: true } : layer);
        });
      } finally { refreshing = false; }
    };
    refreshStations.current = () => { void refresh(); };
    void refresh();
    const interval = window.setInterval(() => { void refresh(); }, 30000);
    void load<ShelterRecord>("/api/shelters", "shelters", (record) => positionAt(record.lat, record.lng), setShelters, isBasinMapShelter);
    return () => { controller.abort(); window.clearInterval(interval); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/terrain/pa-phayom-waterways.json", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Waterways unavailable");
        const result: WaterwayData = await response.json();
        if (!Array.isArray(result.waterways) || !result.waterways.length) throw new Error("Waterways missing");
        setWaterways(result);
      })
      .catch(() => { if (!controller.signal.aborted) setWaterwaysError(true); });
    return () => controller.abort();
  }, []);

  const waterwayLines = useMemo<FeatureCollection<LineString>>(() => ({
    type: "FeatureCollection",
    features: (waterways?.waterways ?? []).map((waterway) => ({
      type: "Feature",
      id: waterway.id,
      properties: { name: waterway.name, main: waterway.type === "river" || waterway.type === "canal" },
      geometry: { type: "LineString", coordinates: waterway.points },
    })),
  }), [waterways]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/boundaries/pa-phayom-basin.geojson", { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Boundary unavailable");
        const result: BasinBoundary = await response.json();
        if (!result.features?.length) throw new Error("Boundary missing");
        setBoundary(result);
      })
      .catch(() => { if (!controller.signal.aborted) setBoundaryError(true); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!showThaNaeBoundary) return;
    if (thaNaeBoundary) { onGisStatus?.("thanae_basin", "ready"); return; }
    const controller = new AbortController();
    onGisStatus?.("thanae_basin", "loading");
    fetch("/gis/thanae_basin.geojson", { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      .then(async response => {
        if (!response.ok) throw new Error("Tha Nae boundary unavailable");
        const result: BasinBoundary = await response.json();
        if (result.type !== "FeatureCollection" || !result.features?.length || result.features.some(feature => !["Polygon", "MultiPolygon"].includes(feature.geometry?.type))) throw new Error("Invalid basin boundary");
        if (controller.signal.aborted) return;
        setThaNaeBoundary(result); setThaNaeBoundaryError(false); onGisStatus?.("thanae_basin", "ready");
      }).catch(() => { if (!controller.signal.aborted) { setThaNaeBoundaryError(true); onGisStatus?.("thanae_basin", "error"); } });
    return () => controller.abort();
  }, [showThaNaeBoundary, thaNaeBoundary, onGisStatus]);

  const selectedBoundary = useMemo(() => combineBasinBoundaries([
    ...(showBoundary && boundary ? [boundary] : []),
    ...(showThaNaeBoundary && thaNaeBoundary ? [thaNaeBoundary] : []),
  ]), [boundary, thaNaeBoundary, showBoundary, showThaNaeBoundary]);
  const outsideMask = useMemo(() => basinOutsideMask(selectedBoundary), [selectedBoundary]);
  const rainIcons = useMemo(() => rainStations.map(station => rainStationIcon(station.rainfallMm, isCurrentStationObservation(station.observedAt, now))), [rainStations, now]);
  const sensorIcons = useMemo(() => new Map(stations.points.map(({ record }) => [record.device_id, sensorStationIcon(record, now)])), [stations.points, now]);
  return (
    <>
    {showBoundary && boundaryError && <p role="status" className="absolute right-3 top-16 z-10 max-w-[240px] rounded bg-white p-3 text-xs text-slate-700">โหลดขอบเขตลุ่มน้ำป่าพะยอมไม่ได้ กรุณาโหลดหน้าใหม่</p>}
    {showThaNaeBoundary && !thaNaeBoundary && <p role="status" className="absolute right-3 top-28 z-10 max-w-[240px] rounded bg-white p-3 text-xs text-slate-700">{thaNaeBoundaryError ? "โหลดขอบเขตลุ่มน้ำคลองท่าแนะไม่ได้ ปิดแล้วเปิดชั้นข้อมูลเพื่อลองใหม่" : "กำลังโหลดขอบเขตลุ่มน้ำคลองท่าแนะ…"}</p>}
    {(showWaterways || showStations || showShelters) && <div role="status" className="pointer-events-none absolute bottom-20 right-3 z-10 max-w-[240px] space-y-1 rounded bg-white px-3 py-2 text-xs text-slate-700">
      {showWaterways && <p>{waterwaysError ? "โหลดเส้นทางน้ำไม่ได้ กรุณาโหลดหน้าใหม่" : waterways ? "ทางน้ำ: OpenStreetMap contributors" : "กำลังโหลดเส้นทางน้ำ…"}</p>}
      {showStations && stationCategory === "all" && <p>{layerMessage("สถานีตรวจวัด", stations)}</p>}
      {showShelters && <p>{layerMessage("ศูนย์อพยพ", shelters)}</p>}
    </div>}
    <MapContainer
      center={center}
      zoom={13}
      minZoom={9}
      maxZoom={16}
      zoomSnap={0.25}
      zoomControl={false}
      scrollWheelZoom
      className="z-0"
    >
      <TileLayer
        attribution='Tiles &copy; Esri &mdash; Sources: Esri, HERE, Garmin, Intermap, increment P Corp., GEBCO, USGS, FAO, NPS, NRCAN, GeoBase, IGN, Kadaster NL, Ordnance Survey, Esri Japan, METI, Esri China (Hong Kong), &copy; OpenStreetMap contributors, GIS User Community'
        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"
      />

      <GisMapLayers selected={gisSelected} onStatus={onGisStatus} />

      {radar && <Pane name="rainviewer-radar" style={{ zIndex: 350, pointerEvents: "none" }}>
        <TileLayer
          key={radar.key}
          url={radar.url}
          attribution='Weather data by <a href="https://www.rainviewer.com/" target="_blank" rel="noopener noreferrer">RainViewer</a>'
          opacity={radar.opacity}
          tileSize={256}
          maxNativeZoom={7}
          maxZoom={16}
          minZoom={0}
          keepBuffer={0}
          updateWhenIdle
          eventHandlers={{ tileerror: () => onRadarTileError?.(radar.path) }}
        />
      </Pane>}

      {rainSurface && <RainSurfaceLayer stations={rainStations} boundary={selectedBoundary} method={rainSurface.method} opacity={rainSurface.opacity} now={now} onStatus={onRainSurfaceStatus} />}

      {outsideMask && <GeoJSON key={`mask-${showBoundary}-${showThaNaeBoundary}-${!!boundary}-${!!thaNaeBoundary}`} data={outsideMask} interactive={false} style={{ stroke: false, fillColor: "#203746", fillOpacity: .35, fillRule: "evenodd" }} />}
      {showBoundary && boundary && <BasinOutline boundary={boundary} color="#128b87" />}
      {showThaNaeBoundary && thaNaeBoundary && <BasinOutline boundary={thaNaeBoundary} color="#a35f9f" />}

      {showWaterways && waterways && <>
        <GeoJSON data={waterwayLines} interactive={false} style={(feature) => ({ color: "#ffffff", weight: feature?.properties?.main ? 7 : 4.5, opacity: .9, lineCap: "round", lineJoin: "round" })} />
        <GeoJSON data={waterwayLines} style={(feature) => ({ color: feature?.properties?.main ? "#006bb6" : "#149fda", weight: feature?.properties?.main ? 4 : 2.5, opacity: 1, lineCap: "round", lineJoin: "round" })}
          onEachFeature={(feature, layer) => {
            // Use textContent so names from the source cannot become HTML.
            const label = document.createElement("span");
            label.textContent = feature.properties?.name || (feature.properties?.main ? "แม่น้ำ / คลอง" : "ลำธาร / ทางน้ำย่อย");
            layer.bindTooltip(label, { sticky: true });
          }}
        />
      </>}

      {showStations && stationCategory === "all" && stations.points.map(({ record: station, position }) => {
        const current = isCurrentStationObservation(station.latest_reading?.recorded_at, now);
        const markerTitle = `สถานีตรวจวัด ${station.name ?? station.device_id} · ${!station.latest_reading ? "ยังไม่มีข้อมูล" : current ? "มีข้อมูลตรวจวัด" : "ข้อมูลเก่ากว่า 2 ชั่วโมงหรือเวลาไม่พร้อม"}`;
        return <Marker key={station.device_id} position={position} icon={sensorIcons.get(station.device_id)} title={markerTitle} ref={marker => { const element = marker?.getElement(); if (element) element.title = markerTitle; }} eventHandlers={{ popupopen: () => { setOpenSensorId(station.device_id); refreshStations.current(); }, popupclose: () => setOpenSensorId(current => current === station.device_id ? null : current) }}>
          <Popup {...mapDetailsPopupOptions}>
            <MapDetailsCard code={station.device_id} title={station.name || station.device_id} area={station.location_name} now={now} tags={["สถานีตรวจวัด"]}
              metrics={sensorMetrics(station)}
              note={stations.error ? "อัปเดตข้อมูลไม่สำเร็จ กำลังแสดงข้อมูลที่โหลดได้ครั้งก่อน" : undefined}
              metadata={[{ label: "สถานะอุปกรณ์", value: { active: "ใช้งาน", inactive: "หยุดใช้งาน", maintenance: "บำรุงรักษา" }[station.status] ?? station.status }, { label: "พิกัด", value: mapCoordinates(...position) }]}
              sources={[{ label: "ทะเบียนสถานีตรวจวัดในฐานข้อมูล", url: "/api/sensor/devices" }]}>
              {openSensorId === station.device_id && <StationCrossSection key={`section:${station.device_id}:${station.latest_reading?.recorded_at ?? ""}`} deviceId={station.device_id} now={now} />}
              {openSensorId === station.device_id && <StationWaterHistory key={`${station.device_id}:${station.latest_reading?.recorded_at ?? ""}`} deviceId={station.device_id} />}
            </MapDetailsCard>
          </Popup>
        </Marker>;
      })}
      {showRain && (stationCategory === "all" || stationCategory === "rain") && rainStations.map((station, index) => {
        if (stationCategory === "all" && stationCatalog?.some(row => row.code === station.id && row.reservoir)) return null;
        const position = positionAt(station.lat, station.lng);
        const hasRain = station.rainfallMm !== null;
        const title = `${"code" in station ? `${station.code} · ` : ""}${station.name}`;
        const markerLabel = `ฝนสะสม ${station.accumulationHours ?? 24} ชั่วโมง · ${title} · ${hasRain ? `${station.rainfallMm} มม.${!isCurrentStationObservation(station.observedAt, now) ? " · ข้อมูลเก่ากว่า 2 ชั่วโมงหรือเวลาไม่พร้อม" : ""}` : "ไม่มีข้อมูล"}`;
        return position && <Marker key={`rain-${station.id}`} position={position} icon={rainIcons[index]} title={markerLabel} alt={markerLabel} ref={marker => { if (marker) catalogMarkers.current.set(station.id, marker); else catalogMarkers.current.delete(station.id); }}>
          <Popup {...mapDetailsPopupOptions}>{stationCatalog?.find(row => row.code === station.id) ? <StationCatalogPopup station={stationCatalog.find(row => row.code === station.id)!} now={now} /> : <MapDetailsCard
            code={station.id} title={station.name} area={"area" in station ? station.area : station.district} tags={["น้ำฝน"]} now={now}
            metrics={[{ label: `ฝนสะสม ${station.accumulationHours ?? 24} ชั่วโมง`, value: station.rainfallMm, unit: "มม.", observedAt: station.observedAt }]}
            metadata={[{ label: "หน่วยงาน", value: station.agency }, { label: "พิกัด", value: mapCoordinates(...position) }]}
            sources={[{ label: station.agency, url: station.sourceUrl ?? "https://www.thaiwater.net/" }]} />}</Popup>
        </Marker>;
      })}
      {!stationCatalog && showWaterLevels && waterLevels.map((station) => {
        const position = positionAt(station.lat, station.lng);
        const current = isCurrentStationObservation(station.observedAt, now) && Number.isFinite(station.waterLevelMsl ?? station.waterLevelM);
        return position && <CircleMarker key={`water-${station.id}`} center={position} radius={7} pathOptions={{ color: current ? "#464ba5" : "#637a89", fillColor: current ? "#d6d8fa" : "#c1cdd4", fillOpacity: .9, weight: 2 }}>
          <Popup {...mapDetailsPopupOptions}><MapDetailsCard code={station.code ?? station.id} title={station.name} area={station.river} tags={["ระดับน้ำ"]} now={now}
            metrics={[{ label: "ระดับน้ำ", value: station.waterLevelMsl ?? station.waterLevelM, unit: station.waterLevelMsl !== null ? "ม.รทก." : "ม.", observedAt: station.observedAt }]}
            metadata={[{ label: "หน่วยงาน", value: station.agency }, { label: "พิกัด", value: mapCoordinates(...position) }]}
            sources={[{ label: "ThaiWater / สสน. · ระดับน้ำ", url: "https://www.thaiwater.net/" }]} /></Popup>
        </CircleMarker>;
      })}

      {stationCatalog && <StationCatalogMarkers stations={stationCatalog} category={stationCategory} showRain={showRain} showWaterLevels={showWaterLevels} now={now} markers={catalogMarkers} />}
      <StationCatalogFocus station={focusedStation} markers={catalogMarkers} />

      {showShelters && shelters.points.map(({ record: shelter, position }) => (
        <Marker key={shelter.id} position={position} icon={shelterIcon} title={`ศูนย์อพยพ ${shelter.name}`}>
          <Popup {...mapDetailsPopupOptions}>
            <MapDetailsCard code={shelter.code} title={shelter.name} tags={["ศูนย์พักพิง"]} now={now}
              metrics={[{ label: "สถานะศูนย์", value: { open: "เปิดใช้งาน", full: "เต็ม", closed: "ปิด", standby: "เตรียมพร้อม" }[shelter.status] ?? shelter.status }, { label: "ความจุตามทะเบียน", value: shelter.capacity, unit: "คน" }]}
              metadata={[{ label: "พิกัด", value: mapCoordinates(...position) }]}
              sources={[{ label: "ทะเบียนศูนย์พักพิง", url: "/api/shelters" }]} />
          </Popup>
        </Marker>
      ))}

      {showAlerts && alerts.filter((alert) => Number.isFinite(alert.latitude) && Number.isFinite(alert.longitude) && Math.abs(alert.latitude) <= 90 && Math.abs(alert.longitude) <= 180).map((alert) => (
        <CircleMarker key={alert.id} center={[alert.latitude, alert.longitude]} radius={12} pathOptions={{ color: alert.severity === "critical" ? "#b82828" : "#ac7415", fillOpacity: 0.3 }}>
          <Popup {...mapDetailsPopupOptions}><MapDetailsCard title={alert.title} area={alert.areaName} tags={["ประกาศที่ยืนยันแล้ว"]} now={now} metrics={[]} note={alert.message} metadata={[{ label: "พิกัด", value: mapCoordinates(alert.latitude, alert.longitude) }]} sources={[{ label: "ประกาศที่เจ้าหน้าที่อนุมัติ", url: "/api/flood-alerts?public=1" }]} /></Popup>
        </CircleMarker>
      ))}
      {showCctv && <CctvMapMarkers focused={focusedCctv} />}
      <ZoomControl position="bottomright" />
      <RoadClosureLayer />
      <CitizenReportLayer />
      <ScaleControl position="bottomleft" imperial={false} />
      <BoundsUpdater boundary={selectedBoundary} navigating={nearby} revision={boundaryViewRevision} />
      {nearby && <NearbyShelterRoute panelContainer={nearbyPanelContainer} shelters={shelters.points.map(({ record }) => record)} loading={shelters.loading} error={shelters.error} />}
    </MapContainer>
    </>
  );
}

function BasinOutline({ boundary, color }: { boundary: BasinBoundary; color: string }) {
  return <>
    <GeoJSON data={boundary} interactive={false} style={{ color: "#f9fdff", weight: 5, opacity: .8, fill: false }} />
    <GeoJSON data={boundary} interactive={false} style={{ color, weight: 2, dashArray: "6 4", opacity: 1, fillColor: color, fillOpacity: .06 }} />
  </>;
}

export default memo(BasinMap);

import { readFileSync } from "node:fs";

type Position = [number, number];
type Ring = Position[];
type PolygonCoordinates = Ring[];
type TambonFeature = {
  properties: { TAMBON_T: string; District_T: string };
  geometry: { type: "Polygon" | "MultiPolygon"; coordinates: PolygonCoordinates | PolygonCoordinates[] };
};

let features: TambonFeature[] | null = null;

function loadFeatures() {
  if (!features) {
    const file = `${process.cwd()}/public/gis/subdistricts.geojson`;
    features = (JSON.parse(readFileSync(file, "utf8")) as { features: TambonFeature[] }).features;
  }
  return features;
}

function inRing(lng: number, lat: number, ring: Ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inPolygon(lng: number, lat: number, polygon: PolygonCoordinates) {
  return inRing(lng, lat, polygon[0]) && !polygon.slice(1).some((hole) => inRing(lng, lat, hole));
}

export function findTambon(lat: number | null | undefined, lng: number | null | undefined): { tambon: string; district: string } | null {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  for (const feature of loadFeatures()) {
    const polygons = feature.geometry.type === "Polygon" ? [feature.geometry.coordinates as PolygonCoordinates] : feature.geometry.coordinates as PolygonCoordinates[];
    if (polygons.some((polygon) => inPolygon(lng, lat, polygon))) {
      return { tambon: feature.properties.TAMBON_T, district: feature.properties.District_T };
    }
  }
  return null;
}

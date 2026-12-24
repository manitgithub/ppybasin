import type { LucideIcon } from "lucide-react";
import type { AppUser } from "@/lib/auth";

export type ViewId =
  | "reports"
  | "dashboard"
  | "tracking"
  | "basin-forecast"
  | "water"
  | "forecast"
  | "drought"
  | "risk"
  | "evacuation-map"
  | "shelters"
  | "sensor-devices"
  | "cross-section"
  | "village-basics"
  | "shelter-data"
  | "announcements"
  | "users"
  | "sensors"
  | "settings";

export type NavItem = {
  id: ViewId;
  label: string;
  icon: LucideIcon;
  children?: NavItem[];
};

export type DashboardPermission = AppUser["permissions"][number];

export type SensorReading = {
  id: string;
  device_id: string;
  device_name: string | null;
  location_name: string | null;
  temperature: string | number;
  humidity: string | number;
  wind_speed: string | number;
  direction: string | null;
  rainfall: string | number | null;
  water_level: string | number | null;
  batteryVoltage: string | number;
  switchingVoltage: string | number | null;
  recorded_at: string;
  received_at: string;
  raw_payload: Record<string, unknown> | null;
};

export type SensorDevice = {
  device_id: string;
  name: string | null;
  location_name: string | null;
  latitude: string | number | null;
  longitude: string | number | null;
  status: "active" | "inactive" | "maintenance";
  last_seen_at: string | null;
  last_battery: string | number | null;
  updated_at: string;
  readings_count: number;
  hidden_from_map?: boolean;
  latest_reading?: Pick<SensorReading, "recorded_at" | "temperature" | "humidity" | "wind_speed" | "direction" | "rainfall" | "water_level" | "batteryVoltage" | "switchingVoltage"> | null;
};

export type SensorDeviceForm = {
  device_id: string;
  name: string;
  location_name: string;
  latitude: string;
  longitude: string;
  status: "active" | "inactive" | "maintenance";
};

export type VillageRiskStatus = "normal" | "watch" | "high";

export type Village = {
  id: string;
  code: string | null;
  name: string;
  tambon: string;
  households: number;
  population: number;
  risk_status: VillageRiskStatus;
  primary_shelter: string | null;
  updated_at: string;
};

export type VillageForm = {
  id?: string;
  code: string;
  name: string;
  tambon: string;
  households: string;
  population: string;
  risk_status: VillageRiskStatus;
  primary_shelter: string;
};

export type ShelterStatus = "open" | "full" | "closed" | "standby";

export type ShelterRecord = {
  id: string;
  code: string | null;
  name: string;
  capacity: number;
  status: ShelterStatus;
  lat: number;
  lng: number;
  updated_at: string;
  source_file?: string | null;
};

export type ShelterForm = {
  id?: string;
  code: string;
  name: string;
  capacity: string;
  status: ShelterStatus;
  lat: string;
  lng: string;
};

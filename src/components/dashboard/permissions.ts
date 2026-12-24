import type { AppUser } from "@/lib/auth";
import type { ViewId } from "@/components/dashboard/types";

const viewPermissions: Record<ViewId, string[]> = {
  reports: ["reports:manage", "reports:create", "reports:claim", "roads:manage"],
  dashboard: ["dashboard:view"],
  tracking: ["dashboard:view"],
  "basin-forecast": ["dashboard:view"],
  water: ["dashboard:view"],
  drought: ["dashboard:view"],
  forecast: ["alerts:manage"],
  risk: ["dashboard:view"],
  "evacuation-map": ["dashboard:view"],
  shelters: ["dashboard:view"],
  "sensor-devices": ["sensors:manage"],
  "cross-section": ["dashboard:view"],
  "village-basics": ["sensors:manage"],
  "shelter-data": ["sensors:manage"],
  announcements: ["sensors:manage"],
  users: ["users:manage"],
  sensors: ["dashboard:view"],
  settings: ["users:manage"],
};

export function canAccessView(user: AppUser, view: ViewId) {
  if (user.role === "admin" || (user.role === "volunteer" && (view === "reports" || view === "dashboard"))) return true;

  const required = viewPermissions[view];
  return required.length === 0 || required.some((permission) => user.permissions.includes(permission));
}

export function firstAllowedView(user: AppUser, views: ViewId[]) {
  return views.find((view) => canAccessView(user, view)) ?? "dashboard";
}

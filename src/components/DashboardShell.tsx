"use client";

import dynamic from "next/dynamic";
import { ChevronDown, CircleUser, Clock3, LogOut, Menu, Waves } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AppUser } from "@/lib/auth";
import type { DashboardPayload } from "@/lib/dashboard-data";
import { navItems } from "@/components/dashboard/nav";
import { canAccessView, firstAllowedView } from "@/components/dashboard/permissions";
import type { ViewId } from "@/components/dashboard/types";
import { roleLabel } from "@/components/dashboard/utils";
import AccessDeniedView from "@/components/dashboard/views/AccessDeniedView";
import DashboardHome from "@/components/dashboard/views/DashboardHome";
import PublicDashboard from "@/components/public/PublicDashboard";
import reportStyles from "@/components/public/PublicDashboard.module.css";
import ReportsWorkspace from "@/components/dashboard/views/ReportsWorkspace";
import { RoleSwitcher, ViewAsBanner } from "@/components/dashboard/RoleSwitcher";
import DroughtMonitor from "@/components/DroughtMonitor";

const ViewLoader = () => (
  <div className="grid min-h-[360px] place-items-center rounded-[8px] border border-slate-200 bg-white text-sm font-extrabold text-slate-500 shadow-sm">
    กำลังโหลดข้อมูล...
  </div>
);
const ForecastMonitor = dynamic(() => import("@/components/forecast/ForecastMonitor"), { loading: ViewLoader, ssr: false });
const WaterMonitor = dynamic(() => import("@/components/water/WaterMonitor"), { loading: ViewLoader, ssr: false });

const DataWarehouseCategoryView = dynamic(() => import("@/components/dashboard/views/DataWarehouseCategoryView"), {
  loading: ViewLoader,
});
const OperationalView = dynamic(() => import("@/components/dashboard/views/OperationalView"), {
  loading: ViewLoader,
});
const SensorDataView = dynamic(() => import("@/components/dashboard/views/SensorDataView"), {
  loading: ViewLoader,
});
const SensorDeviceManager = dynamic(() => import("@/components/dashboard/views/SensorDeviceManager"), {
  loading: ViewLoader,
});
const UserAccessManager = dynamic(() => import("@/components/dashboard/views/UserAccessManager"), {
  loading: ViewLoader,
});

const CrossSectionView = dynamic(() => import("@/components/cross-section/CrossSectionView"), { loading: ViewLoader, ssr: false });

type OperationalViewId = "tracking" | "forecast" | "risk" | "evacuation-map" | "shelters" | "settings";

type DashboardShellProps = {
  initialData: DashboardPayload;
  initialUser: AppUser | null;
};

const thaiTimeFormatter = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const thaiDateFormatter = new Intl.DateTimeFormat("th-TH", {
  timeZone: "Asia/Bangkok",
  day: "numeric",
  month: "short",
  year: "numeric",
});

const operationalViews = new Set<OperationalViewId>([
  "tracking",
  "forecast",
  "risk",
  "evacuation-map",
  "shelters",
  "settings",
]);

function DashboardContent({
  activeView,
  data,
  currentUser,
  openShelters,
}: {
  activeView: ViewId;
  data: DashboardPayload;
  currentUser: AppUser;
  openShelters: number;
}) {
  if (!canAccessView(currentUser, activeView)) {
    return <AccessDeniedView viewId={activeView} />;
  }

  if (activeView === "reports") {
    return <div className={`citizen-app p-4 ${reportStyles.root}`}><ReportsWorkspace user={currentUser} /></div>;
  }

  if (activeView === "sensors") {
    return <SensorDataView />;
  }

  if (activeView === "drought") {
    return <DroughtMonitor />;
  }
  if (activeView === "basin-forecast") return <ForecastMonitor />;
  if (activeView === "water") return <WaterMonitor />;

  if (activeView === "sensor-devices") {
    return <SensorDeviceManager />;
  }

  if (activeView === "cross-section") {
    return <CrossSectionView canEdit={currentUser.role === "admin" || currentUser.permissions.includes("sensors:manage")} />;
  }

  if (activeView === "village-basics" || activeView === "shelter-data" || activeView === "announcements") {
    return <DataWarehouseCategoryView viewId={activeView} data={data} />;
  }

  if (activeView === "users") {
    return <UserAccessManager currentUser={currentUser} />;
  }

  if (operationalViews.has(activeView as OperationalViewId)) {
    return <OperationalView viewId={activeView as OperationalViewId} data={data} currentUser={currentUser} />;
  }

  return <DashboardHome data={data} openShelters={openShelters} />;
}

export default function DashboardShell({ initialData, initialUser }: DashboardShellProps) {
  const [data, setData] = useState(initialData);
  const [currentUser] = useState(initialUser);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!userMenuOpen) return;
    const closeOnOutside = (event: PointerEvent) => {
      if (!userMenuRef.current?.contains(event.target as Node)) setUserMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setUserMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [userMenuOpen]);
  const [currentDateTime, setCurrentDateTime] = useState<Date | null>(null);
  const [activeView, setActiveView] = useState<ViewId>(() => {
    return initialUser ? firstAllowedView(initialUser, navItems.map((item) => item.id)) : "dashboard";
  });
  useEffect(() => {
    const read = () => {
      if (window.location.hash === "#forecast" && initialUser && canAccessView(initialUser, "basin-forecast")) setActiveView("basin-forecast");
      if (["#water", "#waterview"].includes(window.location.hash) && initialUser && canAccessView(initialUser, "water")) setActiveView("water");
      if (window.location.hash.startsWith("#cross-section") && initialUser && canAccessView(initialUser, "cross-section")) setActiveView("cross-section");
    };
    const timer = setTimeout(read, 0);
    window.addEventListener("hashchange", read);
    return () => { clearTimeout(timer); window.removeEventListener("hashchange", read); };
  }, [initialUser]);
  function navigateView(view: ViewId) {
    setActiveView(view);
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${view === "water" ? "#water" : view === "basin-forecast" ? "#forecast" : view === "cross-section" ? "#cross-section" : ""}`);
  }

  useEffect(() => {
    const updateCurrentDateTime = () => setCurrentDateTime(new Date());

    updateCurrentDateTime();
    const timer = window.setInterval(updateCurrentDateTime, 1_000);

    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (document.visibilityState !== "visible") {
      return;
    }

    const controller = new AbortController();
    const refresh = () => {
      fetch("/api/dashboard", { signal: controller.signal })
        .then((response) => response.json())
        .then((payload: DashboardPayload) => setData(payload))
        .catch(() => undefined);
    };

    const timer = window.setTimeout(refresh, 60_000);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, []);

  const visibleNavItems = useMemo(() => {
    if (!currentUser) return [];
    return navItems
      .map((item) => {
        const children = item.children?.filter((child) => canAccessView(currentUser, child.id));
        return { ...item, children };
      })
      .filter((item) => canAccessView(currentUser, item.id) || Boolean(item.children?.length));
  }, [currentUser]);

  const openShelters = useMemo(
    () => data.shelters.filter((shelter) => shelter.status === "open").length,
    [data.shelters],
  );
  const currentTimeText = currentDateTime ? thaiTimeFormatter.format(currentDateTime) : "--:--:--";
  const currentDateText = currentDateTime ? thaiDateFormatter.format(currentDateTime) : "-- --- ----";

  if (!currentUser || currentUser.role === "viewer") {
    return <>{currentUser && <ViewAsBanner user={currentUser} />}<PublicDashboard data={data} user={currentUser} /></>;
  }

  return (
    <div className="min-h-screen bg-[#eef3f8] text-slate-900">
      <aside
        className={[
          "fixed inset-y-0 left-0 z-40 flex w-[214px] flex-col bg-[#061b2e] text-slate-200 shadow-2xl transition-transform duration-300 lg:translate-x-0",
          sidebarOpen ? "translate-x-0" : "-translate-x-full",
        ].join(" ")}
      >
        <div className="mx-3 mt-4 rounded-[8px] bg-[#092844] p-3">
          <p className="mb-3 text-xs font-extrabold text-white">ระดับผู้ใช้งานในระบบ</p>
          <RoleSwitcher user={currentUser} />
        </div>
        <nav className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2 py-5">
          <div className="space-y-1">
            {visibleNavItems.map((item) =>
              item.children?.length ? (
                <div key={item.label} className="space-y-1">
                  <div className="flex h-10 w-full items-center gap-3 rounded-[7px] px-3 text-[13px] font-extrabold text-slate-200">
                    <item.icon size={17} />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    <ChevronDown size={14} className="text-slate-400" />
                  </div>
                  <div className="space-y-1 border-l border-white/10 pl-4">
                    {item.children.map((child) => (
                      <button
                        key={child.label}
                        onClick={() => {
                          navigateView(child.id);
                          setSidebarOpen(false);
                        }}
                        className={[
                          "flex h-10 w-full items-center gap-2 rounded-[7px] px-3 text-left text-[12px] font-extrabold transition",
                          child.id === activeView
                            ? "bg-[#0f80e8] text-white shadow-lg shadow-blue-950/25"
                            : "text-slate-300 hover:bg-white/10 hover:text-white",
                        ].join(" ")}
                      >
                        <child.icon size={15} />
                        <span className="truncate">{child.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <button
                  key={item.label}
                  onClick={() => {
                    navigateView(item.id);
                    setSidebarOpen(false);
                  }}
                  className={[
                    "flex h-11 w-full items-center gap-3 rounded-[7px] px-3 text-left text-[13px] font-extrabold transition",
                    item.id === activeView
                      ? "bg-[#0f80e8] text-white shadow-lg shadow-blue-950/25"
                      : "text-slate-300 hover:bg-white/10 hover:text-white",
                  ].join(" ")}
                >
                  <item.icon size={17} />
                  <span className="truncate">{item.label}</span>
                </button>
              ),
            )}
          </div>
        </nav>
        <div className="m-3 rounded-[8px] bg-[#092844] p-3">
          <div className="mb-7 text-center">
            <p className="truncate text-sm font-extrabold text-white">{currentUser.displayName}</p>
            <p className="mt-1 text-[11px] font-bold text-slate-300">{roleLabel(currentUser.actualRole ?? currentUser.role)}</p>
          </div>
          <button
            className="flex h-10 w-full items-center justify-center gap-2 rounded-[7px] border border-white/15 bg-white/5 text-xs font-extrabold text-white"
            onClick={() => window.location.assign("/api/auth/logout")}
          >
            <LogOut size={16} />
            ออกจากระบบ
          </button>
        </div>
      </aside>

      {sidebarOpen && (
        <button
          aria-label="ปิดเมนู"
          className="fixed inset-0 z-30 bg-slate-950/45 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <div className="lg:pl-[214px]">
        <header className="sticky top-0 z-20 flex min-h-20 items-center justify-between gap-4 bg-[#061b2e] px-4 text-white shadow-lg shadow-slate-950/10 md:px-5">
          <div className="flex min-w-0 items-center gap-3">
            <button
              aria-label="เปิดเมนู"
              className="grid size-10 place-items-center rounded-[8px] border border-white/15 bg-white/10 text-white lg:hidden"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={20} />
            </button>
            <div className="grid size-14 shrink-0 place-items-center rounded-full border-2 border-white bg-[#eef7ff] text-[#1267b9]">
              <Waves size={30} strokeWidth={2.7} />
            </div>
            <h1 className="max-w-[690px] text-[18px] font-extrabold leading-snug md:text-[21px]">
              ระบบอัจฉริยะติดตาม เฝ้าระวัง และคาดการณ์น้ำแล้ง-น้ำท่วม ลุ่มน้ำป่าพะยอม เพื่อเสริมสร้างความมั่นคงน้ำด้วยกลไกการมีส่วนร่วม
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-5">
            <div className="hidden h-14 items-center gap-3 border-l border-white/18 pl-5 md:flex">
              <Clock3 size={32} />
              <span>
                <span className="block text-lg font-extrabold leading-none">{currentTimeText}</span>
                <span className="mt-1 block text-xs font-bold text-white/80">{currentDateText}</span>
              </span>
            </div>
            <div ref={userMenuRef} className="relative hidden border-l border-white/18 pl-5 md:block">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={userMenuOpen}
                aria-controls="header-user-menu"
                className="flex h-14 items-center gap-3 rounded-[8px] pr-1 hover:bg-white/5"
                onClick={() => setUserMenuOpen((open) => !open)}
              >
                <span className="grid size-11 place-items-center rounded-full bg-slate-100 text-slate-500">
                  <CircleUser size={26} />
                </span>
                <span className="text-sm font-extrabold">{currentUser.displayName}</span>
                <ChevronDown size={14} className={`text-white/70 transition ${userMenuOpen ? "rotate-180" : ""}`} />
              </button>
              {userMenuOpen && (
                <div
                  id="header-user-menu"
                  role="menu"
                  className="absolute right-0 top-full z-50 mt-2 w-56 rounded-[8px] border border-slate-200 bg-white p-2 text-slate-800 shadow-xl"
                >
                  <div className="border-b border-slate-100 px-3 pb-2 pt-1">
                    <p className="truncate text-sm font-extrabold">{currentUser.displayName}</p>
                    <p className="mt-0.5 text-xs font-bold text-slate-500">{roleLabel(currentUser.actualRole ?? currentUser.role)}</p>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    className="mt-1 flex h-11 w-full items-center gap-2 rounded-[6px] px-3 text-left text-sm font-extrabold text-red-700 hover:bg-red-50"
                    onClick={() => window.location.assign("/api/auth/logout")}
                  >
                    <LogOut size={16} />
                    ออกจากระบบ
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <ViewAsBanner user={currentUser} withSidebar />
        <main className="p-3">
          <DashboardContent activeView={activeView} data={data} currentUser={currentUser} openShelters={openShelters} />
        </main>
      </div>
    </div>
  );
}

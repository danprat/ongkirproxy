"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Activity,
  BookOpen,
  Key,
  KeyRound,
  Layers,
  LogOut,
  MapPin,
  Play,
  Settings2,
} from "lucide-react";
import type {
  EnrichedProviderConfig,
  LocationVendorMapping,
  PublicClientApiKey,
} from "@/lib/types/domain";
import { ClientKeysTab } from "./ClientKeysTab";
import { MappingsTab } from "./MappingsTab";
import { OverviewTab, type OverviewData } from "./OverviewTab";
import { PlaygroundTab } from "./PlaygroundTab";
import { RoutingTab } from "./RoutingTab";
import { VendorKeysTab, type EnrichedVendorKey } from "./VendorKeysTab";

type TabId =
  | "overview"
  | "vendor-keys"
  | "routing"
  | "client-keys"
  | "mappings"
  | "playground";

export function AdminShell({
  userEmail,
}: {
  userEmail: string;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [loading, setLoading] = useState(false);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [vendorKeys, setVendorKeys] = useState<EnrichedVendorKey[]>([]);
  const [providers, setProviders] = useState<EnrichedProviderConfig[]>([]);
  const [clientKeys, setClientKeys] = useState<PublicClientApiKey[]>([]);
  const [mappings, setMappings] = useState<LocationVendorMapping[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [ovRes, vkRes, prRes, ckRes, mpRes] = await Promise.all([
        fetch("/api/admin/overview"),
        fetch("/api/admin/vendor-keys"),
        fetch("/api/admin/providers"),
        fetch("/api/admin/client-keys"),
        fetch("/api/admin/locations/mappings"),
      ]);
      if (ovRes.status === 401) {
        router.replace("/login");
        return;
      }
      const [ov, vk, pr, ck, mp] = await Promise.all([
        ovRes.json(),
        vkRes.json(),
        prRes.json(),
        ckRes.json(),
        mpRes.json(),
      ]);
      if (ov.success) setOverview(ov);
      if (vk.success) setVendorKeys(vk.data ?? []);
      if (pr.success) setProviders(pr.data ?? []);
      if (ck.success) setClientKeys(ck.data ?? []);
      if (mp.success) setMappings(mp.data ?? []);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleLogout = async () => {
    await fetch("/api/admin/auth/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  };

  const navItems: Array<{
    id: TabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: "overview", label: "Overview", icon: Activity },
    { id: "playground", label: "Playground", icon: Play },
    { id: "vendor-keys", label: "Vendor Key Pool", icon: KeyRound },
    { id: "routing", label: "Routing & Priority", icon: Settings2 },
    { id: "client-keys", label: "Client API Keys", icon: Key },
    { id: "mappings", label: "Location Mappings", icon: MapPin },
  ];

  return (
    <div className="min-h-screen bg-[#020617] text-[#F8FAFC]">
      <header className="border-b border-[#334155]/70 bg-[#0E1223]">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                <Layers className="h-4 w-4" />
              </div>
              <span className="font-mono text-sm font-semibold text-white">
                OngkirProxy Console
              </span>
            </Link>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/docs"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#1A1E2F] px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
            >
              <BookOpen className="h-3.5 w-3.5 text-emerald-400" />
              Docs
            </Link>
            <span className="hidden font-mono text-xs text-[#94A3B8] sm:inline">
              {userEmail}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#020617] px-3 py-1.5 text-xs text-slate-300 hover:border-slate-500 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Logout
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 lg:grid-cols-12">
        <aside className="lg:col-span-3 xl:col-span-2">
          <nav className="flex gap-1.5 overflow-x-auto pb-2 lg:flex-col lg:pb-0">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition ${
                    active
                      ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      : "border border-transparent text-[#94A3B8] hover:bg-[#0E1223] hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <section className="lg:col-span-9 xl:col-span-10">
          {activeTab === "overview" && (
            <OverviewTab
              data={overview}
              loading={loading}
              onRefresh={() => void loadAll()}
            />
          )}
          {activeTab === "playground" && (
            <PlaygroundTab onExecuted={() => void loadAll()} />
          )}
          {activeTab === "vendor-keys" && (
            <VendorKeysTab
              keys={vendorKeys}
              vendorMode={overview?.runtime.vendor_mode ?? "mock"}
              onReload={() => void loadAll()}
            />
          )}
          {activeTab === "routing" && (
            <RoutingTab
              providers={providers}
              onReload={() => void loadAll()}
            />
          )}
          {activeTab === "client-keys" && (
            <ClientKeysTab
              clientKeys={clientKeys}
              onReload={() => void loadAll()}
            />
          )}
          {activeTab === "mappings" && (
            <MappingsTab
              mappings={mappings}
              onReload={() => void loadAll()}
            />
          )}
        </section>
      </div>
    </div>
  );
}

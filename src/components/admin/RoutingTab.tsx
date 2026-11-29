"use client";

import { ArrowDown, ArrowUp, Settings2 } from "lucide-react";
import {
  ROTATION_STRATEGIES,
  type ProviderConfig,
  type ProviderId,
  type RotationStrategy,
} from "@/lib/types/domain";

export function RoutingTab({
  providers,
  onReload,
}: {
  providers: ProviderConfig[];
  onReload: () => void;
}) {
  const sorted = [...providers].sort((a, b) => a.priority - b.priority);

  const moveProvider = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= sorted.length) return;
    const copy = [...sorted];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    await fetch("/api/admin/providers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ordered_providers: copy.map((c) => c.provider),
      }),
    });
    onReload();
  };

  const updateProvider = async (
    provider: ProviderId,
    patch: {
      enabled?: boolean;
      rotation_strategy?: RotationStrategy;
      timeout_ms?: number;
    }
  ) => {
    await fetch("/api/admin/providers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, ...patch }),
    });
    onReload();
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Settings2 className="h-4 w-4 text-emerald-400" />
          <span>Vendor Priority Failover Order &amp; Key Rotation Strategy</span>
        </div>
        <p className="mt-1 text-xs text-[#94A3B8]">
          Requests try Priority #1 first (rotating through its active keys),
          then fail over down the chain if keys exhaust or timeout. Instant
          courier requests automatically route to instant-capable vendors.
        </p>

        <div className="mt-5 space-y-3">
          {sorted.map((p, idx) => (
            <div
              key={p.provider}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#334155] bg-[#1A1E2F] p-4"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#334155] bg-[#020617] font-mono text-sm font-bold text-emerald-400">
                  {p.priority}
                </div>
                <div>
                  <div className="font-semibold text-white">
                    {p.display_name}
                  </div>
                  <div className="font-mono text-[11px] text-[#94A3B8]">
                    {p.base_url}
                    {p.supports_instant ? " • Instant-Capable" : ""}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-[#94A3B8]">Rotation:</span>
                  <select
                    value={p.rotation_strategy}
                    onChange={(e) =>
                      updateProvider(p.provider, {
                        rotation_strategy: e.target.value as RotationStrategy,
                      })
                    }
                    className="rounded-lg border border-[#334155] bg-[#020617] px-2.5 py-1.5 font-mono text-xs text-white"
                  >
                    {ROTATION_STRATEGIES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-[#94A3B8]">Timeout (ms):</span>
                  <input
                    type="number"
                    min={500}
                    max={15000}
                    step={250}
                    defaultValue={p.timeout_ms}
                    onBlur={(e) => {
                      const val = Number.parseInt(e.target.value, 10);
                      if (val >= 500 && val !== p.timeout_ms) {
                        void updateProvider(p.provider, { timeout_ms: val });
                      }
                    }}
                    className="w-24 rounded-lg border border-[#334155] bg-[#020617] px-2.5 py-1.5 font-mono text-xs text-white"
                  />
                </div>

                <button
                  type="button"
                  onClick={() =>
                    updateProvider(p.provider, { enabled: !p.enabled })
                  }
                  className={`rounded-lg px-3 py-1.5 font-mono text-xs font-medium ${
                    p.enabled
                      ? "border border-emerald-500/30 bg-emerald-500/15 text-emerald-300"
                      : "border border-slate-600 bg-slate-800 text-slate-400"
                  }`}
                >
                  {p.enabled ? "Enabled" : "Disabled"}
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => moveProvider(idx, -1)}
                    disabled={idx === 0}
                    aria-label={`Move ${p.display_name} up`}
                    className="rounded-lg border border-[#334155] bg-[#020617] p-1.5 text-slate-300 hover:text-white disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveProvider(idx, 1)}
                    disabled={idx === sorted.length - 1}
                    aria-label={`Move ${p.display_name} down`}
                    className="rounded-lg border border-[#334155] bg-[#020617] p-1.5 text-slate-300 hover:text-white disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

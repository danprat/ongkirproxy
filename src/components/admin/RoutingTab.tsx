"use client";

import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FlaskConical,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
} from "lucide-react";
import {
  ROTATION_STRATEGIES,
  type EnrichedProviderConfig,
  type ProviderId,
  type RotationStrategy,
} from "@/lib/types/domain";

interface ProviderTestResult {
  ok: boolean;
  health_ok?: boolean;
  http_status: number | null;
  latency_ms: number;
  rates_count?: number;
  couriers_count?: number;
  couriers?: string[];
  cheapest_rate?: {
    courier_code: string;
    service_code: string;
    price: number;
    etd_label: string;
  } | null;
  error_code?: string;
  error_message?: string;
}

export function RoutingTab({
  providers,
  onReload,
}: {
  providers: EnrichedProviderConfig[];
  onReload: () => void;
}) {
  const sorted = [...providers].sort((a, b) => a.priority - b.priority);
  const [baseUrlDrafts, setBaseUrlDrafts] = useState<Record<string, string>>({});
  const [savingUrl, setSavingUrl] = useState<string | null>(null);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [resettingCircuit, setResettingCircuit] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, ProviderTestResult>>({});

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
      base_url?: string;
    }
  ) => {
    await fetch("/api/admin/providers", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, ...patch }),
    });
    onReload();
  };

  const saveBaseUrl = async (provider: ProviderId, urlValue: string) => {
    setSavingUrl(provider);
    try {
      await updateProvider(provider, { base_url: urlValue.trim() });
    } finally {
      setSavingUrl(null);
    }
  };

  const runProviderTest = async (provider: ProviderId) => {
    setTestingProvider(provider);
    try {
      const res = await fetch(`/api/admin/providers/${provider}/test`, {
        method: "POST",
      });
      const json = (await res.json()) as ProviderTestResult;
      setTestResults((prev) => ({ ...prev, [provider]: json }));
    } finally {
      setTestingProvider(null);
    }
  };

  const handleResetCircuit = async (provider: ProviderId) => {
    setResettingCircuit(provider);
    try {
      await fetch(`/api/admin/providers/${provider}/reset-circuit`, {
        method: "POST",
      });
      onReload();
    } finally {
      setResettingCircuit(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Settings2 className="h-4 w-4 text-emerald-400" />
          <span>Vendor Priority Failover Order &amp; Key Rotation Strategy</span>
        </div>
        <p className="mt-1 text-xs text-[#94A3B8]">
          Requests try Priority #1 first (rotating through active keys or calling
          OpenResi external HTTP API), then fail over down the chain if incomplete,
          rate-limited, or timed out. Instant courier requests automatically route
          to instant-capable vendors.
        </p>

        <div className="mt-5 space-y-3">
          {sorted.map((p, idx) => {
            const isOpenResi = p.provider === "openresi";
            const cb = p.circuit_breaker;
            const urlValue = baseUrlDrafts[p.provider] ?? p.base_url;
            const testResult = testResults[p.provider];

            return (
              <div
                key={p.provider}
                className="rounded-xl border border-[#334155] bg-[#1A1E2F] p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#334155] bg-[#020617] font-mono text-sm font-bold text-emerald-400">
                      {p.priority}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">
                          {p.display_name}
                        </span>
                        {isOpenResi && cb && (
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                              cb.open
                                ? "border border-red-500/40 bg-red-500/15 text-red-300"
                                : cb.consecutive_failures > 0
                                ? "border border-amber-500/40 bg-amber-500/15 text-amber-300"
                                : "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                            }`}
                          >
                            {cb.open
                              ? `Circuit Open (${cb.cooldown_ttl_sec}s)`
                              : cb.consecutive_failures > 0
                              ? `Circuit Warn (${cb.consecutive_failures} fail)`
                              : "Circuit Healthy"}
                          </span>
                        )}
                        {isOpenResi && (
                          <span className="rounded-full border border-[#334155] bg-[#020617] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                            {p.has_env_key
                              ? "Env API Key / Keyless"
                              : "DB Key / Keyless"}
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-[#94A3B8]">
                        {p.base_url || "(base_url not configured)"}
                        {p.supports_instant ? " • Instant-Capable" : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    {!isOpenResi && (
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
                    )}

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

                    {isOpenResi && (
                      <>
                        <button
                          type="button"
                          onClick={() => runProviderTest(p.provider)}
                          disabled={testingProvider === p.provider}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 font-mono text-xs text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                        >
                          {testingProvider === p.provider ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <FlaskConical className="h-3.5 w-3.5" />
                          )}
                          Test Endpoint
                        </button>
                        {cb && (cb.open || cb.consecutive_failures > 0) && (
                          <button
                            type="button"
                            onClick={() => handleResetCircuit(p.provider)}
                            disabled={resettingCircuit === p.provider}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 font-mono text-xs text-amber-300 hover:bg-amber-500/20"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reset Circuit
                          </button>
                        )}
                      </>
                    )}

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

                {isOpenResi && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#334155]/60 pt-3">
                    <span className="text-xs text-[#94A3B8]">Base URL:</span>
                    <input
                      type="url"
                      value={urlValue}
                      placeholder="https://openresi-eight.vercel.app"
                      onChange={(e) =>
                        setBaseUrlDrafts((prev) => ({
                          ...prev,
                          [p.provider]: e.target.value,
                        }))
                      }
                      className="min-w-[260px] flex-1 rounded-lg border border-[#334155] bg-[#020617] px-3 py-1.5 font-mono text-xs text-white placeholder-slate-500"
                    />
                    <button
                      type="button"
                      disabled={savingUrl === p.provider || urlValue.trim() === p.base_url}
                      onClick={() => saveBaseUrl(p.provider, urlValue)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-3 py-1.5 font-mono text-xs text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingUrl === p.provider ? "Saving..." : "Save URL"}
                    </button>
                    <span className="text-[11px] text-[#94A3B8]">
                      Smart Threshold: min 3 couriers • Ninja excluded
                    </span>
                  </div>
                )}

                {testResult && (
                  <div
                    className={`mt-3 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 font-mono text-[11px] ${
                      testResult.ok
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : "border-red-500/30 bg-red-500/10 text-red-300"
                    }`}
                  >
                    {testResult.ok ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          PASS • HTTP {testResult.http_status} • {testResult.latency_ms}ms •{" "}
                          {testResult.couriers_count ?? 0} couriers /{" "}
                          {testResult.rates_count ?? 0} rates
                          {testResult.health_ok !== undefined
                            ? ` • health:${testResult.health_ok ? "ok" : "warn"}`
                            : ""}
                          {testResult.cheapest_rate
                            ? ` • cheapest ${testResult.cheapest_rate.courier_code} ${testResult.cheapest_rate.service_code} Rp${testResult.cheapest_rate.price.toLocaleString("id-ID")}`
                            : ""}
                        </span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          FAIL • {testResult.error_code}
                          {testResult.http_status ? ` (HTTP ${testResult.http_status})` : ""} •{" "}
                          {testResult.latency_ms}ms — {testResult.error_message}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

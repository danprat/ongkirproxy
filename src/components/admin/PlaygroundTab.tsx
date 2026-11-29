"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  RefreshCw,
  Search,
  Truck,
} from "lucide-react";
import type {
  FallbackAttempt,
  ProviderId,
  UnifiedRatesResponse,
} from "@/lib/types/domain";

interface LocationSearchItem {
  district_code: string;
  district_name: string;
  regency_name: string;
  province_name: string;
  postal_codes: string[];
  latitude: number | null;
  longitude: number | null;
  label: string;
}

const COURIER_OPTIONS = [
  "jne",
  "sicepat",
  "jnt",
  "anteraja",
  "idexpress",
  "pos",
  "jntcargo",
  "gosend",
  "grab",
];

function LocationAutocomplete({
  label,
  selected,
  onSelect,
}: {
  label: string;
  selected: LocationSearchItem | null;
  onSelect: (item: LocationSearchItem) => void;
}) {
  const [query, setQuery] = useState(selected?.label ?? "");
  const [results, setResults] = useState<LocationSearchItem[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (selected && !open) {
      setQuery(selected.label);
    }
  }, [selected, open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || trimmed.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      fetch(`/api/v1/locations/search?q=${encodeURIComponent(trimmed)}&limit=8`)
        .then((r) => r.json())
        .then((d: { data?: LocationSearchItem[] }) => setResults(d.data ?? []))
        .catch(() => setResults([]));
    }, 180);
    return () => clearTimeout(timer);
  }, [query, open]);

  return (
    <div className="relative">
      <label className="mb-1 block text-xs font-medium text-[#94A3B8]">
        {label}
      </label>
      <div className="relative">
        <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[#94A3B8]" />
        <input
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder="Search kecamatan or postal code..."
          className="w-full rounded-lg border border-[#334155] bg-[#020617] py-2 pr-3 pl-9 text-xs text-white placeholder-slate-500"
        />
      </div>
      {selected && (
        <div className="mt-1 font-mono text-[11px] text-emerald-400">
          district_code: {selected.district_code} • postal:{" "}
          {selected.postal_codes[0] ?? "-"}
        </div>
      )}
      {open && results.length > 0 && (
        <div className="absolute z-30 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-[#334155] bg-[#0E1223] shadow-2xl">
          {results.map((item) => (
            <button
              key={item.district_code}
              type="button"
              onClick={() => {
                onSelect(item);
                setQuery(item.label);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between border-b border-[#334155]/40 px-3 py-2 text-left text-xs text-slate-200 hover:bg-[#1A1E2F]"
            >
              <span>{item.label}</span>
              <span className="font-mono text-[11px] text-[#94A3B8]">
                {item.district_code}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function PlaygroundTab({ onExecuted }: { onExecuted: () => void }) {
  const [origin, setOrigin] = useState<LocationSearchItem>({
    district_code: "317405",
    district_name: "Kebayoran Baru",
    regency_name: "KOTA JAKARTA SELATAN",
    province_name: "DKI JAKARTA",
    postal_codes: ["12110"],
    latitude: -6.2441,
    longitude: 106.7995,
    label: "Kebayoran Baru, KOTA JAKARTA SELATAN, DKI JAKARTA",
  });
  const [destination, setDestination] = useState<LocationSearchItem>({
    district_code: "327301",
    district_name: "Sukasari",
    regency_name: "KOTA BANDUNG",
    province_name: "JAWA BARAT",
    postal_codes: ["40151"],
    latitude: -6.8673,
    longitude: 107.5881,
    label: "Sukasari, KOTA BANDUNG, JAWA BARAT",
  });
  const [weightGrams, setWeightGrams] = useState("1000");
  const [selectedCouriers, setSelectedCouriers] = useState<string[]>([
    "jne",
    "sicepat",
    "jnt",
  ]);
  const [providerOverride, setProviderOverride] = useState<"" | ProviderId>("");
  const [allowFallback, setAllowFallback] = useState(true);
  const [bypassCache, setBypassCache] = useState(false);
  const [includeRaw, setIncludeRaw] = useState(true);
  const [includeCoords, setIncludeCoords] = useState(false);

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<UnifiedRatesResponse | null>(null);
  const [errorPayload, setErrorPayload] = useState<{
    message: string;
    fallback_chain?: FallbackAttempt[];
  } | null>(null);

  const toggleCourier = (code: string) => {
    setSelectedCouriers((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const runQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunning(true);
    setErrorPayload(null);

    try {
      const res = await fetch("/api/admin/playground", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: {
            district_code: origin.district_code,
            ...(includeCoords && origin.latitude && origin.longitude
              ? { latitude: origin.latitude, longitude: origin.longitude }
              : {}),
          },
          destination: {
            district_code: destination.district_code,
            ...(includeCoords && destination.latitude && destination.longitude
              ? {
                  latitude: destination.latitude,
                  longitude: destination.longitude,
                }
              : {}),
          },
          weight_grams: Number.parseInt(weightGrams, 10) || 1000,
          couriers: selectedCouriers.length > 0 ? selectedCouriers : undefined,
          provider: providerOverride || undefined,
          allow_fallback: allowFallback,
          bypass_cache: bypassCache,
          include_raw: includeRaw,
        }),
      });
      const json = (await res.json()) as UnifiedRatesResponse & {
        success: boolean;
        error?: { message: string; fallback_chain?: FallbackAttempt[] };
      };
      if (!res.ok || !json.success) {
        setResult(null);
        setErrorPayload({
          message: json.error?.message ?? "Request failed",
          fallback_chain: json.error?.fallback_chain,
        });
      } else {
        setResult(json);
      }
      onExecuted();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={runQuery}
        className="rounded-xl border border-[#334155] bg-[#0E1223] p-5"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Truck className="h-4 w-4 text-emerald-400" />
          <span>Multi-Vendor Rate Playground &amp; Failover Inspector</span>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <LocationAutocomplete
            label="Origin District"
            selected={origin}
            onSelect={setOrigin}
          />
          <LocationAutocomplete
            label="Destination District"
            selected={destination}
            onSelect={setDestination}
          />
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">
              Weight (grams)
            </label>
            <input
              type="number"
              min={1}
              max={500000}
              value={weightGrams}
              onChange={(e) => setWeightGrams(e.target.value)}
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 font-mono text-xs text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">
              Vendor Override
            </label>
            <select
              value={providerOverride}
              onChange={(e) =>
                setProviderOverride(e.target.value as "" | ProviderId)
              }
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white"
            >
              <option value="">Auto (Priority Failover)</option>
              <option value="openresi">Force OpenResi (Free Self-Hosted)</option>
              <option value="rajaongkir">Force RajaOngkir V2</option>
              <option value="biteship">Force Biteship V1</option>
              <option value="apicoid">Force api.co.id V2</option>
            </select>
          </div>

          <div className="flex flex-wrap items-end gap-4 pb-1 text-xs text-slate-300">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={bypassCache}
                onChange={(e) => setBypassCache(e.target.checked)}
                className="accent-emerald-500"
              />
              bypass_cache
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={includeRaw}
                onChange={(e) => setIncludeRaw(e.target.checked)}
                className="accent-emerald-500"
              />
              include_raw
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={includeCoords}
                onChange={(e) => setIncludeCoords(e.target.checked)}
                className="accent-emerald-500"
              />
              lat/lng
            </label>
            {providerOverride && (
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={allowFallback}
                  onChange={(e) => setAllowFallback(e.target.checked)}
                  className="accent-emerald-500"
                />
                allow_fallback
              </label>
            )}
          </div>
        </div>

        <div className="mt-4">
          <div className="mb-1.5 text-xs text-[#94A3B8]">
            Couriers Filter (leave all unchecked for all vendor couriers)
          </div>
          <div className="flex flex-wrap gap-2">
            {COURIER_OPTIONS.map((c) => {
              const active = selectedCouriers.includes(c);
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => toggleCourier(c)}
                  className={`rounded-md border px-2.5 py-1 font-mono text-xs transition ${
                    active
                      ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                      : "border-[#334155] bg-[#020617] text-[#94A3B8] hover:text-white"
                  }`}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-5 flex justify-end">
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center gap-2 rounded-lg bg-[#22C55E] px-5 py-2 text-xs font-semibold text-[#020617] hover:bg-emerald-400 disabled:opacity-50"
          >
            {running ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {running ? "Querying Proxy..." : "Run Cek Ongkir"}
          </button>
        </div>
      </form>

      {errorPayload && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-5 text-xs text-red-200">
          <div className="font-semibold text-red-300">
            {errorPayload.message}
          </div>
          {errorPayload.fallback_chain && (
            <pre className="mt-3 overflow-x-auto rounded bg-[#020617] p-3 font-mono text-[11px] text-slate-300">
              {JSON.stringify(errorPayload.fallback_chain, null, 2)}
            </pre>
          )}
        </div>
      )}

      {result && (
        <div className="space-y-4">
          {/* Meta summary */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#334155] bg-[#0E1223] px-5 py-3.5 text-xs">
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span className="rounded bg-emerald-500/15 px-2.5 py-1 text-emerald-300">
                provider: {result.meta.provider}
              </span>
              <span
                className={`rounded px-2.5 py-1 ${
                  result.meta.cached
                    ? "bg-sky-500/15 text-sky-300"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                cached: {String(result.meta.cached)}
                {result.meta.cache_layer ? ` (${result.meta.cache_layer.toUpperCase()})` : ""}
              </span>
              {result.meta.weight_bucket_grams && (
                <span className="rounded bg-[#1A1E2F] px-2.5 py-1 text-slate-300">
                  bucket: {result.meta.weight_bucket_grams}g
                </span>
              )}
              <span className="text-slate-300">
                latency: {result.meta.latency_ms}ms
              </span>
              <span className="text-[#94A3B8]">
                rates: {result.data.rates.length}
              </span>
            </div>
            <span className="font-mono text-[11px] text-[#94A3B8]">
              {result.meta.request_id}
            </span>
          </div>

          {/* Normalized Rates Table */}
          <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
            <div className="border-b border-[#334155] bg-[#1A1E2F] px-5 py-3 text-xs font-semibold uppercase tracking-wider text-white">
              Unified Normalized Rates
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#334155] bg-[#020617] font-mono text-[11px] uppercase text-[#94A3B8]">
                  <tr>
                    <th className="px-4 py-2.5">Courier</th>
                    <th className="px-4 py-2.5">Service</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5">ETD</th>
                    <th className="px-4 py-2.5">COD</th>
                    <th className="px-4 py-2.5 text-right">Price (IDR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#334155]/60">
                  {result.data.rates.map((r, i) => (
                    <tr key={`${r.courier_code}-${r.service_code}-${i}`}>
                      <td className="px-4 py-2.5 font-semibold text-white">
                        {r.courier_name}{" "}
                        <span className="font-mono text-[11px] text-[#94A3B8]">
                          ({r.courier_code})
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-200">
                        {r.service_code} —{" "}
                        <span className="text-[#94A3B8]">{r.description}</span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="rounded bg-[#1A1E2F] px-2 py-0.5 font-mono text-[10px] uppercase text-slate-300">
                          {r.service_type}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-300">
                        {r.etd.label}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#94A3B8]">
                        {r.cod_available ? "YES" : "NO"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold text-emerald-400">
                        Rp {r.price.toLocaleString("id-ID")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2-Level Failover Trace Timeline */}
          <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              2-Level Failover Trace
            </h3>
            <div className="mt-3 space-y-2">
              {result.meta.fallback_chain.length === 0 ? (
                <div className="text-xs text-[#94A3B8]">
                  Served directly from Redis cache (0 upstream vendor calls).
                </div>
              ) : (
                result.meta.fallback_chain.map((step, idx) => (
                  <div
                    key={`${step.provider}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#334155] bg-[#1A1E2F] px-3.5 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2 font-mono">
                      {step.status === "success" ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-400" />
                      )}
                      <span className="font-semibold text-white">
                        {step.provider}
                      </span>
                      {step.key_label && (
                        <span className="text-slate-300">
                          • {step.key_label} ({step.key_masked})
                        </span>
                      )}
                      {step.error_message && (
                        <span className="text-amber-300">
                          — {step.error_message}
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[#94A3B8]">
                      {step.latency_ms}ms
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Raw Vendor Response */}
          {result.data.raw !== undefined && (
            <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
              <div className="border-b border-[#334155] bg-[#1A1E2F] px-5 py-2.5 font-mono text-xs text-slate-300">
                Raw Upstream Payload ({result.meta.provider})
              </div>
              <pre className="max-h-72 overflow-auto p-4 font-mono text-[11px] text-slate-300">
                {JSON.stringify(result.data.raw, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

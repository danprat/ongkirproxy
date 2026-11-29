"use client";

import { useState } from "react";
import {
  CheckCircle2,
  FlaskConical,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  MOCK_BEHAVIORS,
  PROVIDERS,
  type MockBehavior,
  type ProviderId,
  type PublicVendorApiKey,
} from "@/lib/types/domain";

export interface EnrichedVendorKey extends PublicVendorApiKey {
  redis_cooldown_ttl_sec: number;
  live_usage_today: number;
}

interface KeyTestResult {
  ok: boolean;
  http_status: number | null;
  latency_ms: number;
  rates_count?: number;
  cheapest_rate?: {
    courier_code: string;
    service_code: string;
    price: number;
    etd_label: string;
  } | null;
  error_code?: string;
  error_message?: string;
}

export function VendorKeysTab({
  keys,
  vendorMode,
  onReload,
}: {
  keys: EnrichedVendorKey[];
  vendorMode: string;
  onReload: () => void;
}) {
  const [provider, setProvider] = useState<ProviderId>("rajaongkir");
  const [label, setLabel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [priority, setPriority] = useState("10");
  const [dailyLimit, setDailyLimit] = useState("");
  const [mockBehavior, setMockBehavior] = useState<MockBehavior>("default");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, KeyTestResult>>({});

  const handleAddKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/vendor-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          label,
          api_key: apiKey,
          priority: Number.parseInt(priority, 10) || 100,
          daily_limit: dailyLimit ? Number.parseInt(dailyLimit, 10) : null,
          mock_behavior: mockBehavior,
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !json.success) {
        setError(json.error?.message ?? "Failed to create key");
        return;
      }
      setLabel("");
      setApiKey("");
      setDailyLimit("");
      setMockBehavior("default");
      onReload();
    } finally {
      setSubmitting(false);
    }
  };

  const patchKey = async (id: string, body: Record<string, unknown>) => {
    await fetch(`/api/admin/vendor-keys/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    onReload();
  };

  const deleteKey = async (id: string) => {
    await fetch(`/api/admin/vendor-keys/${id}`, { method: "DELETE" });
    onReload();
  };

  const testKey = async (id: string) => {
    setTestingKeyId(id);
    try {
      const res = await fetch(`/api/admin/vendor-keys/${id}/test`, {
        method: "POST",
      });
      const json = (await res.json()) as KeyTestResult & { success?: boolean };
      if (json.success) {
        setTestResults((prev) => ({ ...prev, [id]: json }));
      }
    } finally {
      setTestingKeyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Add Vendor Key Form */}
      <form
        onSubmit={handleAddKey}
        className="rounded-xl border border-[#334155] bg-[#0E1223] p-5"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Plus className="h-4 w-4 text-emerald-400" />
          <span>Add Encrypted Vendor API Key</span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">Vendor</label>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as ProviderId)}
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white"
            >
              <option value="rajaongkir">RajaOngkir V2</option>
              <option value="biteship">Biteship V1</option>
              <option value="apicoid">api.co.id V2</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">Label</label>
            <input
              type="text"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Account #3"
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white placeholder-slate-500"
            />
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs text-[#94A3B8]">
              API Key Secret (Encrypted at rest)
            </label>
            <input
              type="password"
              required
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste vendor API key..."
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 font-mono text-xs text-white placeholder-slate-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">
              Daily Limit
            </label>
            <input
              type="number"
              min={1}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)}
              placeholder="Unlimited"
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white placeholder-slate-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">
              Priority
            </label>
            <input
              type="number"
              min={1}
              value={priority}
              onChange={(e) => setPriority(e.target.value)}
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white"
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-[#94A3B8]">
              Sandbox Fault Simulation ({vendorMode}):
            </span>
            <select
              value={mockBehavior}
              onChange={(e) => setMockBehavior(e.target.value as MockBehavior)}
              className="rounded-lg border border-[#334155] bg-[#020617] px-2.5 py-1.5 font-mono text-xs text-slate-200"
            >
              {MOCK_BEHAVIORS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#22C55E] px-4 py-2 text-xs font-semibold text-[#020617] hover:bg-emerald-400 disabled:opacity-50"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {submitting ? "Encrypting & Saving..." : "Save Vendor Key"}
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}
      </form>

      {/* Grouped Keys per Vendor */}
      {PROVIDERS.map((pId) => {
        const pKeys = keys.filter((k) => k.provider === pId);
        return (
          <div
            key={pId}
            className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]"
          >
            <div className="flex items-center justify-between border-b border-[#334155] bg-[#1A1E2F] px-5 py-3">
              <div className="font-mono text-xs font-semibold uppercase tracking-wider text-white">
                {pId} Pool ({pKeys.length} keys)
              </div>
            </div>

            {pKeys.length === 0 ? (
              <div className="p-5 text-xs text-[#94A3B8]">
                No keys configured for {pId}.
              </div>
            ) : (
              <div className="divide-y divide-[#334155]/60">
                {pKeys.map((k) => {
                  const isCooldown =
                    k.redis_cooldown_ttl_sec > 0 || k.status === "cooldown";
                  const statusBadge =
                    k.status === "invalid"
                      ? "bg-red-500/15 text-red-300 border-red-500/30"
                      : isCooldown
                      ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      : k.status === "disabled"
                      ? "bg-slate-700/60 text-slate-400 border-slate-600"
                      : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";

                  return (
                    <div
                      key={k.id}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-white">
                            {k.label}
                          </span>
                          <code className="rounded bg-[#020617] px-2 py-0.5 font-mono text-xs text-slate-300">
                            {k.key_masked}
                          </code>
                          <span
                            className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${statusBadge}`}
                          >
                            {isCooldown
                              ? `cooldown (${k.redis_cooldown_ttl_sec}s)`
                              : k.status}
                          </span>
                          <span className="font-mono text-[11px] text-[#94A3B8]">
                            prio #{k.priority}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-[#94A3B8]">
                          <span>
                            Usage today: {k.live_usage_today}
                            {k.daily_limit ? ` / ${k.daily_limit}` : ""}
                          </span>
                          {k.last_error && (
                            <span className="inline-flex items-center gap-1 text-amber-300">
                              <ShieldAlert className="h-3 w-3" />
                              {k.last_error.slice(0, 70)}
                            </span>
                          )}
                        </div>

                        {testResults[k.id] && (
                          <div className="mt-1.5">
                            {testResults[k.id].ok ? (
                              <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                200 OK • {testResults[k.id].rates_count} rates •{" "}
                                {testResults[k.id].latency_ms}ms
                                {testResults[k.id].cheapest_rate
                                  ? ` • termurah ${testResults[k.id].cheapest_rate!.courier_code} Rp ${testResults[k.id].cheapest_rate!.price.toLocaleString("id-ID")}`
                                  : ""}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] text-amber-300">
                                <ShieldAlert className="h-3.5 w-3.5" />
                                {testResults[k.id].http_status ?? "ERR"}{" "}
                                {(testResults[k.id].error_code ?? "ERROR").toUpperCase()} •{" "}
                                {testResults[k.id].latency_ms}ms —{" "}
                                {(testResults[k.id].error_message ?? "").slice(0, 80)}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => testKey(k.id)}
                          disabled={testingKeyId === k.id}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                        >
                          {testingKeyId === k.id ? (
                            <RefreshCw className="h-3 w-3 animate-spin" />
                          ) : (
                            <FlaskConical className="h-3 w-3" />
                          )}
                          Test
                        </button>
                        <select
                          aria-label={`Mock behavior for ${k.label}`}
                          value={k.metadata?.mock_behavior ?? "default"}
                          onChange={(e) =>
                            patchKey(k.id, { mock_behavior: e.target.value })
                          }
                          className="rounded-lg border border-[#334155] bg-[#020617] px-2.5 py-1.5 font-mono text-[11px] text-slate-200"
                        >
                          {MOCK_BEHAVIORS.map((m) => (
                            <option key={m} value={m}>
                              sim: {m}
                            </option>
                          ))}
                        </select>

                        {(isCooldown || k.status === "invalid") && (
                          <button
                            type="button"
                            onClick={() =>
                              patchKey(k.id, {
                                reset_cooldown: true,
                                status: "active",
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Reset
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            patchKey(k.id, {
                              status:
                                k.status === "disabled" ? "active" : "disabled",
                            })
                          }
                          className="rounded-lg border border-[#334155] bg-[#1A1E2F] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
                        >
                          {k.status === "disabled" ? "Enable" : "Disable"}
                        </button>

                        <button
                          type="button"
                          onClick={() => deleteKey(k.id)}
                          aria-label={`Delete ${k.label}`}
                          className="rounded-lg border border-red-500/30 bg-red-500/10 p-1.5 text-red-400 hover:bg-red-500/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

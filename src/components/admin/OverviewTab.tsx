"use client";

import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  RefreshCw,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import type { FallbackAttempt, ProviderConfig, RequestLog } from "@/lib/types/domain";

export interface OverviewData {
  runtime: {
    storage_backend: string;
    cache_backend: string;
    cache_reachable: boolean;
    vendor_mode: string;
    weight_bucket_mode: string;
    cache_epoch: string;
    l1_ttl_sec: number;
    l2_ttl_sec: number;
    total_timeout_budget_ms: number;
  };
  stats: {
    total_requests: number;
    cache_hits: number;
    l1_hits: number;
    l2_hits: number;
    cache_hit_rate: number;
    avg_latency_ms: number;
    failover_count: number;
    error_count: number;
    l2_entries_count: number;
  };
  client_keys_active: number;
  providers: Array<
    ProviderConfig & {
      key_counts: {
        total: number;
        active: number;
        cooldown: number;
        invalid: number;
        disabled: number;
      };
    }
  >;
  recent_logs: RequestLog[];
}

export function OverviewTab({
  data,
  loading,
  onRefresh,
}: {
  data: OverviewData | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  const [selectedLog, setSelectedLog] = useState<RequestLog | null>(null);
  const [purging, setPurging] = useState(false);
  const [clearingLogs, setClearingLogs] = useState<"prune7" | "all" | null>(
    null
  );
  const [purgeMsg, setPurgeMsg] = useState<string | null>(null);

  const handlePurgeCache = async () => {
    setPurging(true);
    setPurgeMsg(null);
    try {
      const res = await fetch("/api/admin/cache/purge", { method: "POST" });
      const json = (await res.json()) as {
        success?: boolean;
        new_epoch?: string;
        purged_l2_entries?: number;
      };
      if (json.success) {
        setPurgeMsg(
          `Purged ${json.purged_l2_entries ?? 0} L2 entries • Epoch v${json.new_epoch}`
        );
        onRefresh();
      }
    } finally {
      setPurging(false);
    }
  };

  const handleClearLogs = async (olderThanDays?: number) => {
    if (
      olderThanDays === undefined &&
      !window.confirm("Clear ALL request logs from database?")
    ) {
      return;
    }
    setClearingLogs(olderThanDays ? "prune7" : "all");
    setPurgeMsg(null);
    try {
      const url = olderThanDays
        ? `/api/admin/logs?older_than_days=${olderThanDays}`
        : "/api/admin/logs?mode=all";
      const res = await fetch(url, { method: "DELETE" });
      const json = (await res.json()) as {
        success?: boolean;
        deleted_count?: number;
        pruned_l2_cache?: number;
      };
      if (json.success) {
        setPurgeMsg(
          olderThanDays
            ? `Pruned ${json.deleted_count ?? 0} logs older than ${olderThanDays}d (and ${json.pruned_l2_cache ?? 0} expired cache rows)`
            : `Cleared all ${json.deleted_count ?? 0} request logs`
        );
        onRefresh();
      }
    } finally {
      setClearingLogs(null);
    }
  };

  if (!data) {
    return (
      <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-8 text-center text-sm text-[#94A3B8]">
        Loading gateway telemetry...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Runtime Mode Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#334155] bg-[#0E1223] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-emerald-300">
            <Database className="h-3.5 w-3.5" />
            DB: {data.runtime.storage_backend}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 font-mono text-sky-300">
            <Zap className="h-3.5 w-3.5" />
            L1: {data.runtime.cache_backend}{" "}
            {data.runtime.cache_reachable ? "(OK)" : "(ERR)"}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#334155] bg-[#1A1E2F] px-2.5 py-1 font-mono text-slate-300">
            Vendor Mode: {data.runtime.vendor_mode.toUpperCase()}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#334155] bg-[#1A1E2F] px-2.5 py-1 font-mono text-slate-300">
            Bucket: {data.runtime.weight_bucket_mode} • Epoch v
            {data.runtime.cache_epoch}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePurgeCache}
            disabled={purging}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {purging ? "Purging..." : "Purge Rate Cache"}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#1A1E2F] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {purgeMsg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 font-mono text-xs text-emerald-300">
          {purgeMsg}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-4">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>Total Requests</span>
            <Activity className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            {data.stats.total_requests}
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            {data.client_keys_active} active client keys
          </div>
        </div>

        <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-4">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>Smart Cache Hit Rate</span>
            <Zap className="h-4 w-4 text-sky-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            {data.stats.cache_hit_rate}%
          </div>
          <div className="mt-1 font-mono text-[11px] text-[#94A3B8]">
            L1: {data.stats.l1_hits} • L2: {data.stats.l2_hits} • L2 stored:{" "}
            {data.stats.l2_entries_count}
          </div>
        </div>

        <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-4">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>Average Latency</span>
            <Clock className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            {data.stats.avg_latency_ms} ms
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            Budget max {data.runtime.total_timeout_budget_ms} ms
          </div>
        </div>

        <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-4">
          <div className="flex items-center justify-between text-xs text-[#94A3B8]">
            <span>Recovered Failovers</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 font-mono text-2xl font-bold text-white">
            {data.stats.failover_count}
          </div>
          <div className="mt-1 text-xs text-[#94A3B8]">
            {data.stats.error_count} failed requests
          </div>
        </div>
      </div>

      {/* Vendor Key Pool Health Matrix */}
      <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-5">
        <h2 className="text-sm font-semibold text-white">
          Vendor Priority &amp; Key Pool Health
        </h2>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {data.providers.map((p) => (
            <div
              key={p.provider}
              className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-4"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs text-[#94A3B8]">
                  #{p.priority} • {p.rotation_strategy}
                </span>
                <span
                  className={`rounded px-2 py-0.5 font-mono text-[11px] ${
                    p.enabled
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-700 text-slate-400"
                  }`}
                >
                  {p.enabled ? "ENABLED" : "DISABLED"}
                </span>
              </div>
              <div className="mt-1 font-semibold text-white">
                {p.display_name}
              </div>
              <div className="mt-3 flex flex-wrap gap-2 font-mono text-xs">
                <span className="rounded bg-[#020617] px-2 py-1 text-emerald-400">
                  {p.key_counts.active} active
                </span>
                <span className="rounded bg-[#020617] px-2 py-1 text-amber-400">
                  {p.key_counts.cooldown} cooldown
                </span>
                <span className="rounded bg-[#020617] px-2 py-1 text-red-400">
                  {p.key_counts.invalid} invalid
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Recent Request Logs */}
      <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#334155] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-white">
            Recent Rate Requests (Click a row to inspect Failover Trace)
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleClearLogs(7)}
              disabled={clearingLogs !== null}
              className="inline-flex items-center gap-1 rounded-lg border border-[#334155] bg-[#1A1E2F] px-2.5 py-1 font-mono text-[11px] text-slate-300 hover:border-slate-500 disabled:opacity-50"
            >
              {clearingLogs === "prune7" ? "Pruning..." : "Prune >7d"}
            </button>
            <button
              type="button"
              onClick={() => handleClearLogs(undefined)}
              disabled={clearingLogs !== null || data.recent_logs.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1 font-mono text-[11px] text-red-300 hover:bg-red-500/20 disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" />
              {clearingLogs === "all" ? "Clearing..." : "Clear All Logs"}
            </button>
          </div>
        </div>

        {data.recent_logs.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#94A3B8]">
            No requests recorded yet. Run a query in the Playground tab or via{" "}
            <code className="font-mono text-xs text-slate-200">
              POST /api/v1/rates
            </code>
            .
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#334155] bg-[#1A1E2F] font-mono text-[11px] uppercase text-[#94A3B8]">
                <tr>
                  <th className="px-4 py-2.5">Request ID</th>
                  <th className="px-4 py-2.5">Route</th>
                  <th className="px-4 py-2.5">Provider</th>
                  <th className="px-4 py-2.5">Cache</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Latency</th>
                  <th className="px-4 py-2.5">Attempts</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#334155]/60">
                {data.recent_logs.map((log) => {
                  const hadFailover = log.fallback_chain.some(
                    (a) => a.status === "error" || a.status === "skipped"
                  );
                  return (
                    <tr
                      key={log.request_id}
                      onClick={() => setSelectedLog(log)}
                      className="cursor-pointer transition hover:bg-[#1A1E2F]/70"
                    >
                      <td className="px-4 py-2.5 font-mono text-slate-300">
                        {log.request_id.slice(0, 14)}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-200">
                        {log.origin_input} → {log.destination_input} (
                        {log.weight_grams}g)
                      </td>
                      <td className="px-4 py-2.5 font-mono text-emerald-300">
                        {log.provider_used ?? "-"}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] ${
                            log.cached
                              ? "bg-sky-500/15 text-sky-300"
                              : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          {log.cached ? "HIT" : "MISS"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        <span
                          className={
                            log.status_code < 400
                              ? "text-emerald-400"
                              : "text-red-400"
                          }
                        >
                          {log.status_code}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-300">
                        {log.latency_ms}ms
                      </td>
                      <td className="px-4 py-2.5">
                        {hadFailover ? (
                          <span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                            {log.fallback_chain.length} steps
                          </span>
                        ) : (
                          <span className="font-mono text-slate-400">
                            {log.fallback_chain.length || 1}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Failover Trace Drawer */}
      {selectedLog && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/60 backdrop-blur-xs">
          <div className="h-full w-full max-w-lg overflow-y-auto border-l border-[#334155] bg-[#0E1223] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#334155] pb-4">
              <div>
                <h3 className="font-mono text-sm font-semibold text-white">
                  Trace: {selectedLog.request_id}
                </h3>
                <p className="mt-0.5 text-xs text-[#94A3B8]">
                  {selectedLog.origin_input} → {selectedLog.destination_input} •{" "}
                  {selectedLog.weight_grams}g
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                aria-label="Close trace"
                className="rounded-lg border border-[#334155] p-1.5 text-slate-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 space-y-3">
              {selectedLog.fallback_chain.length === 0 ? (
                <div className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-4 text-xs text-slate-300">
                  Served directly from cache ({selectedLog.latency_ms}ms).
                </div>
              ) : (
                selectedLog.fallback_chain.map(
                  (step: FallbackAttempt, idx: number) => (
                    <div
                      key={`${step.provider}-${idx}`}
                      className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-3.5 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 font-mono font-semibold text-white">
                          {step.status === "success" ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <AlertTriangle className="h-4 w-4 text-amber-400" />
                          )}
                          <span>
                            {step.provider.toUpperCase()}
                            {step.key_label ? ` • ${step.key_label}` : ""}
                          </span>
                        </div>
                        <span className="font-mono text-[#94A3B8]">
                          {step.latency_ms}ms
                        </span>
                      </div>
                      {step.key_masked && (
                        <div className="mt-1 font-mono text-[11px] text-[#94A3B8]">
                          Key: {step.key_masked}
                        </div>
                      )}
                      {step.error_message && (
                        <div className="mt-1.5 rounded bg-[#020617] p-2 font-mono text-[11px] text-amber-300">
                          {step.error_code ? `[${step.error_code}] ` : ""}
                          {step.error_message}
                        </div>
                      )}
                      {step.action && (
                        <div className="mt-1.5 font-mono text-[11px] text-sky-300">
                          Action: {step.action}
                        </div>
                      )}
                    </div>
                  )
                )
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

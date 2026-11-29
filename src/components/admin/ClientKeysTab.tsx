"use client";

import { useState } from "react";
import { Check, Copy, Key, Plus, Trash2 } from "lucide-react";
import type { PublicClientApiKey } from "@/lib/types/domain";

export function ClientKeysTab({
  clientKeys,
  onReload,
}: {
  clientKeys: PublicClientApiKey[];
  onReload: () => void;
}) {
  const [name, setName] = useState("");
  const [rateLimit, setRateLimit] = useState("60");
  const [createdPlaintext, setCreatedPlaintext] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/client-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          rate_limit_per_min: Number.parseInt(rateLimit, 10) || 60,
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        plaintext_key?: string;
      };
      if (json.success && json.plaintext_key) {
        setCreatedPlaintext(json.plaintext_key);
        setName("");
        onReload();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const toggleStatus = async (key: PublicClientApiKey) => {
    await fetch(`/api/admin/client-keys/${key.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: key.status === "active" ? "revoked" : "active",
      }),
    });
    onReload();
  };

  const deleteKey = async (id: string) => {
    await fetch(`/api/admin/client-keys/${id}`, { method: "DELETE" });
    onReload();
  };

  const copyPlaintext = async () => {
    if (!createdPlaintext) return;
    await navigator.clipboard.writeText(createdPlaintext);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleCreate}
        className="rounded-xl border border-[#334155] bg-[#0E1223] p-5"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Plus className="h-4 w-4 text-emerald-400" />
          <span>Generate Consumer Client API Key</span>
        </div>

        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <label className="mb-1 block text-xs text-[#94A3B8]">
              Application Name
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Tokoku Checkout Web"
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white placeholder-slate-500"
            />
          </div>

          <div className="w-40">
            <label className="mb-1 block text-xs text-[#94A3B8]">
              Rate Limit / Min
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              value={rateLimit}
              onChange={(e) => setRateLimit(e.target.value)}
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#22C55E] px-4 py-2 text-xs font-semibold text-[#020617] hover:bg-emerald-400 disabled:opacity-50"
          >
            <Key className="h-3.5 w-3.5" />
            {submitting ? "Generating..." : "Create Client Key"}
          </button>
        </div>

        {createdPlaintext && (
          <div className="mt-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4">
            <div className="text-xs font-semibold text-emerald-300">
              Copy this key now — it will not be shown again:
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded bg-[#020617] px-3 py-2">
              <code className="font-mono text-xs text-white">
                {createdPlaintext}
              </code>
              <button
                type="button"
                onClick={copyPlaintext}
                className="inline-flex items-center gap-1 rounded border border-[#334155] px-2.5 py-1 font-mono text-xs text-slate-200 hover:text-white"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </form>

      <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
        <div className="border-b border-[#334155] bg-[#1A1E2F] px-5 py-3 text-xs font-semibold uppercase tracking-wider text-white">
          Client API Keys ({clientKeys.length})
        </div>
        <div className="divide-y divide-[#334155]/60">
          {clientKeys.map((k) => (
            <div
              key={k.id}
              className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white">
                    {k.name}
                  </span>
                  <code className="rounded bg-[#020617] px-2 py-0.5 font-mono text-xs text-slate-300">
                    {k.key_prefix}••••
                  </code>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-[10px] uppercase ${
                      k.status === "active"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : "bg-red-500/15 text-red-300"
                    }`}
                  >
                    {k.status}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-[#94A3B8]">
                  Limit: {k.rate_limit_per_min} req/min • Total hits:{" "}
                  {k.total_requests}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => toggleStatus(k)}
                  className="rounded-lg border border-[#334155] bg-[#1A1E2F] px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
                >
                  {k.status === "active" ? "Revoke" : "Activate"}
                </button>
                <button
                  type="button"
                  onClick={() => deleteKey(k.id)}
                  aria-label={`Delete ${k.name}`}
                  className="rounded-lg border border-red-500/30 bg-red-500/10 p-1.5 text-red-400 hover:bg-red-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

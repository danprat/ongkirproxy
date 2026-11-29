"use client";

import { useState } from "react";
import { MapPin, Plus, Search, Trash2 } from "lucide-react";
import {
  PROVIDERS,
  type LocationVendorMapping,
  type ProviderId,
} from "@/lib/types/domain";

export function MappingsTab({
  mappings,
  onReload,
}: {
  mappings: LocationVendorMapping[];
  onReload: () => void;
}) {
  const [search, setSearch] = useState("");
  const [districtCode, setDistrictCode] = useState("317405");
  const [provider, setProvider] = useState<ProviderId>("rajaongkir");
  const [vendorLocationId, setVendorLocationId] = useState("");
  const [vendorLabel, setVendorLabel] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const filtered = mappings.filter((m) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      m.district_code.includes(q) ||
      m.vendor_location_id.toLowerCase().includes(q) ||
      (m.vendor_label ?? "").toLowerCase().includes(q) ||
      m.provider.includes(q)
    );
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await fetch("/api/admin/locations/mappings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          district_code: districtCode,
          provider,
          vendor_location_id: vendorLocationId,
          vendor_label: vendorLabel || null,
          verified: true,
        }),
      });
      setVendorLocationId("");
      setVendorLabel("");
      onReload();
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (m: LocationVendorMapping) => {
    await fetch("/api/admin/locations/mappings", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        district_code: m.district_code,
        provider: m.provider,
      }),
    });
    onReload();
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSave}
        className="rounded-xl border border-[#334155] bg-[#0E1223] p-5"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Plus className="h-4 w-4 text-emerald-400" />
          <span>Manual Override / Verify Location Mapping</span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">
              District Code (6-digit)
            </label>
            <input
              type="text"
              required
              pattern="\d{6}"
              value={districtCode}
              onChange={(e) => setDistrictCode(e.target.value)}
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 font-mono text-xs text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">Vendor</label>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as ProviderId)}
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white"
            >
              {PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">
              Vendor Location ID
            </label>
            <input
              type="text"
              required
              value={vendorLocationId}
              onChange={(e) => setVendorLocationId(e.target.value)}
              placeholder="e.g. 66703 or IDNP6..."
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 font-mono text-xs text-white placeholder-slate-500"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#94A3B8]">
              Vendor Label (Optional)
            </label>
            <input
              type="text"
              value={vendorLabel}
              onChange={(e) => setVendorLabel(e.target.value)}
              placeholder="Kebayoran Baru"
              className="w-full rounded-lg border border-[#334155] bg-[#020617] px-3 py-2 text-xs text-white placeholder-slate-500"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-[#22C55E] px-4 py-2 text-xs font-semibold text-[#020617] hover:bg-emerald-400 disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save Override"}
            </button>
          </div>
        </div>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#334155] bg-[#1A1E2F] px-5 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white">
            <MapPin className="h-4 w-4 text-emerald-400" />
            <span>Cached Vendor Location Mappings ({filtered.length})</span>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-[#94A3B8]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter district or ID..."
              className="rounded-lg border border-[#334155] bg-[#020617] py-1.5 pr-3 pl-8 text-xs text-white placeholder-slate-500"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#94A3B8]">
            No vendor location mappings cached yet. Run a rate request to
            populate lazy mappings automatically.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#334155] bg-[#020617] font-mono text-[11px] uppercase text-[#94A3B8]">
                <tr>
                  <th className="px-4 py-2.5">District Code</th>
                  <th className="px-4 py-2.5">Provider</th>
                  <th className="px-4 py-2.5">Vendor ID</th>
                  <th className="px-4 py-2.5">Vendor Label</th>
                  <th className="px-4 py-2.5">Verified</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#334155]/60">
                {filtered.map((m) => (
                  <tr key={`${m.provider}-${m.district_code}`}>
                    <td className="px-4 py-2.5 font-mono text-white">
                      {m.district_code}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-emerald-300">
                      {m.provider}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-200">
                      {m.vendor_location_id}
                    </td>
                    <td className="px-4 py-2.5 text-[#94A3B8]">
                      {m.vendor_label ?? "-"}
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      {m.verified ? (
                        <span className="text-emerald-400">YES</span>
                      ) : (
                        <span className="text-slate-400">AUTO</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(m)}
                        className="inline-flex items-center gap-1 rounded border border-red-500/30 bg-red-500/10 px-2 py-1 text-[11px] text-red-400 hover:bg-red-500/20"
                      >
                        <Trash2 className="h-3 w-3" />
                        Purge
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

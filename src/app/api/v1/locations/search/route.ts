import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/admin-auth";
import {
  authenticateClientRequest,
  extractClientApiKey,
} from "@/lib/auth/client-auth";
import { cacheKeys, getCacheClient, getCachedLocationData } from "@/lib/cache";
import { resolveViaOpenResiDirectory } from "@/lib/locations/resolver";
import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  let headers: Record<string, string> = {};
  if (extractClientApiKey(request)) {
    const auth = await authenticateClientRequest(request);
    if (!auth.ok) return auth.response;
    headers = auth.rateLimitHeaders;
  } else {
    const admin = await getAdminSession();
    if (!admin) {
      return NextResponse.json(
        {
          success: false,
          error: { code: "UNAUTHORIZED", message: "Missing x-api-key header" },
        },
        { status: 401 }
      );
    }
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "15", 10);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(limitRaw, 1), 50)
    : 15;

  if (q.length < 2) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Query parameter 'q' must be at least 2 characters",
        },
      },
      { status: 400, headers }
    );
  }

  interface SearchResultRow {
    district_code: string;
    district_name: string;
    regency_code: string;
    regency_name: string;
    province_code: string;
    province_name: string;
    postal_codes: string[];
    matched_village?: string | null;
    latitude: number | null;
    longitude: number | null;
    label: string;
  }

  const repo = getRepository();
  const cache = getCacheClient();
  const out = await getCachedLocationData<SearchResultRow[]>(
    cacheKeys.locationsSearch(q.toLowerCase(), limit),
    cache,
    async () => {
      const items = await repo.searchLocations(q, limit);
      const rows: SearchResultRow[] = items.map((d) => ({
        district_code: d.code,
        district_name: d.name,
        regency_code: d.regency_code,
        regency_name: d.regency_name,
        province_code: d.province_code,
        province_name: d.province_name,
        postal_codes: d.postal_codes,
        matched_village: null,
        latitude: d.latitude,
        longitude: d.longitude,
        label: `${d.name}, ${d.regency_name}, ${d.province_name}`,
      }));

      const isResolvedNumericCode = /^\d{5,6}$/.test(q) && rows.length > 0;
      if (rows.length < limit && q.length >= 3 && !isResolvedNumericCode) {
        const villageMatches = await repo.searchVillages(
          q,
          limit - rows.length + 5
        );
        const seenKeys = new Set<string>();
        for (const vm of villageMatches) {
          if (rows.length >= limit) break;
          const key = `${vm.district.code}:${vm.village.name.toLowerCase()}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);

          const prioritizedPostal = vm.village.postal_code
            ? [
                vm.village.postal_code,
                ...vm.district.postal_codes.filter(
                  (p) => p !== vm.village.postal_code
                ),
              ]
            : vm.district.postal_codes;

          rows.push({
            district_code: vm.district.code,
            district_name: vm.district.name,
            regency_code: vm.district.regency_code,
            regency_name: vm.district.regency_name,
            province_code: vm.district.province_code,
            province_name: vm.district.province_name,
            postal_codes: prioritizedPostal,
            matched_village: vm.village.name,
            latitude: vm.district.latitude,
            longitude: vm.district.longitude,
            label: `Desa/Kel. ${vm.village.name}, Kec. ${vm.district.name}, ${vm.district.regency_name}, ${vm.district.province_name}`,
          });
        }
      }

      if (rows.length === 0 && q.length >= 3 && repo.isDegraded?.()) {
        const ext = await resolveViaOpenResiDirectory(q, repo);
        if (ext.district) {
          const prioritizedPostal = ext.postalCode
            ? [
                ext.postalCode,
                ...ext.district.postal_codes.filter(
                  (p) => p !== ext.postalCode
                ),
              ]
            : ext.district.postal_codes;
          rows.push({
            district_code: ext.district.code,
            district_name: ext.district.name,
            regency_code: ext.district.regency_code,
            regency_name: ext.district.regency_name,
            province_code: ext.district.province_code,
            province_name: ext.district.province_name,
            postal_codes: prioritizedPostal,
            matched_village: ext.matchedVillage,
            latitude: ext.district.latitude,
            longitude: ext.district.longitude,
            label: ext.matchedVillage
              ? `Desa/Kel. ${ext.matchedVillage}, Kec. ${ext.district.name}, ${ext.district.regency_name}, ${ext.district.province_name}`
              : `${ext.district.name}, ${ext.district.regency_name}, ${ext.district.province_name}`,
          });
        }
      }

      return rows;
    },
    {
      l1TtlSec: () => (repo.isDegraded?.() ? 120 : 86_400),
      memTtlMs: () => (repo.isDegraded?.() ? 60_000 : 3_600_000),
    }
  );

  return NextResponse.json(
    {
      success: true,
      count: out.length,
      data: out,
    },
    {
      status: 200,
      headers: {
        ...headers,
        "Cache-Control": "private, max-age=300",
      },
    }
  );
}

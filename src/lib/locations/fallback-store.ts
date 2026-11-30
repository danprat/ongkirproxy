import zlib from "node:zlib";
import { tokenizeLocationQuery } from "../storage/turso-repository";
import type { District, Province, Regency } from "../types/domain";

interface CompactPayload {
  p: Array<[string, string]>;
  r: Array<[string, string, string, 0 | 1]>;
  d: Array<
    [string, string, string, string, string, number | null, number | null]
  >;
}

export class FallbackLocationStore {
  private readonly provinces: Province[];
  private readonly regencies: Regency[];
  private readonly districtsByName: District[];
  private readonly districtByCode = new Map<string, District>();
  private readonly districtsByPostal = new Map<string, District[]>();
  private readonly districtsByRegency = new Map<string, District[]>();
  private readonly regenciesByProvince = new Map<string, Regency[]>();
  private readonly searchableDistricts: Array<{
    district: District;
    nameLower: string;
    regencyLower: string;
    provinceLower: string;
    tokens: string[];
  }> = [];

  constructor(payload: CompactPayload) {
    this.provinces = payload.p
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const provMap = new Map(this.provinces.map((p) => [p.code, p.name]));

    this.regencies = payload.r
      .map(([code, province_code, name, isKota]) => ({
        code,
        province_code,
        name,
        type: (isKota === 1 ? "kota" : "kabupaten") as "kota" | "kabupaten",
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const regMap = new Map(this.regencies.map((r) => [r.code, r.name]));

    for (const r of this.regencies) {
      const list = this.regenciesByProvince.get(r.province_code) ?? [];
      list.push(r);
      this.regenciesByProvince.set(r.province_code, list);
    }

    const districts: District[] = payload.d.map(
      ([code, regency_code, province_code, name, postalStr, lat, lng]) => {
        const regency_name = regMap.get(regency_code) ?? "";
        const province_name = provMap.get(province_code) ?? "";
        const postal_codes = postalStr
          ? postalStr.split(",").filter(Boolean)
          : [];
        const search_text =
          `${name} ${regency_name} ${province_name} ${code} ${postal_codes.join(" ")}`.toLowerCase();
        return {
          code,
          regency_code,
          province_code,
          name,
          regency_name,
          province_name,
          postal_codes,
          latitude: lat,
          longitude: lng,
          search_text,
        };
      }
    );

    this.districtsByName = [...districts].sort((a, b) =>
      a.name.localeCompare(b.name)
    );

    for (const d of this.districtsByName) {
      this.districtByCode.set(d.code, d);

      const regList = this.districtsByRegency.get(d.regency_code) ?? [];
      regList.push(d);
      this.districtsByRegency.set(d.regency_code, regList);

      for (const pc of d.postal_codes) {
        const pcList = this.districtsByPostal.get(pc) ?? [];
        pcList.push(d);
        this.districtsByPostal.set(pc, pcList);
      }

      const wordTokens = d.search_text
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter(Boolean);
      this.searchableDistricts.push({
        district: d,
        nameLower: d.name.toLowerCase(),
        regencyLower: d.regency_name.toLowerCase(),
        provinceLower: d.province_name.toLowerCase(),
        tokens: wordTokens,
      });
    }
  }

  listProvinces(): Province[] {
    return this.provinces;
  }

  listRegencies(provinceCode?: string): Regency[] {
    if (provinceCode) {
      return this.regenciesByProvince.get(provinceCode) ?? [];
    }
    return this.regencies;
  }

  listDistricts(
    regencyCode?: string,
    options?: { limit?: number; offset?: number }
  ): District[] {
    const limit =
      options?.limit !== undefined
        ? Math.min(Math.max(options.limit, 1), 500)
        : undefined;
    const offset = Math.max(options?.offset ?? 0, 0);

    if (regencyCode) {
      const list = this.districtsByRegency.get(regencyCode) ?? [];
      if (limit !== undefined) {
        return list.slice(offset, offset + limit);
      }
      return list;
    }

    const effectiveLimit = limit ?? 100;
    return this.districtsByName.slice(offset, offset + effectiveLimit);
  }

  getDistrictByCode(code: string): District | null {
    return this.districtByCode.get(code) ?? null;
  }

  getDistrictsByPostalCode(postalCode: string): District[] {
    return this.districtsByPostal.get(postalCode) ?? [];
  }

  searchLocations(query: string, limit = 15): District[] {
    const clean = query.trim();
    if (!clean) return [];

    if (/^\d{6}$/.test(clean)) {
      const exact = this.getDistrictByCode(clean);
      if (exact) return [exact];
    }

    if (/^\d{5}$/.test(clean)) {
      const byPostal = this.getDistrictsByPostalCode(clean);
      if (byPostal.length > 0) return byPostal.slice(0, limit);
    }

    const qTokens = tokenizeLocationQuery(clean);
    if (qTokens.length === 0) return [];

    const scored: Array<{ district: District; score: number }> = [];
    for (const item of this.searchableDistricts) {
      let allMatched = true;
      let score = 0;

      for (const qt of qTokens) {
        const matched = item.tokens.some((wt) => wt.startsWith(qt));
        if (!matched) {
          allMatched = false;
          break;
        }
        if (item.nameLower === qt) score += 100;
        else if (item.nameLower.startsWith(qt)) score += 60;
        else if (item.regencyLower.includes(qt)) score += 25;
        else if (item.provinceLower.includes(qt)) score += 10;
        else score += 5;
      }

      if (allMatched) {
        scored.push({ district: item.district, score });
      }
    }

    scored.sort(
      (a, b) =>
        b.score - a.score || a.district.name.localeCompare(b.district.name)
    );
    return scored.slice(0, limit).map((s) => s.district);
  }
}

let cachedFallbackStorePromise: Promise<FallbackLocationStore> | null = null;

export async function getFallbackLocationStore(): Promise<FallbackLocationStore> {
  if (!cachedFallbackStorePromise) {
    cachedFallbackStorePromise = (async () => {
      const { LOCATIONS_FALLBACK_GZIP_B64 } = await import(
        "@/data/indonesia-locations-fallback"
      );
      const rawJson = zlib
        .gunzipSync(Buffer.from(LOCATIONS_FALLBACK_GZIP_B64, "base64"))
        .toString("utf8");
      const parsed = JSON.parse(rawJson) as CompactPayload;
      return new FallbackLocationStore(parsed);
    })();
  }
  return cachedFallbackStorePromise;
}

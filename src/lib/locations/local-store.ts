import zlib from "node:zlib";
import type {
  District,
  Province,
  Regency,
  VillageSearchMatch,
} from "../types/domain";
import { tokenizeLocationQuery } from "./tokenize";

interface CompactPayload {
  p: Array<[string, string]>;
  r: Array<[string, string, string, 0 | 1]>;
  d: Array<
    [string, string, string, string, string, number | null, number | null]
  >;
}

interface VillageRecord {
  code: string;
  districtCode: string;
  name: string;
  nameLower: string;
  nameTokens: string[];
  postalCode: string | null;
}

interface DistrictIndexEntry {
  district: District;
  nameLower: string;
  regencyLower: string;
  provinceLower: string;
  tokens: string[];
}

export class LocalLocationStore {
  private readonly provinces: Province[];
  private readonly regencies: Regency[];
  private readonly districtsByName: District[];
  private readonly districtByCode = new Map<string, District>();
  private readonly districtsByPostal = new Map<string, District[]>();
  private readonly districtsByRegency = new Map<string, District[]>();
  private readonly regenciesByProvince = new Map<string, Regency[]>();
  private readonly searchableDistricts: DistrictIndexEntry[] = [];

  private villagesPromise: Promise<void> | null = null;
  private villages: VillageRecord[] = [];
  private villagePrefix2Map = new Map<string, number[]>();
  private villagePostalMap = new Map<string, number[]>();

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

  private async ensureVillagesLoaded(): Promise<void> {
    if (this.villages.length > 0) return;
    if (!this.villagesPromise) {
      this.villagesPromise = (async () => {
        const { VILLAGES_FALLBACK_GZIP_B64 } = await import(
          "@/data/indonesia-villages-fallback"
        );
        const rawTsv = zlib
          .gunzipSync(Buffer.from(VILLAGES_FALLBACK_GZIP_B64, "base64"))
          .toString("utf8");

        const lines = rawTsv.split("\n");
        const records: VillageRecord[] = [];
        const prefixMap = new Map<string, number[]>();
        const postalMap = new Map<string, number[]>();

        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (!line) continue;
          const parts = line.split("\t");
          if (parts.length < 3) continue;
          const districtCode = parts[0];
          const suffix = parts[1];
          const name = parts[2];
          const postalRaw = parts[3] ?? "";
          const code =
            suffix.length >= 10 ? suffix : `${districtCode}${suffix}`;
          const nameLower = name.toLowerCase();
          const nameTokens = nameLower
            .replace(/[^a-z0-9\s]/g, " ")
            .split(/\s+/)
            .filter((t) => t.length >= 2);
          const postalCode = postalRaw || null;

          const idx = records.length;
          records.push({
            code,
            districtCode,
            name,
            nameLower,
            nameTokens,
            postalCode,
          });

          const seenPrefixes = new Set<string>();
          for (const tok of nameTokens) {
            const p2 = tok.slice(0, 2);
            if (!seenPrefixes.has(p2)) {
              seenPrefixes.add(p2);
              let bucket = prefixMap.get(p2);
              if (!bucket) {
                bucket = [];
                prefixMap.set(p2, bucket);
              }
              bucket.push(idx);
            }
          }

          if (postalCode) {
            let pBucket = postalMap.get(postalCode);
            if (!pBucket) {
              pBucket = [];
              postalMap.set(postalCode, pBucket);
            }
            pBucket.push(idx);
          }
        }

        this.villages = records;
        this.villagePrefix2Map = prefixMap;
        this.villagePostalMap = postalMap;
      })();
    }
    return this.villagesPromise;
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

  async searchVillages(
    query: string,
    limit = 15
  ): Promise<VillageSearchMatch[]> {
    const clean = query.trim();
    if (!clean) return [];

    const tokens = tokenizeLocationQuery(clean);
    if (tokens.length === 0) return [];

    await this.ensureVillagesLoaded();

    const toMatch = (v: VillageRecord, d: District): VillageSearchMatch => ({
      village: {
        code: v.code,
        district_code: v.districtCode,
        name: v.name,
        district_name: d.name,
        regency_name: d.regency_name,
        province_name: d.province_name,
        postal_code: v.postalCode,
      },
      district: d,
    });

    // Single-token query: strictly scope to village name / postal_code so province or regency names never flood results
    if (tokens.length === 1) {
      const tok = tokens[0];
      const matches: Array<{ v: VillageRecord; d: District; score: number }> =
        [];

      if (/^\d{5}$/.test(tok)) {
        const indices = this.villagePostalMap.get(tok) ?? [];
        for (const idx of indices) {
          const v = this.villages[idx];
          const d = this.districtByCode.get(v.districtCode);
          if (!d) continue;
          matches.push({ v, d, score: 100 });
          if (matches.length >= limit) break;
        }
        return matches.map((m) => toMatch(m.v, m.d));
      }

      const candidates = this.villagePrefix2Map.get(tok.slice(0, 2)) ?? [];
      for (const idx of candidates) {
        const v = this.villages[idx];
        const exactWord = v.nameTokens.some((wt) => wt === tok);
        const prefixWord =
          exactWord || v.nameTokens.some((wt) => wt.startsWith(tok));
        if (!prefixWord) continue;
        const d = this.districtByCode.get(v.districtCode);
        if (!d) continue;
        const score = v.nameLower === tok ? 200 : exactWord ? 120 : 60;
        matches.push({ v, d, score });
      }

      matches.sort(
        (a, b) => b.score - a.score || a.v.name.localeCompare(b.v.name)
      );
      return matches.slice(0, limit).map((m) => toMatch(m.v, m.d));
    }

    // Multi-token query: inspect union of village name/postal buckets across query tokens,
    // plus villages under matching districts (when user queries e.g. "kebayoran baru").
    const distTokensCache = new Map<string, string[]>();
    const getDistrictTokens = (d: District): string[] => {
      let cached = distTokensCache.get(d.code);
      if (!cached) {
        cached = d.search_text
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter(Boolean);
        distTokensCache.set(d.code, cached);
      }
      return cached;
    };

    const candidateIndices = new Set<number>();
    for (const tok of tokens) {
      if (/^\d{5}$/.test(tok)) {
        const pBucket = this.villagePostalMap.get(tok);
        if (pBucket) {
          for (const idx of pBucket) candidateIndices.add(idx);
        }
      }
      const nBucket = this.villagePrefix2Map.get(tok.slice(0, 2));
      if (nBucket) {
        for (const idx of nBucket) candidateIndices.add(idx);
      }
    }

    const scored: Array<{ v: VillageRecord; d: District; score: number }> = [];
    for (const idx of candidateIndices) {
      const v = this.villages[idx];
      const d = this.districtByCode.get(v.districtCode);
      if (!d) continue;

      const dTokens = getDistrictTokens(d);
      let allMatched = true;
      let score = 0;

      for (const qt of tokens) {
        const inVillage = v.nameTokens.some((wt) => wt.startsWith(qt));
        const inPostal = v.postalCode === qt;
        const inDistrict = dTokens.some((dt) => dt.startsWith(qt));
        if (!inVillage && !inPostal && !inDistrict) {
          allMatched = false;
          break;
        }
        if (v.nameLower === qt) score += 150;
        else if (inVillage) score += 80;
        if (inPostal) score += 100;
        if (inDistrict) score += 20;
      }

      if (allMatched) {
        scored.push({ v, d, score });
      }
    }

    scored.sort(
      (a, b) => b.score - a.score || a.v.name.localeCompare(b.v.name)
    );
    return scored.slice(0, limit).map((m) => toMatch(m.v, m.d));
  }
}

let cachedLocalStorePromise: Promise<LocalLocationStore> | null = null;

export async function getLocalLocationStore(): Promise<LocalLocationStore> {
  if (!cachedLocalStorePromise) {
    cachedLocalStorePromise = (async () => {
      const { LOCATIONS_FALLBACK_GZIP_B64 } = await import(
        "@/data/indonesia-locations-fallback"
      );
      const rawJson = zlib
        .gunzipSync(Buffer.from(LOCATIONS_FALLBACK_GZIP_B64, "base64"))
        .toString("utf8");
      const parsed = JSON.parse(rawJson) as CompactPayload;
      return new LocalLocationStore(parsed);
    })();
  }
  return cachedLocalStorePromise;
}

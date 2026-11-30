import { cacheKeys, getCachedLocationData, type CacheClient } from "../cache";
import { getRuntimeConfig } from "../config";
import type { Repository } from "../storage";
import type {
  District,
  LocationPointInput,
  ProviderId,
  VillageSearchMatch,
} from "../types/domain";
import { VendorAdapterError, type VendorAdapter } from "../vendors";
import { formatOpenResiLocation } from "../vendors/openresi";

export interface CanonicalLocationResult {
  district: District;
  postalCode: string | null;
  matchedVillage?: string | null;
  latitude: number | null;
  longitude: number | null;
  warning?: string;
}

export class LocationResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocationResolutionError";
  }
}

const DISTRICT_CACHE_TTL_SEC = 86400; // 24 hours
const LOCATION_CACHE_TTL_SEC = 86400; // 24 hours

interface ParsedAddressInput {
  postalCode: string | null;
  village: string | null;
  district: string | null;
  regency: string | null;
  province: string | null;
  cleanedSegments: string[];
  rawText: string;
}

const DUSUN_NOISE_REGEX =
  /^(?:dusun|dsn\.?|dukuh|dk\.?|kampung|kp\.?|gang|gg\.?|jl\.?|jalan|blok|perum|perumahan|rt\s*\d+|rw\s*\d+|no\.?\s*\d+)\b/i;

function stripAdminPrefix(segment: string): string {
  return segment
    .replace(
      /^(?:kelurahan|kel\.?|desa|ds\.?|kecamatan|kec\.?|kabupaten|kab\.?|kota\s+administrasi|kota\s+adm\.?|kota|provinsi|prov\.?)\s+/i,
      ""
    )
    .replace(/\b(?:rt\s*\d+|rw\s*\d+|rt\/rw\s*[\d/]+)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseIndonesianAddressInput(
  point: LocationPointInput
): ParsedAddressInput {
  let postalCode = point.postal_code ?? null;
  let village = point.village ? stripAdminPrefix(point.village) : null;
  let district = point.district ? stripAdminPrefix(point.district) : null;
  let regency = point.regency ? stripAdminPrefix(point.regency) : null;
  let province = point.province ? stripAdminPrefix(point.province) : null;

  const rawText = (
    point.query ??
    [point.village, point.district, point.regency, point.province]
      .filter(Boolean)
      .join(", ")
  ).trim();

  if (!postalCode && rawText) {
    const zipMatch = rawText.match(/\b([1-9]\d{4})\b/);
    if (zipMatch) {
      postalCode = zipMatch[1];
    }
  }

  const textNoZip = rawText
    .replace(/\(?\b[1-9]\d{4}\b\)?/g, " ")
    .replace(/[()]/g, " ")
    .trim();

  const rawSegments = textNoZip
    .split(/[,;/]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const cleanedSegments: string[] = [];

  for (const seg of rawSegments) {
    if (DUSUN_NOISE_REGEX.test(seg)) {
      if (rawSegments.length > 1) {
        continue;
      }
      // Single comma-less segment starting with Dusun/Jl/etc.: keep remaining tokens
      const withoutNoise = seg
        .replace(
          /^(?:dusun|dsn\.?|dukuh|dk\.?|kampung|kp\.?|gang|gg\.?|jl\.?|jalan)\s+[^\s]+/i,
          ""
        )
        .replace(/\b(?:rt\s*\d+|rw\s*\d+|no\.?\s*\d+)\b/gi, "")
        .replace(/\s+/g, " ")
        .trim();
      const candidate = stripAdminPrefix(withoutNoise || seg);
      if (candidate.length >= 2) {
        cleanedSegments.push(candidate);
      }
      continue;
    }
    if (!village && /^(?:desa|ds\.?|kelurahan|kel\.?)\s+/i.test(seg)) {
      const cleaned = stripAdminPrefix(seg);
      if (cleaned.length >= 2) {
        village = cleaned;
        cleanedSegments.push(cleaned);
        continue;
      }
    }
    if (!district && /^(?:kecamatan|kec\.?)\s+/i.test(seg)) {
      const cleaned = stripAdminPrefix(seg);
      if (cleaned.length >= 2) {
        district = cleaned;
        cleanedSegments.push(cleaned);
        continue;
      }
    }
    if (
      !regency &&
      /^(?:kabupaten|kab\.?|kota\s+administrasi|kota\s+adm\.?|kota)\s+/i.test(
        seg
      )
    ) {
      const cleaned = stripAdminPrefix(seg);
      if (cleaned.length >= 2) {
        regency = cleaned;
        cleanedSegments.push(cleaned);
        continue;
      }
    }
    if (!province && /^(?:provinsi|prov\.?)\s+/i.test(seg)) {
      const cleaned = stripAdminPrefix(seg);
      if (cleaned.length >= 2) {
        province = cleaned;
        cleanedSegments.push(cleaned);
        continue;
      }
    }

    const stripped = stripAdminPrefix(seg);
    if (stripped.length >= 2) {
      cleanedSegments.push(stripped);
    }
  }

  return {
    postalCode,
    village,
    district,
    regency,
    province,
    cleanedSegments,
    rawText,
  };
}

function scoreDistrictCandidate(
  d: District,
  parsed: ParsedAddressInput
): number {
  let score = 0;
  const distLower = d.name.toLowerCase();
  const regLower = d.regency_name.toLowerCase();
  const provLower = d.province_name.toLowerCase();

  if (parsed.district) {
    const qDist = parsed.district.toLowerCase();
    if (distLower === qDist) score += 120;
    else if (distLower.includes(qDist) || qDist.includes(distLower)) score += 60;
  }

  if (parsed.regency) {
    const qReg = parsed.regency.toLowerCase();
    if (regLower.includes(qReg) || qReg.includes(stripAdminPrefix(regLower))) {
      score += 80;
    }
  }

  if (parsed.province) {
    const qProv = parsed.province.toLowerCase();
    if (provLower.includes(qProv)) score += 30;
  }

  for (const seg of parsed.cleanedSegments) {
    const s = seg.toLowerCase();
    if (distLower === s) score += 50;
    else if (distLower.includes(s)) score += 20;
    if (regLower.includes(s)) score += 35;
    if (provLower.includes(s)) score += 15;
    for (const token of s.split(/\s+/)) {
      if (token.length >= 3) {
        if (distLower === token) score += 25;
        else if (distLower.includes(token)) score += 10;
        if (regLower.includes(token)) score += 12;
      }
    }
  }

  if (parsed.postalCode && d.postal_codes.includes(parsed.postalCode)) {
    score += 70;
  }

  return score;
}

function scoreVillageCandidate(
  m: VillageSearchMatch,
  parsed: ParsedAddressInput
): number {
  let score = scoreDistrictCandidate(m.district, parsed);
  const vLower = m.village.name.toLowerCase();

  if (parsed.village) {
    const qV = parsed.village.toLowerCase();
    if (vLower === qV) score += 140;
    else if (vLower.includes(qV) || qV.includes(vLower)) score += 70;
  }

  for (const seg of parsed.cleanedSegments) {
    const s = seg.toLowerCase();
    if (vLower === s) score += 60;
    else if (vLower.includes(s)) score += 25;
    for (const token of s.split(/\s+/)) {
      if (token.length >= 3 && (vLower === token || vLower.includes(token))) {
        score += 20;
      }
    }
  }

  if (parsed.postalCode && m.village.postal_code === parsed.postalCode) {
    score += 100;
  }

  return score;
}

export async function resolveViaOpenResiDirectory(
  query: string,
  repo: Repository
): Promise<{
  district: District | null;
  postalCode: string | null;
  labelHint: string | null;
  matchedVillage: string | null;
}> {
  const cfg = getRuntimeConfig();
  if (!cfg.openresiBaseUrl) {
    return {
      district: null,
      postalCode: null,
      labelHint: null,
      matchedVillage: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (cfg.openresiApiKey) {
      headers["x-api-key"] = cfg.openresiApiKey;
      headers.Authorization = `Bearer ${cfg.openresiApiKey}`;
    }
    const res = await fetch(
      `${cfg.openresiBaseUrl}/api/locations?q=${encodeURIComponent(query)}&limit=5`,
      { headers, signal: controller.signal }
    );
    if (!res.ok) {
      return {
        district: null,
        postalCode: null,
        labelHint: null,
        matchedVillage: null,
      };
    }
    const json = (await res.json()) as {
      data?: Array<{
        village?: string;
        district?: string;
        subdistrict?: string;
        city?: string;
        province?: string;
        postal_code?: string;
        zip_code?: string;
        label?: string;
      }>;
    };
    const first = json.data?.[0];
    if (!first) {
      return {
        district: null,
        postalCode: null,
        labelHint: null,
        matchedVillage: null,
      };
    }

    const postalCode = first.postal_code ?? first.zip_code ?? null;
    const matchedVillage = first.village ?? first.subdistrict ?? null;
    const terms = [
      first.district ?? first.subdistrict ?? "",
      first.city ?? "",
    ]
      .join(" ")
      .replace(/\b(kec\.?|kab\.?|kota)\s*/gi, "")
      .trim();

    if (terms.length >= 2) {
      const matches = await repo.searchLocations(terms, 5);
      if (matches.length > 0) {
        return {
          district: matches[0],
          postalCode: postalCode ?? matches[0].postal_codes[0] ?? null,
          labelHint: first.label ?? terms,
          matchedVillage,
        };
      }
    }
    if (postalCode && /^\d{5}$/.test(postalCode)) {
      const byPostal = await repo.getDistrictsByPostalCode(postalCode);
      if (byPostal.length > 0) {
        return {
          district: byPostal[0],
          postalCode,
          labelHint: first.label ?? (terms || null),
          matchedVillage,
        };
      }
    }
    return {
      district: null,
      postalCode,
      labelHint: first.label ?? (terms || null),
      matchedVillage,
    };
  } catch {
    return {
      district: null,
      postalCode: null,
      labelHint: null,
      matchedVillage: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveCanonicalLocation(
  point: LocationPointInput,
  repo: Repository,
  cache?: CacheClient
): Promise<CanonicalLocationResult> {
  if (point.district_code) {
    const cKey = cacheKeys.district(point.district_code);
    let district = cache ? await cache.get<District>(cKey) : null;
    if (!district) {
      district = await repo.getDistrictByCode(point.district_code);
      if (district && cache) {
        await cache.set(cKey, district, DISTRICT_CACHE_TTL_SEC);
      }
    }
    if (!district) {
      throw new LocationResolutionError(
        `District code ${point.district_code} not found in master locations`
      );
    }
    const postalCode = point.postal_code ?? district.postal_codes[0] ?? null;
    return {
      district,
      postalCode,
      latitude: point.latitude ?? district.latitude,
      longitude: point.longitude ?? district.longitude,
    };
  }

  const hasAddressFields =
    Boolean(point.query) ||
    Boolean(point.village) ||
    Boolean(point.district) ||
    Boolean(point.regency);

  if (point.postal_code && !hasAddressFields) {
    const matches = cache
      ? await getCachedLocationData(
          cacheKeys.postalDistricts(point.postal_code),
          cache,
          () => repo.getDistrictsByPostalCode(point.postal_code!),
          { l1TtlSec: DISTRICT_CACHE_TTL_SEC, cacheEmpty: false }
        )
      : await repo.getDistrictsByPostalCode(point.postal_code);
    if (matches.length > 0) {
      const chosen = matches[0];
      return {
        district: chosen,
        postalCode: point.postal_code,
        latitude: point.latitude ?? chosen.latitude,
        longitude: point.longitude ?? chosen.longitude,
        warning:
          matches.length > 1
            ? `Postal code ${point.postal_code} maps to ${matches.length} districts; resolved to ${chosen.name} (${chosen.code}). Send district_code for exact precision.`
            : undefined,
      };
    }

    const cacheKey = cacheKeys.addressLookup(`postal:${point.postal_code}`);
    const cachedUnknown = cache
      ? await cache.get<CanonicalLocationResult>(cacheKey)
      : null;
    if (cachedUnknown) {
      return cachedUnknown;
    }

    const fallback = await resolveViaOpenResiDirectory(
      point.postal_code,
      repo
    );
    if (fallback.district) {
      const res: CanonicalLocationResult = {
        district: fallback.district,
        postalCode: point.postal_code,
        latitude: point.latitude ?? fallback.district.latitude,
        longitude: point.longitude ?? fallback.district.longitude,
        warning: `Postal code ${point.postal_code} auto-resolved via external directory to ${fallback.district.name}, ${fallback.district.regency_name} (${fallback.district.code}).`,
      };
      if (cache) await cache.set(cacheKey, res, LOCATION_CACHE_TTL_SEC);
      return res;
    }

    const syntheticPostal: District = {
      code: "000000",
      regency_code: "0000",
      province_code: "00",
      name: fallback.labelHint ?? `Postal ${point.postal_code}`,
      regency_name: "Indonesia",
      province_name: "Indonesia",
      postal_codes: [point.postal_code],
      latitude: point.latitude ?? null,
      longitude: point.longitude ?? null,
      search_text: `postal ${point.postal_code}`,
    };
    const passthroughRes: CanonicalLocationResult = {
      district: syntheticPostal,
      postalCode: point.postal_code,
      latitude: point.latitude ?? null,
      longitude: point.longitude ?? null,
      warning: `Postal code ${point.postal_code} is not in local master database; using direct postal passthrough.`,
    };
    if (cache) await cache.set(cacheKey, passthroughRes, 3600);
    return passthroughRes;
  }

  if (hasAddressFields) {
    const parsed = parseIndonesianAddressInput(point);
    const cacheKey = cacheKeys.addressLookup(
      JSON.stringify({
        p: parsed.postalCode,
        v: parsed.village,
        d: parsed.district,
        r: parsed.regency,
        pr: parsed.province,
        q: parsed.rawText.toLowerCase(),
      })
    );
    const cachedAddr = cache
      ? await cache.get<CanonicalLocationResult>(cacheKey)
      : null;
    if (cachedAddr) {
      return {
        ...cachedAddr,
        latitude: point.latitude ?? cachedAddr.latitude,
        longitude: point.longitude ?? cachedAddr.longitude,
      };
    }

    // 1. Try village + district/regency resolution when village hint is present
    if (parsed.village) {
      const vQuery = [parsed.village, parsed.district, parsed.regency]
        .filter(Boolean)
        .join(" ");
      const vMatches = await repo.searchVillages(vQuery, 10);
      if (vMatches.length > 0) {
        const ranked = [...vMatches].sort(
          (a, b) =>
            scoreVillageCandidate(b, parsed) - scoreVillageCandidate(a, parsed)
        );
        const best = ranked[0];
        const postalCode =
          parsed.postalCode ??
          best.village.postal_code ??
          best.district.postal_codes[0] ??
          null;
        const result: CanonicalLocationResult = {
          district: best.district,
          postalCode,
          matchedVillage: best.village.name,
          latitude: point.latitude ?? best.district.latitude,
          longitude: point.longitude ?? best.district.longitude,
          warning: `Resolved "${parsed.rawText}" to Desa/Kel. ${best.village.name}, Kec. ${best.district.name}, ${best.district.regency_name} (${best.district.code}${postalCode ? `, postal ${postalCode}` : ""}).`,
        };
        if (cache) await cache.set(cacheKey, result, LOCATION_CACHE_TTL_SEC);
        return result;
      }
    }

    // 2. Try explicit district + regency/province resolution
    if (parsed.district) {
      const dQuery = [parsed.district, parsed.regency, parsed.province]
        .filter(Boolean)
        .join(" ");
      const dMatches = await repo.searchLocations(dQuery, 10);
      if (dMatches.length > 0) {
        const ranked = [...dMatches].sort(
          (a, b) =>
            scoreDistrictCandidate(b, parsed) -
            scoreDistrictCandidate(a, parsed)
        );
        const best = ranked[0];
        const postalCode = parsed.postalCode ?? best.postal_codes[0] ?? null;
        const result: CanonicalLocationResult = {
          district: best,
          postalCode,
          latitude: point.latitude ?? best.latitude,
          longitude: point.longitude ?? best.longitude,
          warning: `Resolved "${parsed.rawText}" to Kec. ${best.name}, ${best.regency_name} (${best.code}${postalCode ? `, postal ${postalCode}` : ""}).`,
        };
        if (cache) await cache.set(cacheKey, result, LOCATION_CACHE_TTL_SEC);
        return result;
      }
    }

    // 3. Unstructured free-text fallback: search villages & districts using sliding segments / right-most terms
    const segs = parsed.cleanedSegments;
    const candidateQueries: string[] = [];
    const pushUniqueQuery = (q: string) => {
      const normalized = q.trim();
      if (normalized.length >= 2 && !candidateQueries.includes(normalized)) {
        candidateQueries.push(normalized);
      }
    };
    if (segs.length >= 2) {
      pushUniqueQuery(segs.slice(-2).join(" "));
      pushUniqueQuery(segs.slice(0, 2).join(" "));
      pushUniqueQuery(segs.join(" "));
      for (let i = segs.length - 1; i >= 0; i--) {
        pushUniqueQuery(segs[i]);
      }
    } else if (segs.length === 1) {
      pushUniqueQuery(segs[0]);
      // Strip leading dusun words in comma-less strings like "Dusun Kalisube Pasinggangan Banyumas"
      const words = segs[0]
        .replace(
          /\b(?:dusun|dsn\.?|dukuh|dk\.?|desa|ds\.?|kelurahan|kel\.?|kecamatan|kec\.?|kabupaten|kab\.?)\b/gi,
          " "
        )
        .replace(/\s+/g, " ")
        .trim()
        .split(" ")
        .filter((w) => w.length >= 2);
      if (words.length >= 2) {
        pushUniqueQuery(words.join(" "));
        pushUniqueQuery(words.slice(-2).join(" "));
        if (words.length >= 3) {
          pushUniqueQuery(words.slice(-3).join(" "));
        }
      }
    }

    for (const q of candidateQueries) {
      if (!q || q.length < 2) continue;

      const vMatches = await repo.searchVillages(q, 8);
      if (vMatches.length > 0) {
        const rankedV = [...vMatches].sort(
          (a, b) =>
            scoreVillageCandidate(b, parsed) - scoreVillageCandidate(a, parsed)
        );
        const topV = rankedV[0];
        if (scoreVillageCandidate(topV, parsed) > 0 || vMatches.length === 1) {
          const postalCode =
            parsed.postalCode ??
            topV.village.postal_code ??
            topV.district.postal_codes[0] ??
            null;
          const result: CanonicalLocationResult = {
            district: topV.district,
            postalCode,
            matchedVillage: topV.village.name,
            latitude: point.latitude ?? topV.district.latitude,
            longitude: point.longitude ?? topV.district.longitude,
            warning: `Resolved "${parsed.rawText}" to Desa/Kel. ${topV.village.name}, Kec. ${topV.district.name}, ${topV.district.regency_name} (${topV.district.code}${postalCode ? `, postal ${postalCode}` : ""}).`,
          };
          if (cache) await cache.set(cacheKey, result, LOCATION_CACHE_TTL_SEC);
          return result;
        }
      }

      const dMatches = await repo.searchLocations(q, 8);
      if (dMatches.length > 0) {
        const rankedD = [...dMatches].sort(
          (a, b) =>
            scoreDistrictCandidate(b, parsed) -
            scoreDistrictCandidate(a, parsed)
        );
        const bestD = rankedD[0];
        const postalCode = parsed.postalCode ?? bestD.postal_codes[0] ?? null;
        const result: CanonicalLocationResult = {
          district: bestD,
          postalCode,
          latitude: point.latitude ?? bestD.latitude,
          longitude: point.longitude ?? bestD.longitude,
          warning: `Resolved "${parsed.rawText}" to Kec. ${bestD.name}, ${bestD.regency_name} (${bestD.code}${postalCode ? `, postal ${postalCode}` : ""}).`,
        };
        if (cache) await cache.set(cacheKey, result, LOCATION_CACHE_TTL_SEC);
        return result;
      }
    }

    // 4. Degraded village fallback via OpenResi directory if primary TursoDB is degraded
    if (repo.isDegraded?.()) {
      const openresiQuery =
        parsed.village ?? parsed.cleanedSegments[0] ?? parsed.rawText;
      if (openresiQuery.length >= 3) {
        const ext = await resolveViaOpenResiDirectory(openresiQuery, repo);
        if (ext.district) {
          const postalCode =
            parsed.postalCode ??
            ext.postalCode ??
            ext.district.postal_codes[0] ??
            null;
          return {
            district: ext.district,
            postalCode,
            matchedVillage: ext.matchedVillage,
            latitude: point.latitude ?? ext.district.latitude,
            longitude: point.longitude ?? ext.district.longitude,
            warning: `Resolved "${parsed.rawText}" via degraded OpenResi fallback to Kec. ${ext.district.name}, ${ext.district.regency_name}.`,
          };
        }
        if (ext.postalCode || ext.labelHint) {
          const synthetic: District = {
            code: "000000",
            regency_code: "0000",
            province_code: "00",
            name: ext.labelHint ?? openresiQuery,
            regency_name: "Indonesia",
            province_name: "Indonesia",
            postal_codes: ext.postalCode ? [ext.postalCode] : [],
            latitude: point.latitude ?? null,
            longitude: point.longitude ?? null,
            search_text: parsed.rawText.toLowerCase(),
          };
          return {
            district: synthetic,
            postalCode: parsed.postalCode ?? ext.postalCode,
            matchedVillage: ext.matchedVillage,
            latitude: point.latitude ?? null,
            longitude: point.longitude ?? null,
            warning: `Degraded directory passthrough for "${parsed.rawText}" via OpenResi.`,
          };
        }
      }
    }

    // 5. Last resort: if postal_code was embedded in query, resolve via postal code
    if (parsed.postalCode) {
      return resolveCanonicalLocation(
        { postal_code: parsed.postalCode, latitude: point.latitude, longitude: point.longitude },
        repo,
        cache
      );
    }

    throw new LocationResolutionError(
      `Could not resolve Indonesian location from "${parsed.rawText}". Include a clearer kecamatan or desa name.`
    );
  }

  if (point.latitude !== undefined && point.longitude !== undefined) {
    const synthetic: District = {
      code: "000000",
      regency_code: "0000",
      province_code: "00",
      name: "Custom Coordinates",
      regency_name: "Indonesia",
      province_name: "Indonesia",
      postal_codes: [],
      latitude: point.latitude,
      longitude: point.longitude,
      search_text: "custom coordinates",
    };
    return {
      district: synthetic,
      postalCode: null,
      latitude: point.latitude,
      longitude: point.longitude,
    };
  }

  throw new LocationResolutionError(
    "Location point must specify district_code, postal_code, query/village/district, or latitude+longitude"
  );
}

export async function resolveVendorLocationId(params: {
  provider: ProviderId;
  district: District;
  explicitPostalCode: string | null;
  adapter: VendorAdapter;
  apiKey: string;
  baseUrl: string;
  signal: AbortSignal;
  cache: CacheClient;
  repo: Repository;
}): Promise<{ vendorLocationId: string; postalCode: string | null }> {
  const {
    provider,
    district,
    explicitPostalCode,
    adapter,
    apiKey,
    baseUrl,
    signal,
    cache,
    repo,
  } = params;

  if (district.code === "000000") {
    if (provider === "biteship") {
      return {
        vendorLocationId: explicitPostalCode ? `postal:${explicitPostalCode}` : "",
        postalCode: explicitPostalCode,
      };
    }
    if (explicitPostalCode) {
      if (provider === "openresi") {
        return {
          vendorLocationId: explicitPostalCode,
          postalCode: explicitPostalCode,
        };
      }
      if (provider === "rajaongkir") {
        const resolved = await adapter.resolveLocation(
          district,
          apiKey,
          baseUrl,
          signal
        );
        return {
          vendorLocationId: resolved.vendorLocationId,
          postalCode: resolved.postalCode ?? explicitPostalCode,
        };
      }
    }
    throw new VendorAdapterError(
      "location_not_found",
      `Provider ${provider} requires a resolved 6-digit district_code`
    );
  }

  if (provider === "openresi") {
    const postalCode = explicitPostalCode ?? district.postal_codes[0] ?? null;
    return {
      vendorLocationId: formatOpenResiLocation(district, postalCode),
      postalCode,
    };
  }

  if (provider === "apicoid") {
    return {
      vendorLocationId: district.code,
      postalCode: explicitPostalCode ?? district.postal_codes[0] ?? null,
    };
  }

  const l1Key = cacheKeys.locationMapping(provider, district.code);
  const cached = await cache.get<{
    vendorLocationId: string;
    postalCode: string | null;
  }>(l1Key);
  if (cached?.vendorLocationId) {
    return {
      vendorLocationId: cached.vendorLocationId,
      postalCode: explicitPostalCode ?? cached.postalCode,
    };
  }

  const dbMapping = await repo.getVendorLocationMapping(district.code, provider);
  if (dbMapping?.vendor_location_id) {
    const val = {
      vendorLocationId: dbMapping.vendor_location_id,
      postalCode:
        explicitPostalCode ??
        dbMapping.postal_code ??
        district.postal_codes[0] ??
        null,
    };
    await cache.set(l1Key, val, LOCATION_CACHE_TTL_SEC);
    return val;
  }

  const fallbackPostal = explicitPostalCode ?? district.postal_codes[0] ?? null;
  if (provider === "biteship" && fallbackPostal) {
    return {
      vendorLocationId: `postal:${fallbackPostal}`,
      postalCode: fallbackPostal,
    };
  }

  const resolved = await adapter.resolveLocation(
    district,
    apiKey,
    baseUrl,
    signal
  );

  await repo
    .upsertVendorLocationMapping({
      district_code: district.code,
      provider,
      vendor_location_id: resolved.vendorLocationId,
      vendor_label: resolved.vendorLabel,
      postal_code:
        resolved.postalCode ??
        explicitPostalCode ??
        district.postal_codes[0] ??
        null,
      confidence: resolved.confidence,
      verified: false,
    })
    .catch(() => undefined);

  const result = {
    vendorLocationId: resolved.vendorLocationId,
    postalCode:
      explicitPostalCode ??
      resolved.postalCode ??
      district.postal_codes[0] ??
      null,
  };
  await cache.set(l1Key, result, LOCATION_CACHE_TTL_SEC);
  return result;
}

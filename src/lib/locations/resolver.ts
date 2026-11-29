import { cacheKeys, type CacheClient } from "../cache";
import type { Repository } from "../storage";
import type {
  District,
  LocationPointInput,
  ProviderId,
} from "../types/domain";
import { VendorAdapterError, type VendorAdapter } from "../vendors";
import { formatOpenResiLocation } from "../vendors/openresi";

export interface CanonicalLocationResult {
  district: District;
  postalCode: string | null;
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

  if (point.postal_code) {
    const matches = await repo.getDistrictsByPostalCode(point.postal_code);
    if (matches.length === 0) {
      throw new LocationResolutionError(
        `Postal code ${point.postal_code} not found in master locations`
      );
    }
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
    "Location point must specify district_code, postal_code, or latitude+longitude"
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
        vendorLocationId: "",
        postalCode: explicitPostalCode,
      };
    }
    throw new VendorAdapterError(
      "location_not_found",
      `Provider ${provider} requires district_code or postal_code`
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

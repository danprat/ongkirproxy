import crypto from "node:crypto";
import type { WeightBucketMode } from "../config";
import type { ProviderId, RateRequestInput } from "../types/domain";

export function normalizeWeightBucket(
  weightGrams: number,
  mode: WeightBucketMode = "1kg"
): number {
  if (weightGrams <= 1000) {
    return 1000;
  }
  if (mode === "exact") {
    return weightGrams;
  }
  if (mode === "500g") {
    return Math.ceil(weightGrams / 500) * 500;
  }
  return Math.ceil(weightGrams / 1000) * 1000;
}

export const cacheKeys = {
  cacheEpoch(): string {
    return "ongkir:cache:epoch";
  },

  routeRate(params: {
    epoch: string;
    namespace: "regular" | "instant";
    originCode: string;
    destCode: string;
    weightBucketGrams: number;
    req: RateRequestInput;
  }): string {
    const { epoch, namespace, originCode, destCode, weightBucketGrams, req } =
      params;

    const providerScope = req.provider
      ? `${req.allow_fallback ? "pref" : "only"}:${req.provider}`
      : "auto";

    const normalized =
      namespace === "instant"
        ? {
            e: epoch,
            ns: "instant",
            o: originCode,
            d: destCode,
            ol:
              req.origin.latitude !== undefined &&
              req.origin.longitude !== undefined
                ? `${req.origin.latitude.toFixed(3)},${req.origin.longitude.toFixed(3)}`
                : null,
            dl:
              req.destination.latitude !== undefined &&
              req.destination.longitude !== undefined
                ? `${req.destination.latitude.toFixed(3)},${req.destination.longitude.toFixed(3)}`
                : null,
            w: req.weight_grams,
            c: req.couriers
              ? [...req.couriers].map((s) => s.toLowerCase()).sort()
              : null,
            ps: providerScope,
          }
        : {
            e: epoch,
            ns: "regular",
            o: originCode,
            d: destCode,
            wb: weightBucketGrams,
            dim: req.dimensions ?? null,
            ins: Boolean(req.insurance),
            val: req.insurance ? req.item_value ?? 100000 : null,
            ps: providerScope,
          };

    const digest = crypto
      .createHash("sha256")
      .update(JSON.stringify(normalized))
      .digest("hex")
      .slice(0, 32);
    return `ongkir:route:${namespace}:v${epoch}:${digest}`;
  },

  district(code: string): string {
    return `ongkir:loc:dist:${code}`;
  },

  postalDistricts(postalCode: string): string {
    return `ongkir:loc:postal:v1:${postalCode}`;
  },

  locationsProvinces(): string {
    return "ongkir:loc:provinces:v1";
  },

  locationsRegencies(provinceCode?: string): string {
    return `ongkir:loc:regencies:v1:${provinceCode ?? "all"}`;
  },

  locationsDistricts(regencyCode: string): string {
    return `ongkir:loc:districts:v1:${regencyCode}`;
  },

  locationsDistrictsPage(limit: number, offset: number): string {
    return `ongkir:loc:districts:v1:page:${limit}:${offset}`;
  },

  locationsSearch(normalizedQuery: string, limit: number): string {
    const hash = crypto
      .createHash("sha256")
      .update(normalizedQuery)
      .digest("hex")
      .slice(0, 24);
    return `ongkir:loc:search:v1:${limit}:${hash}`;
  },

  addressLookup(normalizedQuery: string): string {
    const hash = crypto
      .createHash("sha256")
      .update(normalizedQuery)
      .digest("hex")
      .slice(0, 24);
    return `ongkir:loc:addr:${hash}`;
  },

  locationMapping(provider: ProviderId, districtCode: string): string {
    return `ongkir:locmap:${provider}:${districtCode}`;
  },

  keyCooldown(provider: ProviderId, keyId: string): string {
    return `ongkir:cooldown:${provider}:${keyId}`;
  },

  providerCircuitOpen(provider: ProviderId): string {
    return `ongkir:cb:open:${provider}`;
  },

  providerCircuitFailures(provider: ProviderId): string {
    return `ongkir:cb:fail:${provider}`;
  },

  roundRobinCursor(provider: ProviderId): string {
    return `ongkir:rr:${provider}`;
  },

  dailyQuota(keyId: string, date = new Date()): string {
    const day = date.toISOString().slice(0, 10);
    return `ongkir:quota:day:${keyId}:${day}`;
  },

  monthlyQuota(keyId: string, date = new Date()): string {
    const month = date.toISOString().slice(0, 7);
    return `ongkir:quota:month:${keyId}:${month}`;
  },

  clientKeyAuth(keyHash: string): string {
    return `ongkir:auth:client:${keyHash}`;
  },

  clientRateLimit(clientKeyId: string, nowMs = Date.now()): string {
    const minuteBucket = Math.floor(nowMs / 60_000);
    return `ongkir:ratelimit:${clientKeyId}:${minuteBucket}`;
  },

  loginRateLimit(ip: string): string {
    return `ongkir:auth:login:${ip}`;
  },
};

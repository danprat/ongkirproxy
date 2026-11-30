import crypto from "node:crypto";
import {
  cacheKeys,
  getCacheClient,
  normalizeWeightBucket,
  type CacheClient,
} from "../cache";
import { getRuntimeConfig } from "../config";
import { decryptSecret, maskSecret } from "../crypto";
import {
  LocationResolutionError,
  resolveCanonicalLocation,
  resolveVendorLocationId,
  type CanonicalLocationResult,
} from "../locations/resolver";
import {
  getRepository,
  type CachedRoutePayload,
  type Repository,
} from "../storage";
import type {
  FallbackAttempt,
  NormalizedRate,
  ProviderConfig,
  ProviderId,
  RateRequestInput,
  ServiceType,
  UnifiedRatesResponse,
  VendorApiKey,
} from "../types/domain";
import {
  OPENRESI_SUPPORTED_SET,
  VendorAdapterError,
  getVendorAdapter,
  includesInstantCourier,
  isInstantOnlyRequest,
  normalizeCourierCode,
} from "../vendors";
import {
  getProviderCircuitState,
  isCircuitTripError,
  recordProviderCircuitFailure,
  recordProviderCircuitSuccess,
} from "./circuit-breaker";
import {
  recordKeyFailure,
  recordKeySuccess,
  selectCandidateKeys,
} from "./key-pool";
import { runSingleflight } from "./singleflight";

export class OrchestratorError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly fallbackChain: FallbackAttempt[];

  constructor(
    statusCode: number,
    code: string,
    message: string,
    fallbackChain: FallbackAttempt[] = []
  ) {
    super(message);
    this.name = "OrchestratorError";
    this.statusCode = statusCode;
    this.code = code;
    this.fallbackChain = fallbackChain;
  }
}

export interface CalculateRatesOptions {
  clientKeyId?: string | null;
  allowedProviders?: ProviderId[] | null;
  endpoint?: string;
  repo?: Repository;
  cache?: CacheClient;
  totalBudgetMs?: number;
}

const DEGRADED_MODE_WARNING =
  "Service operating in degraded fallback mode (storage/cache quota or outage); live shipping rates remain active.";

function buildInputLabel(point: RateRequestInput["origin"]): string {
  if (point.district_code) return `district:${point.district_code}`;
  if (point.postal_code) return `postal:${point.postal_code}`;
  if (point.query) return `query:${point.query.slice(0, 60)}`;
  if (point.village || point.district) {
    return `addr:${[point.village, point.district, point.regency].filter(Boolean).join(", ").slice(0, 60)}`;
  }
  return `coords:${point.latitude},${point.longitude}`;
}

function filterAndSortRates(
  rates: NormalizedRate[],
  requestedCourierSet: Set<string> | null,
  requestedServiceSet: Set<ServiceType> | null
): NormalizedRate[] {
  let out = rates;
  if (requestedCourierSet) {
    out = out.filter((r) => requestedCourierSet.has(r.courier_code));
  }
  if (requestedServiceSet) {
    out = out.filter((r) => requestedServiceSet.has(r.service_type));
  }
  return [...out].sort((a, b) => a.price - b.price);
}

async function resolveCacheEpoch(
  cache: CacheClient,
  repo: Repository
): Promise<string> {
  const cached = await cache.get<string>(cacheKeys.cacheEpoch());
  if (cached) return cached;
  const dbEpoch = await repo.getCacheEpoch();
  await cache.set(cacheKeys.cacheEpoch(), dbEpoch, 300);
  return dbEpoch;
}

const OPENRESI_ENV_VIRTUAL_KEY_ID = "__openresi_env__";

interface UpstreamFetchOutcome {
  payload: CachedRoutePayload;
  vendorKeyId: string | null;
  fallbackChain: FallbackAttempt[];
  raw?: unknown;
}

export async function calculateUnifiedRates(
  input: RateRequestInput,
  options: CalculateRatesOptions = {}
): Promise<UnifiedRatesResponse> {
  const startedAt = Date.now();
  const requestId = `req_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const cfg = getRuntimeConfig();
  const repo = options.repo ?? getRepository();
  const cache = options.cache ?? getCacheClient();
  const totalBudgetMs = options.totalBudgetMs ?? cfg.totalTimeoutBudgetMs;
  const deadline = startedAt + totalBudgetMs;

  const warnings: string[] = [];

  // 1. Resolve canonical origin & destination (cached in L1 for 24h)
  let originResolved: CanonicalLocationResult;
  let destResolved: CanonicalLocationResult;
  try {
    [originResolved, destResolved] = await Promise.all([
      resolveCanonicalLocation(input.origin, repo, cache),
      resolveCanonicalLocation(input.destination, repo, cache),
    ]);
  } catch (err) {
    if (err instanceof LocationResolutionError) {
      throw new OrchestratorError(400, "LOCATION_NOT_FOUND", err.message, []);
    }
    throw err;
  }

  if (originResolved.warning) warnings.push(originResolved.warning);
  if (destResolved.warning) warnings.push(destResolved.warning);
  if (repo.isDegraded?.() || cache.isDegraded?.()) {
    warnings.push(DEGRADED_MODE_WARNING);
  }

  // 2. Smart Cache Key Derivation (Unfiltered Regular Route + Weight Bucketing)
  const instantOnly = isInstantOnlyRequest(input.couriers);
  const hasInstant = includesInstantCourier(input.couriers);
  const namespace: "regular" | "instant" =
    instantOnly || hasInstant ? "instant" : "regular";

  const weightBucketGrams =
    namespace === "regular"
      ? normalizeWeightBucket(input.weight_grams, cfg.weightBucketMode)
      : input.weight_grams;

  const requestedCourierSet =
    input.couriers && input.couriers.length > 0
      ? new Set(input.couriers.map(normalizeCourierCode))
      : null;
  const requestedServiceSet =
    input.service_types && input.service_types.length > 0
      ? new Set(input.service_types)
      : null;

  const routeOriginId =
    originResolved.district.code === "000000" && originResolved.postalCode
      ? `postal:${originResolved.postalCode}`
      : originResolved.district.code;
  const routeDestId =
    destResolved.district.code === "000000" && destResolved.postalCode
      ? `postal:${destResolved.postalCode}`
      : destResolved.district.code;

  const epoch = await resolveCacheEpoch(cache, repo);
  const routeKey = cacheKeys.routeRate({
    epoch,
    namespace,
    originCode: routeOriginId,
    destCode: routeDestId,
    weightBucketGrams,
    req: input,
  });

  // 3. L1 (Upstash/Memory) -> L2 (Turso 7d) Read Path
  if (!input.bypass_cache && !input.include_raw) {
    const l1 = await cache.get<CachedRoutePayload>(routeKey);
    if (l1 && l1.expires_at_ms > Date.now()) {
      const filtered = filterAndSortRates(
        l1.rates,
        requestedCourierSet,
        requestedServiceSet
      );
      if (filtered.length > 0) {
        const latencyMs = Date.now() - startedAt;
        const ttlSec = Math.max(
          0,
          Math.floor((l1.expires_at_ms - Date.now()) / 1000)
        );
        const response: UnifiedRatesResponse = {
          success: true,
          meta: {
            request_id: requestId,
            provider: l1.provider,
            vendor_key_label: l1.vendor_key_label,
            cached: true,
            cache_layer: "l1",
            cache_ttl_sec: ttlSec,
            weight_bucket_grams: l1.weight_bucket_grams,
            latency_ms: latencyMs,
            fallback_chain: [],
            warnings: Array.from(new Set([...l1.warnings, ...warnings])),
          },
          data: {
            origin: l1.origin,
            destination: l1.destination,
            weight_grams: input.weight_grams,
            rates: filtered,
          },
        };

        void repo
          .appendRequestLog({
            request_id: requestId,
            client_key_id: options.clientKeyId ?? null,
            endpoint: options.endpoint ?? "/api/v1/rates",
            origin_input: buildInputLabel(input.origin),
            destination_input: buildInputLabel(input.destination),
            weight_grams: input.weight_grams,
            requested_couriers: input.couriers ?? null,
            provider_used: l1.provider,
            vendor_key_id: null,
            cached: true,
            cache_layer: "l1",
            status_code: 200,
            latency_ms: latencyMs,
            rates_count: filtered.length,
            fallback_chain: [],
            error_message: null,
          })
          .catch(() => undefined);

        return response;
      }
    }

    if (namespace === "regular") {
      const l2 = await repo.getL2RateCache(routeKey);
      if (l2) {
        const filtered = filterAndSortRates(
          l2.payload.rates,
          requestedCourierSet,
          requestedServiceSet
        );
        if (filtered.length > 0) {
          const remainingL2Sec = Math.max(
            1,
            Math.floor((Date.parse(l2.expires_at) - Date.now()) / 1000)
          );
          const l1RewarmSec = Math.min(cfg.rateCacheL1TtlSec, remainingL2Sec);
          const rewarmPayload: CachedRoutePayload = {
            ...l2.payload,
            expires_at_ms: Date.now() + l1RewarmSec * 1000,
          };
          await cache.set(routeKey, rewarmPayload, l1RewarmSec);

          const latencyMs = Date.now() - startedAt;
          const response: UnifiedRatesResponse = {
            success: true,
            meta: {
              request_id: requestId,
              provider: l2.payload.provider,
              vendor_key_label: l2.payload.vendor_key_label,
              cached: true,
              cache_layer: "l2",
              cache_ttl_sec: remainingL2Sec,
              weight_bucket_grams: l2.payload.weight_bucket_grams,
              latency_ms: latencyMs,
              fallback_chain: [],
              warnings: Array.from(
                new Set([...l2.payload.warnings, ...warnings])
              ),
            },
            data: {
              origin: l2.payload.origin,
              destination: l2.payload.destination,
              weight_grams: input.weight_grams,
              rates: filtered,
            },
          };

          void repo
            .appendRequestLog({
              request_id: requestId,
              client_key_id: options.clientKeyId ?? null,
              endpoint: options.endpoint ?? "/api/v1/rates",
              origin_input: buildInputLabel(input.origin),
              destination_input: buildInputLabel(input.destination),
              weight_grams: input.weight_grams,
              requested_couriers: input.couriers ?? null,
              provider_used: l2.payload.provider,
              vendor_key_id: null,
              cached: true,
              cache_layer: "l2",
              status_code: 200,
              latency_ms: latencyMs,
              rates_count: filtered.length,
              fallback_chain: [],
              error_message: null,
            })
            .catch(() => undefined);

          return response;
        }
      }
    }
  }

  // 4. Upstream Fetch Execution (wrapped in Singleflight Coalescing on cacheable calls)
  const executeUpstream = async (): Promise<UpstreamFetchOutcome> => {
    const fallbackChain: FallbackAttempt[] = [];
    const allConfigs = await repo.listProviderConfigs();
    let candidates: ProviderConfig[] = allConfigs.filter((p) => p.enabled);

    if (options.allowedProviders && options.allowedProviders.length > 0) {
      const allowedSet = new Set(options.allowedProviders);
      candidates = candidates.filter((p) => allowedSet.has(p.provider));
    }

    if (input.provider) {
      const forced = allConfigs.find((p) => p.provider === input.provider);
      if (!forced || !forced.enabled) {
        throw new OrchestratorError(
          400,
          "PROVIDER_DISABLED",
          `Requested provider '${input.provider}' is disabled or not permitted`,
          []
        );
      }
      candidates = input.allow_fallback
        ? [forced, ...candidates.filter((p) => p.provider !== forced.provider)]
        : [forced];
    }

    if (instantOnly) {
      const instantCapable: ProviderConfig[] = [];
      for (const c of candidates) {
        if (c.supports_instant) {
          instantCapable.push(c);
        } else {
          fallbackChain.push({
            provider: c.provider,
            status: "skipped",
            error_code: "CAPABILITY_UNSUPPORTED",
            error_message: `${c.display_name} does not support instant couriers`,
            latency_ms: 0,
            action: "skipped_non_instant_provider",
          });
        }
      }
      candidates = instantCapable;
    } else if (hasInstant && !input.provider) {
      candidates = [...candidates].sort(
        (a, b) =>
          Number(b.supports_instant) - Number(a.supports_instant) ||
          a.priority - b.priority
      );
    }

    if (candidates.length === 0) {
      throw new OrchestratorError(
        503,
        "NO_ELIGIBLE_PROVIDERS",
        "No enabled vendors can serve this shipping request",
        fallbackChain
      );
    }

    // For regular/cargo routes, request ALL default couriers at bucketed weight so 1 call feeds all filters
    const vendorRequest: RateRequestInput =
      namespace === "regular"
        ? {
            ...input,
            couriers: undefined,
            weight_grams: weightBucketGrams,
          }
        : input;

    for (const providerCfg of candidates) {
      const remainingBudget = deadline - Date.now();
      if (remainingBudget < 350) {
        fallbackChain.push({
          provider: providerCfg.provider,
          status: "skipped",
          error_code: "TIMEOUT_BUDGET_EXHAUSTED",
          error_message: `Remaining gateway budget (${remainingBudget}ms) too low`,
          latency_ms: 0,
          action: "budget_guard_stop",
        });
        break;
      }

      if (providerCfg.provider === "openresi") {
        if (!providerCfg.base_url?.trim()) {
          fallbackChain.push({
            provider: providerCfg.provider,
            status: "skipped",
            error_code: "NO_BASE_URL",
            error_message: "OpenResi base_url is not configured",
            latency_ms: 0,
            action: "failover_next_vendor",
          });
          continue;
        }

        if (requestedCourierSet && requestedCourierSet.size > 0) {
          const supportedCount = [...requestedCourierSet].filter((c) =>
            OPENRESI_SUPPORTED_SET.has(c)
          ).length;
          if (
            supportedCount === 0 ||
            (requestedCourierSet.size <= 2 &&
              supportedCount < requestedCourierSet.size)
          ) {
            fallbackChain.push({
              provider: providerCfg.provider,
              status: "skipped",
              error_code: "COURIER_UNSUPPORTED",
              error_message: `OpenResi does not cover requested courier(s): ${[...requestedCourierSet].join(", ")}`,
              latency_ms: 0,
              action: "skipped_unsupported_courier",
            });
            continue;
          }
        }

        const checkCircuit =
          !input.provider || input.allow_fallback !== false;
        if (checkCircuit) {
          const cb = await getProviderCircuitState("openresi", cache);
          if (cb.open) {
            fallbackChain.push({
              provider: providerCfg.provider,
              status: "skipped",
              error_code: "CIRCUIT_OPEN",
              error_message: `OpenResi circuit open (${cb.cooldown_ttl_sec}s remaining): ${cb.reason ?? "consecutive failures"}`,
              latency_ms: 0,
              action: "circuit_breaker_open",
            });
            continue;
          }
        }
      }

      const vendorKeys = await repo.listVendorKeys(providerCfg.provider);
      let eligibleKeys: VendorApiKey[];
      let skippedReasons: Array<{
        key_id: string;
        key_label: string;
        key_masked: string;
        reason: string;
      }>;

      if (providerCfg.provider === "openresi" && vendorKeys.length === 0) {
        eligibleKeys = [
          {
            id: OPENRESI_ENV_VIRTUAL_KEY_ID,
            provider: "openresi",
            label: cfg.openresiApiKey
              ? "OpenResi Env Key"
              : "OpenResi Keyless",
            encrypted_key: "",
            key_masked: cfg.openresiApiKey
              ? maskSecret(cfg.openresiApiKey)
              : "keyless",
            status: "active",
            priority: 1,
            daily_limit: null,
            monthly_limit: null,
            usage_today: 0,
            usage_month: 0,
            cooldown_until: null,
            last_used_at: null,
            last_error: null,
            last_error_at: null,
            metadata: { mock_behavior: "default" },
            created_at: providerCfg.updated_at,
            updated_at: providerCfg.updated_at,
          },
        ];
        skippedReasons = [];
      } else {
        const selected = await selectCandidateKeys(
          providerCfg,
          vendorKeys,
          cache,
          repo
        );
        eligibleKeys = selected.eligibleKeys;
        skippedReasons = selected.skippedReasons;
      }

      for (const skip of skippedReasons) {
        fallbackChain.push({
          provider: providerCfg.provider,
          key_id: skip.key_id,
          key_label: skip.key_label,
          key_masked: skip.key_masked,
          status: "skipped",
          error_message: skip.reason,
          latency_ms: 0,
          action: "key_pool_skipped",
        });
      }

      if (eligibleKeys.length === 0) {
        fallbackChain.push({
          provider: providerCfg.provider,
          status: "skipped",
          error_code: "NO_ACTIVE_KEYS",
          error_message: `No active/non-cooldown keys left for ${providerCfg.provider}`,
          latency_ms: 0,
          action: "failover_next_vendor",
        });
        continue;
      }

      const maxKeyAttempts = Math.min(eligibleKeys.length, 3);
      for (let i = 0; i < maxKeyAttempts; i++) {
        const key = eligibleKeys[i];
        const attemptRemaining = deadline - Date.now();
        if (attemptRemaining < 350) break;

        const attemptStart = Date.now();
        const attemptTimeoutMs = Math.min(
          providerCfg.timeout_ms,
          attemptRemaining
        );
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);

        const isVirtualKey = key.id === OPENRESI_ENV_VIRTUAL_KEY_ID;
        try {
          const plaintextKey = isVirtualKey
            ? cfg.openresiApiKey ?? ""
            : decryptSecret(key.encrypted_key);
          const adapter = getVendorAdapter(providerCfg.provider, {
            mockBehavior: key.metadata?.mock_behavior,
          });

          const [originLoc, destLoc] = await Promise.all([
            resolveVendorLocationId({
              provider: providerCfg.provider,
              district: originResolved.district,
              explicitPostalCode: originResolved.postalCode,
              adapter,
              apiKey: plaintextKey,
              baseUrl: providerCfg.base_url,
              signal: controller.signal,
              cache,
              repo,
            }),
            resolveVendorLocationId({
              provider: providerCfg.provider,
              district: destResolved.district,
              explicitPostalCode: destResolved.postalCode,
              adapter,
              apiKey: plaintextKey,
              baseUrl: providerCfg.base_url,
              signal: controller.signal,
              cache,
              repo,
            }),
          ]);

          const fetchResult = await adapter.fetchRates(
            {
              request: vendorRequest,
              originDistrict: originResolved.district,
              destinationDistrict: destResolved.district,
              originVendorLocationId: originLoc.vendorLocationId,
              destinationVendorLocationId: destLoc.vendorLocationId,
              originPostalCode: originLoc.postalCode,
              destinationPostalCode: destLoc.postalCode,
              originLat: originResolved.latitude,
              originLng: originResolved.longitude,
              destinationLat: destResolved.latitude,
              destinationLng: destResolved.longitude,
            },
            plaintextKey,
            providerCfg.base_url,
            controller.signal
          );

          const unfilteredRates = [...fetchResult.rates].sort(
            (a, b) => a.price - b.price
          );
          const matchingRates = filterAndSortRates(
            unfilteredRates,
            requestedCourierSet,
            requestedServiceSet
          );

          if (providerCfg.provider === "openresi") {
            const distinctCouriers = new Set(
              unfilteredRates.map((r) => r.courier_code)
            );
            if (
              requestedCourierSet &&
              requestedCourierSet.size > 0 &&
              requestedCourierSet.size <= 2
            ) {
              const missing = [...requestedCourierSet].filter(
                (c) => !distinctCouriers.has(c)
              );
              if (missing.length > 0) {
                throw new VendorAdapterError(
                  "incomplete_rates",
                  `OpenResi missing requested courier(s): ${missing.join(", ")}`
                );
              }
            } else if (distinctCouriers.size < 3) {
              throw new VendorAdapterError(
                "incomplete_rates",
                `OpenResi returned only ${distinctCouriers.size} courier(s) (${[...distinctCouriers].join(", ") || "none"}); minimum 3 required`
              );
            }
          }

          if (matchingRates.length === 0) {
            throw new VendorAdapterError(
              "empty_rates",
              `${providerCfg.provider} returned 0 rates after courier/service filtering`
            );
          }

          const attemptLatency = Date.now() - attemptStart;
          fallbackChain.push({
            provider: providerCfg.provider,
            ...(isVirtualKey ? {} : { key_id: key.id }),
            key_label: key.label,
            key_masked: key.key_masked,
            status: "success",
            http_status: 200,
            latency_ms: attemptLatency,
          });

          if (!isVirtualKey) {
            await recordKeySuccess(key, cache, repo);
          }
          if (providerCfg.provider === "openresi") {
            await recordProviderCircuitSuccess("openresi", cache);
          }

          const containsInstant = unfilteredRates.some(
            (r) => r.service_type === "instant" || r.service_type === "sameday"
          );
          const l1TtlSec =
            namespace === "instant" || containsInstant
              ? cfg.rateCacheTtlInstantSec
              : cfg.rateCacheL1TtlSec;

          const cachedPayload: CachedRoutePayload = {
            provider: providerCfg.provider,
            vendor_key_label: key.label,
            origin: {
              district_code: originResolved.district.code,
              district_name: originResolved.district.name,
              regency_name: originResolved.district.regency_name,
              province_name: originResolved.district.province_name,
              postal_code: originLoc.postalCode,
              ...(originResolved.matchedVillage
                ? { matched_village: originResolved.matchedVillage }
                : {}),
              latitude: originResolved.latitude,
              longitude: originResolved.longitude,
            },
            destination: {
              district_code: destResolved.district.code,
              district_name: destResolved.district.name,
              regency_name: destResolved.district.regency_name,
              province_name: destResolved.district.province_name,
              postal_code: destLoc.postalCode,
              ...(destResolved.matchedVillage
                ? { matched_village: destResolved.matchedVillage }
                : {}),
              latitude: destResolved.latitude,
              longitude: destResolved.longitude,
            },
            weight_bucket_grams: weightBucketGrams,
            rates: unfilteredRates,
            warnings,
            expires_at_ms: Date.now() + l1TtlSec * 1000,
          };

          await cache.set(routeKey, cachedPayload, l1TtlSec);

          if (namespace === "regular") {
            await repo
              .setL2RateCache(
                routeKey,
                providerCfg.provider,
                cachedPayload,
                cfg.rateCacheL2TtlSec
              )
              .catch(() => undefined);
          }

          return {
            payload: cachedPayload,
            vendorKeyId: isVirtualKey ? null : key.id,
            fallbackChain,
            raw: fetchResult.raw,
          };
        } catch (rawErr) {
          const err =
            rawErr instanceof VendorAdapterError
              ? rawErr
              : (rawErr as Error)?.name === "AbortError"
              ? new VendorAdapterError(
                  "timeout",
                  `${providerCfg.provider} exceeded ${attemptTimeoutMs}ms timeout`
                )
              : new VendorAdapterError(
                  "network",
                  (rawErr as Error)?.message ?? "Unknown adapter error"
                );

          const isOpenResiServerFault =
            providerCfg.provider === "openresi" &&
            (err.kind === "timeout" ||
              err.kind === "upstream_5xx" ||
              err.kind === "network");

          let action =
            isVirtualKey || isOpenResiServerFault
              ? "failover_next_vendor"
              : await recordKeyFailure(key, err, cache, repo);

          if (providerCfg.provider === "openresi" && isCircuitTripError(err)) {
            const cbRes = await recordProviderCircuitFailure(
              "openresi",
              err.message,
              cache
            );
            if (cbRes.openedNow) {
              action = "circuit_breaker_tripped";
            }
          }

          fallbackChain.push({
            provider: providerCfg.provider,
            ...(isVirtualKey ? {} : { key_id: key.id }),
            key_label: key.label,
            key_masked: key.key_masked,
            status: "error",
            http_status: err.httpStatus,
            error_code: err.kind.toUpperCase(),
            error_message: err.message,
            latency_ms: Date.now() - attemptStart,
            action,
          });

          if (!err.retryNextKey || isOpenResiServerFault) {
            break;
          }
        } finally {
          clearTimeout(timer);
        }
      }
    }

    const totalLatency = Date.now() - startedAt;
    const timedOut = fallbackChain.some(
      (f) =>
        f.error_code === "TIMEOUT" ||
        f.error_code === "TIMEOUT_BUDGET_EXHAUSTED"
    );
    const statusCode = timedOut ? 504 : 502;
    const message =
      "All upstream courier providers failed or exhausted available API keys";

    void repo
      .appendRequestLog({
        request_id: requestId,
        client_key_id: options.clientKeyId ?? null,
        endpoint: options.endpoint ?? "/api/v1/rates",
        origin_input: buildInputLabel(input.origin),
        destination_input: buildInputLabel(input.destination),
        weight_grams: input.weight_grams,
        requested_couriers: input.couriers ?? null,
        provider_used: null,
        vendor_key_id: null,
        cached: false,
        cache_layer: "miss",
        status_code: statusCode,
        latency_ms: totalLatency,
        rates_count: 0,
        fallback_chain: fallbackChain,
        error_message: message,
      })
      .catch(() => undefined);

    throw new OrchestratorError(
      statusCode,
      "ALL_PROVIDERS_FAILED",
      message,
      fallbackChain
    );
  };

  // Coalesce concurrent requests on the same cacheable route unless bypass_cache or include_raw
  const shouldCoalesce = !input.bypass_cache && !input.include_raw;
  const sfKey = `${repo.backendName}:${routeKey}:${options.allowedProviders?.join(",") ?? "all"}`;

  const { value: outcome, coalesced } = shouldCoalesce
    ? await runSingleflight(sfKey, executeUpstream)
    : { value: await executeUpstream(), coalesced: false };

  const finalRates = filterAndSortRates(
    outcome.payload.rates,
    requestedCourierSet,
    requestedServiceSet
  );

  if (finalRates.length === 0) {
    throw new OrchestratorError(
      502,
      "EMPTY_FILTERED_RATES",
      "No rates matched the requested courier/service filter",
      outcome.fallbackChain
    );
  }

  const totalLatency = Date.now() - startedAt;
  const l1TtlRemaining = Math.max(
    0,
    Math.floor((outcome.payload.expires_at_ms - Date.now()) / 1000)
  );

  void repo
    .appendRequestLog({
      request_id: requestId,
      client_key_id: options.clientKeyId ?? null,
      endpoint: options.endpoint ?? "/api/v1/rates",
      origin_input: buildInputLabel(input.origin),
      destination_input: buildInputLabel(input.destination),
      weight_grams: input.weight_grams,
      requested_couriers: input.couriers ?? null,
      provider_used: outcome.payload.provider,
      vendor_key_id: coalesced ? null : outcome.vendorKeyId,
      cached: coalesced,
      cache_layer: coalesced ? "l1" : "miss",
      status_code: 200,
      latency_ms: totalLatency,
      rates_count: finalRates.length,
      fallback_chain: coalesced ? [] : outcome.fallbackChain,
      error_message: null,
    })
    .catch(() => undefined);

  return {
    success: true,
    meta: {
      request_id: requestId,
      provider: outcome.payload.provider,
      vendor_key_label: outcome.payload.vendor_key_label,
      cached: coalesced,
      cache_layer: coalesced ? "l1" : "miss",
      cache_ttl_sec: l1TtlRemaining,
      weight_bucket_grams: outcome.payload.weight_bucket_grams,
      latency_ms: totalLatency,
      fallback_chain: coalesced ? [] : outcome.fallbackChain,
      warnings: Array.from(
        new Set([
          ...outcome.payload.warnings,
          ...warnings,
          ...(repo.isDegraded?.() || cache.isDegraded?.()
            ? [DEGRADED_MODE_WARNING]
            : []),
        ])
      ),
    },
    data: {
      origin: outcome.payload.origin,
      destination: outcome.payload.destination,
      weight_grams: input.weight_grams,
      rates: finalRates,
      ...(input.include_raw ? { raw: outcome.raw } : {}),
    },
  };
}

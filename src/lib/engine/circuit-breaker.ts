import { cacheKeys, type CacheClient } from "../cache";
import { getRuntimeConfig } from "../config";
import type { ProviderCircuitState, ProviderId } from "../types/domain";
import type { VendorAdapterError } from "../vendors/errors";

interface CircuitOpenEntry {
  reason: string;
  opened_at: string;
}

export function isCircuitTripError(err: VendorAdapterError): boolean {
  switch (err.kind) {
    case "timeout":
    case "upstream_5xx":
    case "network":
    case "rate_limit":
    case "auth_invalid":
      return true;
    case "incomplete_rates":
    case "empty_rates":
    case "location_not_found":
    case "bad_request":
      return false;
  }
}

export async function getProviderCircuitState(
  provider: ProviderId,
  cache: CacheClient
): Promise<ProviderCircuitState> {
  const openKey = cacheKeys.providerCircuitOpen(provider);
  const failKey = cacheKeys.providerCircuitFailures(provider);

  const [openEntry, failRaw, openTtl] = await Promise.all([
    cache.get<CircuitOpenEntry>(openKey),
    cache.get<number | string>(failKey),
    cache.ttl(openKey),
  ]);

  const consecutiveFailures =
    typeof failRaw === "number"
      ? failRaw
      : typeof failRaw === "string"
      ? Number.parseInt(failRaw, 10) || 0
      : 0;

  const open = Boolean(openEntry) && (openTtl > 0 || openTtl === -1);
  return {
    open,
    cooldown_ttl_sec: open && openTtl > 0 ? openTtl : 0,
    consecutive_failures: consecutiveFailures,
    reason: openEntry?.reason ?? null,
  };
}

export async function recordProviderCircuitSuccess(
  provider: ProviderId,
  cache: CacheClient
): Promise<void> {
  await Promise.all([
    cache.del(cacheKeys.providerCircuitFailures(provider)),
    cache.del(cacheKeys.providerCircuitOpen(provider)),
  ]);
}

export async function recordProviderCircuitFailure(
  provider: ProviderId,
  reason: string,
  cache: CacheClient
): Promise<{
  openedNow: boolean;
  consecutiveFailures: number;
  cooldownSec: number;
}> {
  const cfg = getRuntimeConfig();
  const threshold = cfg.openresiCircuitThreshold;
  const cooldownSec = cfg.openresiCircuitCooldownSec;
  const failKey = cacheKeys.providerCircuitFailures(provider);
  const openKey = cacheKeys.providerCircuitOpen(provider);

  const windowSec = Math.max(cooldownSec * 2, 600);
  const consecutiveFailures = await cache.incrWithTtl(failKey, windowSec);

  if (consecutiveFailures >= threshold) {
    const entry: CircuitOpenEntry = {
      reason: reason.slice(0, 200),
      opened_at: new Date().toISOString(),
    };
    await cache.set(openKey, entry, cooldownSec);
    return {
      openedNow: true,
      consecutiveFailures,
      cooldownSec,
    };
  }

  return {
    openedNow: false,
    consecutiveFailures,
    cooldownSec: 0,
  };
}

export async function resetProviderCircuit(
  provider: ProviderId,
  cache: CacheClient
): Promise<void> {
  await Promise.all([
    cache.del(cacheKeys.providerCircuitFailures(provider)),
    cache.del(cacheKeys.providerCircuitOpen(provider)),
  ]);
}

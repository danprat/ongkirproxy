import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { getRuntimeConfig } from "@/lib/config";
import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const cfg = getRuntimeConfig();
  const repo = getRepository();
  const cache = getCacheClient();

  const [
    stats,
    providers,
    vendorKeys,
    clientKeys,
    recentLogs,
    cacheOk,
    cacheEpoch,
  ] = await Promise.all([
    repo.getOverviewStats(),
    repo.listProviderConfigs(),
    repo.listVendorKeys(),
    repo.listClientKeys(),
    repo.listRequestLogs({ limit: 20 }),
    cache.ping(),
    repo.getCacheEpoch(),
  ]);

  const providerHealth = await Promise.all(
    providers.map(async (p) => {
      const pKeys = vendorKeys.filter((k) => k.provider === p.provider);
      let active = 0;
      let cooldown = 0;
      let invalid = 0;
      let disabled = 0;
      for (const k of pKeys) {
        const redisCd = await cache.get<string>(
          cacheKeys.keyCooldown(p.provider, k.id)
        );
        if (k.status === "disabled") disabled += 1;
        else if (k.status === "invalid") invalid += 1;
        else if (redisCd || k.status === "cooldown") cooldown += 1;
        else active += 1;
      }
      return {
        ...p,
        key_counts: {
          total: pKeys.length,
          active,
          cooldown,
          invalid,
          disabled,
        },
      };
    })
  );

  return NextResponse.json({
    success: true,
    runtime: {
      storage_backend: repo.backendName,
      cache_backend: cache.backendName,
      cache_reachable: cacheOk,
      vendor_mode: cfg.vendorMode,
      weight_bucket_mode: cfg.weightBucketMode,
      cache_epoch: cacheEpoch,
      l1_ttl_sec: cfg.rateCacheL1TtlSec,
      l2_ttl_sec: cfg.rateCacheL2TtlSec,
      total_timeout_budget_ms: cfg.totalTimeoutBudgetMs,
    },
    stats,
    client_keys_active: clientKeys.filter((c) => c.status === "active").length,
    providers: providerHealth,
    recent_logs: recentLogs,
  });
}

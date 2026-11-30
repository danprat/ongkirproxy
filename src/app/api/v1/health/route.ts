import { NextResponse } from "next/server";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { getRuntimeConfig } from "@/lib/config";
import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getRuntimeConfig();
  const repo = getRepository();
  const cache = getCacheClient();

  const [providers, keys, cacheOk] = await Promise.all([
    repo.listProviderConfigs(),
    repo.listVendorKeys(),
    cache.ping(),
  ]);
  const storageDegraded = Boolean(repo.isDegraded?.());
  const cacheDegraded = Boolean(cache.isDegraded?.()) || !cacheOk;

  const vendorSummary = await Promise.all(
    providers.map(async (p) => {
      const pKeys = keys.filter((k) => k.provider === p.provider);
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
        provider: p.provider,
        display_name: p.display_name,
        enabled: p.enabled,
        priority: p.priority,
        rotation_strategy: p.rotation_strategy,
        supports_instant: p.supports_instant,
        keys: {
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
    status: storageDegraded || cacheDegraded ? "degraded" : "ok",
    timestamp: new Date().toISOString(),
    runtime: {
      storage_backend: repo.backendName,
      storage_degraded: storageDegraded,
      cache_backend: cache.backendName,
      cache_degraded: cacheDegraded,
      cache_reachable: cacheOk,
      vendor_mode: cfg.vendorMode,
      weight_bucket_mode: cfg.weightBucketMode,
      total_timeout_budget_ms: cfg.totalTimeoutBudgetMs,
    },
    providers: vendorSummary,
  });
}

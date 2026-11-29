import { cacheKeys, type CacheClient } from "../cache";
import type { Repository } from "../storage";
import type { ProviderConfig, VendorApiKey } from "../types/domain";
import { VendorAdapterError } from "../vendors";

export interface KeySelectionResult {
  eligibleKeys: VendorApiKey[];
  skippedReasons: Array<{
    key_id: string;
    key_label: string;
    key_masked: string;
    reason: string;
  }>;
}

export async function selectCandidateKeys(
  providerConfig: ProviderConfig,
  allKeys: VendorApiKey[],
  cache: CacheClient,
  repo?: Repository
): Promise<KeySelectionResult> {
  const now = Date.now();
  const eligible: VendorApiKey[] = [];
  const skippedReasons: KeySelectionResult["skippedReasons"] = [];

  for (const key of allKeys) {
    if (key.status === "disabled" || key.status === "invalid") {
      skippedReasons.push({
        key_id: key.id,
        key_label: key.label,
        key_masked: key.key_masked,
        reason: `Key status is ${key.status}`,
      });
      continue;
    }

    const cooldownKey = cacheKeys.keyCooldown(providerConfig.provider, key.id);
    const cooldownFlag = await cache.get<string>(cooldownKey);
    if (cooldownFlag) {
      skippedReasons.push({
        key_id: key.id,
        key_label: key.label,
        key_masked: key.key_masked,
        reason: "Key is in active Redis cooldown",
      });
      continue;
    }

    if (key.status === "cooldown") {
      const untilMs = key.cooldown_until ? Date.parse(key.cooldown_until) : 0;
      if (untilMs > now) {
        skippedReasons.push({
          key_id: key.id,
          key_label: key.label,
          key_masked: key.key_masked,
          reason: `Key in cooldown until ${key.cooldown_until}`,
        });
        continue;
      }
      // Cooldown expired cleanly -> restore active status in DB
      if (repo) {
        void repo
          .updateVendorKey(key.id, { status: "active", cooldown_until: null })
          .catch(() => undefined);
      }
    }

    // Check daily/monthly quota guard
    if (key.daily_limit !== null) {
      const dayCount =
        (await cache.get<number>(cacheKeys.dailyQuota(key.id))) ?? key.usage_today;
      if (dayCount >= key.daily_limit) {
        skippedReasons.push({
          key_id: key.id,
          key_label: key.label,
          key_masked: key.key_masked,
          reason: `Daily limit reached (${dayCount}/${key.daily_limit})`,
        });
        continue;
      }
    }

    if (key.monthly_limit !== null) {
      const monthCount =
        (await cache.get<number>(cacheKeys.monthlyQuota(key.id))) ??
        key.usage_month;
      if (monthCount >= key.monthly_limit) {
        skippedReasons.push({
          key_id: key.id,
          key_label: key.label,
          key_masked: key.key_masked,
          reason: `Monthly limit reached (${monthCount}/${key.monthly_limit})`,
        });
        continue;
      }
    }

    eligible.push(key);
  }

  if (eligible.length <= 1) {
    return { eligibleKeys: eligible, skippedReasons };
  }

  const strategy = providerConfig.rotation_strategy;
  if (strategy === "priority") {
    const sorted = [...eligible].sort((a, b) => a.priority - b.priority);
    return { eligibleKeys: sorted, skippedReasons };
  }

  if (strategy === "least_used") {
    const quotaKeys = eligible.map((k) => cacheKeys.dailyQuota(k.id));
    const counts = await cache.mget<number>(quotaKeys);
    const withCounts = eligible.map((k, idx) => ({
      key: k,
      count: counts[idx] ?? k.usage_today,
    }));
    withCounts.sort(
      (a, b) => a.count - b.count || a.key.priority - b.key.priority
    );
    return {
      eligibleKeys: withCounts.map((w) => w.key),
      skippedReasons,
    };
  }

  // Default: round_robin
  const sortedByPriority = [...eligible].sort(
    (a, b) => a.priority - b.priority || a.id.localeCompare(b.id)
  );
  const cursor = await cache.incrWithTtl(
    cacheKeys.roundRobinCursor(providerConfig.provider),
    86400
  );
  const startIdx = (cursor - 1) % sortedByPriority.length;
  const rotated = [
    ...sortedByPriority.slice(startIdx),
    ...sortedByPriority.slice(0, startIdx),
  ];
  return { eligibleKeys: rotated, skippedReasons };
}

export async function recordKeySuccess(
  key: VendorApiKey,
  cache: CacheClient,
  repo: Repository
): Promise<void> {
  await Promise.all([
    cache.incrWithTtl(cacheKeys.dailyQuota(key.id), 86_400 * 2),
    cache.incrWithTtl(cacheKeys.monthlyQuota(key.id), 86_400 * 35),
    repo.incrementVendorKeyUsage(key.id).catch(() => undefined),
  ]);
}

export async function recordKeyFailure(
  key: VendorApiKey,
  err: VendorAdapterError,
  cache: CacheClient,
  repo: Repository
): Promise<string> {
  const nowIso = new Date().toISOString();

  if (err.kind === "auth_invalid") {
    await repo
      .updateVendorKey(key.id, {
        status: "invalid",
        last_error: err.message,
        last_error_at: nowIso,
      })
      .catch(() => undefined);
    return "marked_invalid";
  }

  if (err.penalizeKey && err.cooldownSec > 0) {
    const cooldownUntil = new Date(
      Date.now() + err.cooldownSec * 1000
    ).toISOString();
    await cache.set(
      cacheKeys.keyCooldown(key.provider, key.id),
      err.kind,
      err.cooldownSec
    );
    await repo
      .updateVendorKey(key.id, {
        status: err.kind === "rate_limit" ? "cooldown" : key.status,
        cooldown_until: err.kind === "rate_limit" ? cooldownUntil : key.cooldown_until,
        last_error: err.message,
        last_error_at: nowIso,
      })
      .catch(() => undefined);
    return `cooldown_${err.cooldownSec}s`;
  }

  await repo
    .updateVendorKey(key.id, {
      last_error: err.message,
      last_error_at: nowIso,
    })
    .catch(() => undefined);
  return "recorded_error";
}

import { describe, expect, it } from "vitest";
import { MemoryCache, cacheKeys } from "@/lib/cache";
import { encryptSecret } from "@/lib/crypto";
import { selectCandidateKeys } from "@/lib/engine/key-pool";
import type { ProviderConfig, VendorApiKey } from "@/lib/types/domain";

function makeKey(
  id: string,
  priority: number,
  overrides: Partial<VendorApiKey> = {}
): VendorApiKey {
  const now = new Date().toISOString();
  return {
    id,
    provider: "rajaongkir",
    label: `Key ${id}`,
    encrypted_key: encryptSecret(`secret_${id}`),
    key_masked: `sec••••${id}`,
    status: "active",
    priority,
    daily_limit: null,
    monthly_limit: null,
    usage_today: 0,
    usage_month: 0,
    cooldown_until: null,
    last_used_at: null,
    last_error: null,
    last_error_at: null,
    metadata: {},
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

const baseProvider: ProviderConfig = {
  provider: "rajaongkir",
  display_name: "RajaOngkir",
  enabled: true,
  priority: 1,
  rotation_strategy: "round_robin",
  timeout_ms: 3000,
  supports_instant: false,
  supports_cargo: true,
  base_url: "https://rajaongkir.komerce.id/api/v1",
  updated_at: new Date().toISOString(),
};

describe("key pool selection & rotation", () => {
  it("rotates keys cleanly in round_robin mode", async () => {
    const cache = new MemoryCache(true);
    const keys = [makeKey("a", 1), makeKey("b", 2), makeKey("c", 3)];

    const r1 = await selectCandidateKeys(baseProvider, keys, cache);
    const r2 = await selectCandidateKeys(baseProvider, keys, cache);
    const r3 = await selectCandidateKeys(baseProvider, keys, cache);

    expect(r1.eligibleKeys[0].id).toBe("a");
    expect(r2.eligibleKeys[0].id).toBe("b");
    expect(r3.eligibleKeys[0].id).toBe("c");
  });

  it("orders strictly by priority in priority mode", async () => {
    const cache = new MemoryCache(true);
    const keys = [makeKey("slow", 20), makeKey("fast", 5)];
    const cfg = { ...baseProvider, rotation_strategy: "priority" as const };

    const r1 = await selectCandidateKeys(cfg, keys, cache);
    const r2 = await selectCandidateKeys(cfg, keys, cache);
    expect(r1.eligibleKeys[0].id).toBe("fast");
    expect(r2.eligibleKeys[0].id).toBe("fast");
  });

  it("picks least_used key based on daily Redis quota counters", async () => {
    const cache = new MemoryCache(true);
    const k1 = makeKey("k1", 1);
    const k2 = makeKey("k2", 2);
    await cache.set(cacheKeys.dailyQuota("k1"), 50, 3600);
    await cache.set(cacheKeys.dailyQuota("k2"), 3, 3600);

    const cfg = { ...baseProvider, rotation_strategy: "least_used" as const };
    const res = await selectCandidateKeys(cfg, [k1, k2], cache);
    expect(res.eligibleKeys[0].id).toBe("k2");
  });

  it("skips cooldown, invalid, disabled, and daily-limit exhausted keys", async () => {
    const cache = new MemoryCache(true);
    const kCooldown = makeKey("cd", 1);
    await cache.set(cacheKeys.keyCooldown("rajaongkir", "cd"), "rate_limit", 600);

    const kInvalid = makeKey("inv", 2, { status: "invalid" });
    const kDisabled = makeKey("dis", 3, { status: "disabled" });
    const kMaxed = makeKey("max", 4, { daily_limit: 10, usage_today: 10 });
    const kOk = makeKey("ok", 5);

    const res = await selectCandidateKeys(
      baseProvider,
      [kCooldown, kInvalid, kDisabled, kMaxed, kOk],
      cache
    );

    expect(res.eligibleKeys.map((k) => k.id)).toEqual(["ok"]);
    expect(res.skippedReasons).toHaveLength(4);
  });
});

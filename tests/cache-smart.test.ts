import { describe, expect, it } from "vitest";
import { MemoryCache, cacheKeys, normalizeWeightBucket } from "@/lib/cache";
import { calculateUnifiedRates } from "@/lib/engine/failover-orchestrator";
import { TursoRepository } from "@/lib/storage";

describe("Balanced Smart Cache (L1 + L2 + Weight Bucket + Singleflight)", () => {
  it("normalizes weight buckets accurately for 1kg, 500g, and exact modes", () => {
    expect(normalizeWeightBucket(250, "1kg")).toBe(1000);
    expect(normalizeWeightBucket(1000, "1kg")).toBe(1000);
    expect(normalizeWeightBucket(1200, "1kg")).toBe(2000);
    expect(normalizeWeightBucket(1200, "500g")).toBe(1500);
    expect(normalizeWeightBucket(1200, "exact")).toBe(1200);
  });

  it("shares unfiltered route cache across different courier filters and <=1kg weights", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: true });
    const cache = new MemoryCache(true);

    // Call 1: 500g, filter ["jne"] -> MISS (fetches all regular couriers at 1000g bucket)
    const r1 = await calculateUnifiedRates(
      {
        origin: { district_code: "330211" },
        destination: { district_code: "317405" },
        weight_grams: 500,
        couriers: ["jne"],
        item_value: 50000,
      },
      { repo, cache }
    );
    expect(r1.meta.cached).toBe(false);
    expect(r1.meta.cache_layer).toBe("miss");
    expect(r1.meta.weight_bucket_grams).toBe(1000);
    expect(r1.data.rates.every((r) => r.courier_code === "jne")).toBe(true);

    // Call 2: 900g, different courier filter ["sicepat", "jnt"], different item_value (no insurance) -> L1 HIT!
    const r2 = await calculateUnifiedRates(
      {
        origin: { district_code: "330211" },
        destination: { district_code: "317405" },
        weight_grams: 900,
        couriers: ["sicepat", "jnt"],
        item_value: 999000,
      },
      { repo, cache }
    );
    expect(r2.meta.cached).toBe(true);
    expect(r2.meta.cache_layer).toBe("l1");
    expect(r2.data.rates.some((r) => r.courier_code === "sicepat")).toBe(true);
    expect(r2.data.rates.some((r) => r.courier_code === "jnt")).toBe(true);
    expect(r2.data.rates.every((r) => r.courier_code !== "jne")).toBe(true);
  });

  it("falls back to L2 Turso cache on L1 eviction and re-warms L1, then invalidates on epoch purge", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: true });
    const cache = new MemoryCache(true);

    const r1 = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 800,
        couriers: ["jne"],
      },
      { repo, cache }
    );
    expect(r1.meta.cache_layer).toBe("miss");
    expect(await repo.countL2RateCache()).toBe(1);

    // Evict L1 completely
    cache.clearAll();

    // Call 2: should hit L2 Turso and re-warm L1
    const r2 = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 800,
        couriers: ["jne"],
      },
      { repo, cache }
    );
    expect(r2.meta.cached).toBe(true);
    expect(r2.meta.cache_layer).toBe("l2");

    // Call 3: now L1 is re-warmed
    const r3 = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 800,
        couriers: ["jne"],
      },
      { repo, cache }
    );
    expect(r3.meta.cached).toBe(true);
    expect(r3.meta.cache_layer).toBe("l1");

    // Purge Rate Cache (bump epoch + clear L2) -> next call must MISS
    const newEpoch = await repo.bumpCacheEpoch();
    await repo.purgeL2RateCache();
    await cache.set(cacheKeys.cacheEpoch(), newEpoch, 300);

    const r4 = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 800,
        couriers: ["jne"],
      },
      { repo, cache }
    );
    expect(r4.meta.cached).toBe(false);
    expect(r4.meta.cache_layer).toBe("miss");
  });

  it("coalesces concurrent requests on the same cacheable route via singleflight", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: true });
    const cache = new MemoryCache(true);

    const [a, b, c] = await Promise.all([
      calculateUnifiedRates(
        {
          origin: { district_code: "330226" },
          destination: { district_code: "317405" },
          weight_grams: 750,
          couriers: ["jne"],
        },
        { repo, cache }
      ),
      calculateUnifiedRates(
        {
          origin: { district_code: "330226" },
          destination: { district_code: "317405" },
          weight_grams: 750,
          couriers: ["sicepat"],
        },
        { repo, cache }
      ),
      calculateUnifiedRates(
        {
          origin: { district_code: "330226" },
          destination: { district_code: "317405" },
          weight_grams: 900,
          couriers: ["jnt"],
        },
        { repo, cache }
      ),
    ]);

    const misses = [a, b, c].filter((r) => !r.meta.cached);
    const coalesced = [a, b, c].filter((r) => r.meta.cached);
    expect(misses).toHaveLength(1);
    expect(coalesced).toHaveLength(2);
    expect(a.data.rates.every((r) => r.courier_code === "jne")).toBe(true);
    expect(b.data.rates.every((r) => r.courier_code === "sicepat")).toBe(true);
    expect(c.data.rates.every((r) => r.courier_code === "jnt")).toBe(true);
  });
});

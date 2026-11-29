import { describe, expect, it } from "vitest";
import { MemoryCache, cacheKeys } from "@/lib/cache";
import { encryptSecret, maskSecret } from "@/lib/crypto";
import {
  OrchestratorError,
  calculateUnifiedRates,
} from "@/lib/engine/failover-orchestrator";
import { TursoRepository } from "@/lib/storage";

describe("2-level failover orchestrator", () => {
  it("serves rates from top-priority vendor and hits L1 cache on repeat", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: true });
    const cache = new MemoryCache(true);

    const first = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1000,
        couriers: ["jne", "sicepat"],
      },
      { repo, cache }
    );

    expect(first.meta.provider).toBe("rajaongkir");
    expect(first.meta.cached).toBe(false);
    expect(first.data.rates.length).toBeGreaterThan(0);

    const second = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1000,
        couriers: ["jne", "sicepat"],
      },
      { repo, cache }
    );

    expect(second.meta.cached).toBe(true);
    expect(second.meta.cache_layer).toBe("l1");
    expect(second.meta.provider).toBe("rajaongkir");

    const bypassed = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1000,
        couriers: ["jne", "sicepat"],
        bypass_cache: true,
        include_raw: true,
      },
      { repo, cache }
    );
    expect(bypassed.meta.cached).toBe(false);
    expect(bypassed.data.raw).toBeDefined();
  });

  it("rotates within same vendor when Key #1 returns 429 and marks Key #1 cooldown", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: true });
    const cache = new MemoryCache(true);
    await repo.updateProviderConfig("rajaongkir", {
      rotation_strategy: "priority",
    });

    const rkKeys = await repo.listVendorKeys("rajaongkir");
    await repo.updateVendorKey(rkKeys[0].id, {
      metadata: { mock_behavior: "rate_limit_429" },
    });

    const res = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1000,
      },
      { repo, cache }
    );

    expect(res.meta.provider).toBe("rajaongkir");
    expect(res.meta.vendor_key_label).toBe(rkKeys[1].label);
    expect(res.meta.fallback_chain[0]).toMatchObject({
      provider: "rajaongkir",
      key_id: rkKeys[0].id,
      status: "error",
      error_code: "RATE_LIMIT",
    });
    expect(
      await cache.get(cacheKeys.keyCooldown("rajaongkir", rkKeys[0].id))
    ).toBe("rate_limit");
  });

  it("marks 401 key as invalid and fails over across all 3 vendors down to api.co.id", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: true });
    const cache = new MemoryCache(true);

    const rkKeys = await repo.listVendorKeys("rajaongkir");
    await repo.updateVendorKey(rkKeys[0].id, {
      metadata: { mock_behavior: "auth_invalid_401" },
    });
    await repo.updateVendorKey(rkKeys[1].id, {
      metadata: { mock_behavior: "rate_limit_429" },
    });

    const bsKeys = await repo.listVendorKeys("biteship");
    for (const k of bsKeys) {
      await repo.updateVendorKey(k.id, {
        metadata: { mock_behavior: "upstream_500" },
      });
    }

    const res = await calculateUnifiedRates(
      {
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1500,
      },
      { repo, cache }
    );

    expect(res.meta.provider).toBe("apicoid");
    const updatedInvalidKey = await repo.getVendorKeyById(rkKeys[0].id);
    expect(updatedInvalidKey?.status).toBe("invalid");
    expect(
      res.meta.fallback_chain.some(
        (f) => f.provider === "biteship" && f.status === "error"
      )
    ).toBe(true);
  });

  it("routes instant courier requests directly to Biteship skipping non-instant vendors", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: true });
    const cache = new MemoryCache(true);

    const res = await calculateUnifiedRates(
      {
        origin: {
          district_code: "317405",
          latitude: -6.2441,
          longitude: 106.7995,
        },
        destination: {
          district_code: "317101",
          latitude: -6.1702,
          longitude: 106.8214,
        },
        weight_grams: 1000,
        couriers: ["gosend", "grab"],
      },
      { repo, cache }
    );

    expect(res.meta.provider).toBe("biteship");
    expect(res.data.rates.some((r) => r.courier_code === "gosend")).toBe(true);
    expect(res.meta.cache_ttl_sec).toBe(60);
    expect(
      res.meta.fallback_chain.some(
        (f) => f.provider === "rajaongkir" && f.status === "skipped"
      )
    ).toBe(true);
  });

  it("respects explicit provider override without fallback when allow_fallback=false", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: true });
    const cache = new MemoryCache(true);

    const apiKey = await repo.createVendorKey({
      provider: "apicoid",
      label: "Broken Key",
      encrypted_key: encryptSecret("mock_429_broken"),
      key_masked: maskSecret("mock_429_broken"),
      priority: 1,
    });
    const existing = await repo.listVendorKeys("apicoid");
    for (const k of existing) {
      if (k.id !== apiKey.id) {
        await repo.updateVendorKey(k.id, { status: "disabled" });
      }
    }

    await expect(
      calculateUnifiedRates(
        {
          origin: { district_code: "317405" },
          destination: { district_code: "327301" },
          weight_grams: 1000,
          provider: "apicoid",
          allow_fallback: false,
        },
        { repo, cache }
      )
    ).rejects.toBeInstanceOf(OrchestratorError);
  });
});

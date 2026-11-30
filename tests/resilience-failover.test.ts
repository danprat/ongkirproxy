import type { Redis } from "@upstash/redis";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authenticateClientRequest } from "@/lib/auth/client-auth";
import { UpstashCache } from "@/lib/cache";
import { hashApiKey } from "@/lib/crypto";
import { calculateUnifiedRates } from "@/lib/engine/failover-orchestrator";
import { DEMO_CLIENT_API_KEY, ResilientRepository } from "@/lib/storage";
import type { Repository } from "@/lib/storage";

function createFailingPrimaryRepo(errorMsg = "Turso monthly row read quota exceeded"): Repository {
  const fail = async (): Promise<never> => {
    throw new Error(errorMsg);
  };
  return {
    backendName: "turso",
    ensureInitialized: fail,
    getCacheEpoch: fail,
    bumpCacheEpoch: fail,
    listProviderConfigs: fail,
    getProviderConfig: fail,
    updateProviderConfig: fail,
    reorderProviders: fail,
    listVendorKeys: fail,
    getVendorKeyById: fail,
    createVendorKey: fail,
    updateVendorKey: fail,
    deleteVendorKey: fail,
    incrementVendorKeyUsage: fail,
    listClientKeys: fail,
    findClientKeyByHash: fail,
    createClientKey: fail,
    updateClientKey: fail,
    deleteClientKey: fail,
    touchClientKeyUsage: fail,
    searchLocations: fail,
    searchVillages: fail,
    getDistrictByCode: fail,
    getDistrictsByPostalCode: fail,
    listProvinces: fail,
    listRegencies: fail,
    listDistricts: fail,
    getVendorLocationMapping: fail,
    upsertVendorLocationMapping: fail,
    listVendorLocationMappings: fail,
    deleteVendorLocationMapping: fail,
    getL2RateCache: fail,
    setL2RateCache: fail,
    purgeL2RateCache: fail,
    countL2RateCache: fail,
    appendRequestLog: fail,
    listRequestLogs: fail,
    clearRequestLogs: fail,
    pruneExpiredData: fail,
    getOverviewStats: fail,
  };
}

describe("Full degraded-mode resilience when Upstash and/or TursoDB hit quota limits", () => {
  const origEnv = { ...process.env };
  const origFetch = globalThis.fetch;

  afterEach(() => {
    process.env = { ...origEnv };
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it("UpstashCache fails open to MemoryCache on quota error and recovers automatically", async () => {
    let shouldFail = true;
    const store = new Map<string, unknown>();

    const mockRedis = {
      get: vi.fn(async (k: string) => {
        if (shouldFail) throw new Error("ERR max daily request limit exceeded");
        return store.get(k) ?? null;
      }),
      set: vi.fn(async (k: string, v: unknown) => {
        if (shouldFail) throw new Error("ERR max daily request limit exceeded");
        store.set(k, v);
        return "OK";
      }),
      del: vi.fn(async (k: string) => {
        if (shouldFail) throw new Error("ERR max daily request limit exceeded");
        store.delete(k);
        return 1;
      }),
      incr: vi.fn(async (k: string) => {
        if (shouldFail) throw new Error("ERR max daily request limit exceeded");
        const next = Number(store.get(k) ?? 0) + 1;
        store.set(k, next);
        return next;
      }),
      expire: vi.fn(async () => 1),
      ttl: vi.fn(async () => 60),
      mget: vi.fn(async (...keys: string[]) => {
        if (shouldFail) throw new Error("ERR max daily request limit exceeded");
        return keys.map((k) => store.get(k) ?? null);
      }),
      pipeline: vi.fn(() => {
        const ops: Array<() => unknown> = [];
        return {
          incr: (k: string) => {
            ops.push(() => {
              const next = Number(store.get(k) ?? 0) + 1;
              store.set(k, next);
              return next;
            });
          },
          expire: () => {
            ops.push(() => 1);
          },
          get: (k: string) => {
            ops.push(() => store.get(k) ?? null);
          },
          exec: async () => {
            if (shouldFail) throw new Error("ERR max daily request limit exceeded");
            return ops.map((fn) => fn());
          },
        };
      }),
      ping: vi.fn(async () => {
        if (shouldFail) throw new Error("ERR max daily request limit exceeded");
        return "PONG";
      }),
    } as unknown as Redis;

    const cache = new UpstashCache("https://mock.upstash.io", "token", {
      cooldownMs: 80,
      redisClient: mockRedis,
    });

    await cache.set("k1", { ok: true }, 60);
    expect(cache.isDegraded()).toBe(true);
    expect(await cache.ping()).toBe(false);
    expect(await cache.get<{ ok: boolean }>("k1")).toEqual({ ok: true });
    expect(await cache.incrWithTtl("rl:1", 60)).toBe(1);
    expect(await cache.incrWithTtl("rl:1", 60)).toBe(2);
    expect(await cache.mget(["k1", "missing"])).toEqual([{ ok: true }, null]);

    const pipeRes = await cache.pipelineIncrAndGet("rl:pipe", 60, ["k1"]);
    expect(pipeRes.rateCount).toBe(1);
    expect(pipeRes.values).toEqual([{ ok: true }]);

    // Recover Redis after cooldown
    shouldFail = false;
    await new Promise((r) => setTimeout(r, 95));
    expect(cache.isDegraded()).toBe(false);
    expect(await cache.ping()).toBe(true);
    await cache.set("k_live", "back_online", 60);
    expect(await cache.get<string>("k_live")).toBe("back_online");
  });

  it("ResilientRepository serves bundled Kemendagri locations, env client/vendor keys & rejects unauthorized keys on cold-start Turso outage", async () => {
    process.env.OPENRESI_BASE_URL = "https://openresi.example.test";
    process.env.OPENRESI_API_KEY = "openresi_test_secret";
    process.env.FALLBACK_CLIENT_API_KEYS = `ongkir_backup_raw_key,sha256:${hashApiKey("ongkir_hashed_secret")}`;
    process.env.FALLBACK_RAJAONGKIR_API_KEYS = "rk_fallback_key_1";
    process.env.DISABLE_DEMO_FALLBACK = "true";

    const repo = new ResilientRepository(createFailingPrimaryRepo(), {
      cooldownMs: 5000,
    });

    // Cold-start failures degrade gracefully instead of throwing
    await expect(repo.ensureInitialized()).resolves.toBeUndefined();
    expect(repo.isDegraded()).toBe(true);

    // Client key auth fallback (both raw and sha256) + rejects unknown keys
    const validRaw = await repo.findClientKeyByHash(
      hashApiKey("ongkir_backup_raw_key")
    );
    expect(validRaw?.status).toBe("active");

    const validHashed = await repo.findClientKeyByHash(
      hashApiKey("ongkir_hashed_secret")
    );
    expect(validHashed?.status).toBe("active");

    const rejected = await repo.findClientKeyByHash(hashApiKey("wrong_key"));
    expect(rejected).toBeNull();

    const rejectedDemo = await repo.findClientKeyByHash(
      hashApiKey(DEMO_CLIENT_API_KEY)
    );
    expect(rejectedDemo).toBeNull();

    // Bundled Kemendagri 2025 locations work 100% without Turso
    const provinces = await repo.listProvinces();
    expect(provinces).toHaveLength(38);

    const jatengRegencies = await repo.listRegencies("33");
    expect(jatengRegencies.length).toBeGreaterThan(20);

    const banyumasDistricts = await repo.listDistricts("3302");
    expect(banyumasDistricts).toHaveLength(27);

    const banyumas = await repo.getDistrictByCode("330211");
    expect(banyumas?.name).toBe("Banyumas");
    expect(banyumas?.postal_codes).toContain("53192");

    const byPostal = await repo.getDistrictsByPostalCode("53192");
    expect(byPostal.some((d) => d.code === "330211")).toBe(true);

    const searched = await repo.searchLocations("Kebayoran", 10);
    expect(searched.some((d) => d.name.includes("Kebayoran"))).toBe(true);

    const searchedVillages = await repo.searchVillages("Desa Pasinggangan", 5);
    expect(
      searchedVillages.some(
        (vm) => vm.village.name === "Pasinggangan" && vm.village.postal_code === "53192"
      )
    ).toBe(true);

    // Provider configs & vendor keys synthesized cleanly
    const providers = await repo.listProviderConfigs();
    expect(
      providers.find((p) => p.provider === "openresi")?.enabled
    ).toBe(true);
    expect(
      providers.find((p) => p.provider === "rajaongkir")?.enabled
    ).toBe(true);
    expect(await repo.listVendorKeys("rajaongkir")).toHaveLength(1);

    // Non-critical consumer writes fail-open, admin durable writes throw clearly
    await expect(
      repo.appendRequestLog({
        request_id: "req_deg_1",
        client_key_id: null,
        endpoint: "/api/v1/rates",
        origin_input: "330211",
        destination_input: "317407",
        weight_grams: 1000,
        requested_couriers: ["jne"],
        provider_used: "openresi",
        vendor_key_id: null,
        cached: false,
        cache_layer: "miss",
        status_code: 200,
        latency_ms: 120,
        rates_count: 2,
        fallback_chain: [],
        error_message: null,
      })
    ).resolves.toMatchObject({ id: 0 });
    await expect(
      repo.setL2RateCache("ck", "openresi", {} as never, 3600)
    ).resolves.toBeUndefined();
    await expect(repo.touchClientKeyUsage("env_fallback_client_1")).resolves.toBeUndefined();
    await expect(
      repo.createClientKey({
        name: "Blocked",
        key_prefix: "ok",
        key_hash: "h",
      })
    ).rejects.toThrow(/degraded fallback mode/i);
  });

  it("keeps POST /api/v1/rates 200 OK during simultaneous DOUBLE OUTAGE (Turso + Upstash both down)", async () => {
    process.env.VENDOR_MODE = "live";
    process.env.OPENRESI_BASE_URL = "https://openresi.example.test";
    process.env.OPENRESI_API_KEY = "openresi_live_key";
    process.env.FALLBACK_CLIENT_API_KEYS = "ongkir_double_outage_key";

    const failingRedis = {
      get: vi.fn(async () => {
        throw new Error("Upstash quota exceeded");
      }),
      set: vi.fn(async () => {
        throw new Error("Upstash quota exceeded");
      }),
      del: vi.fn(async () => {
        throw new Error("Upstash quota exceeded");
      }),
      incr: vi.fn(async () => {
        throw new Error("Upstash quota exceeded");
      }),
      expire: vi.fn(async () => 1),
      ttl: vi.fn(async () => -1),
      mget: vi.fn(async () => {
        throw new Error("Upstash quota exceeded");
      }),
      pipeline: vi.fn(() => ({
        incr: () => undefined,
        expire: () => undefined,
        get: () => undefined,
        exec: async () => {
          throw new Error("Upstash quota exceeded");
        },
      })),
      ping: vi.fn(async () => {
        throw new Error("Upstash quota exceeded");
      }),
    } as unknown as Redis;

    const repo = new ResilientRepository(createFailingPrimaryRepo(), {
      cooldownMs: 60_000,
    });
    const cache = new UpstashCache("https://mock.upstash.io", "token", {
      cooldownMs: 60_000,
      redisClient: failingRedis,
    });

    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          success: true,
          services: [
            {
              courier: "JNE Express",
              courierCode: "jne",
              service: "REG",
              type: "REG",
              cost: 18000,
              etd: "2-3 Hari",
            },
            {
              courier: "J&T Express",
              courierCode: "jnt",
              service: "EZ",
              type: "EZ",
              cost: 19000,
              etd: "2-3 Hari",
            },
            {
              courier: "SiCepat Ekspres",
              courierCode: "sicepat",
              service: "REG",
              type: "REG",
              cost: 17500,
              etd: "1-2 Hari",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const req = new Request("https://ongkirproxy.vercel.app/api/v1/rates", {
      method: "POST",
      headers: { "x-api-key": "ongkir_double_outage_key" },
    });

    const auth = await authenticateClientRequest(req, { repo, cache });
    expect(auth.ok).toBe(true);
    if (!auth.ok) return;

    const firstRes = await calculateUnifiedRates(
      {
        origin: { postal_code: "53192" },
        destination: { postal_code: "12160" },
        weight_grams: 1000,
      },
      {
        clientKeyId: auth.clientKey.id,
        repo,
        cache,
      }
    );

    expect(firstRes.success).toBe(true);
    expect(firstRes.meta.provider).toBe("openresi");
    expect(firstRes.meta.cached).toBe(false);
    expect(firstRes.data.rates.length).toBeGreaterThanOrEqual(3);
    expect(
      firstRes.meta.warnings.some((w) => w.includes("degraded fallback mode"))
    ).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second identical call should hit local MemoryCache fallback L1 without calling upstream
    const secondRes = await calculateUnifiedRates(
      {
        origin: { postal_code: "53192" },
        destination: { postal_code: "12160" },
        weight_grams: 1000,
      },
      {
        clientKeyId: auth.clientKey.id,
        repo,
        cache,
      }
    );

    expect(secondRes.success).toBe(true);
    expect(secondRes.meta.cached).toBe(true);
    expect(secondRes.meta.cache_layer).toBe("l1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

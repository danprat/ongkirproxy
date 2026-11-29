import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { afterEach, describe, expect, it } from "vitest";
import { MemoryCache, cacheKeys } from "@/lib/cache";
import { encryptSecret, maskSecret } from "@/lib/crypto";
import {
  getProviderCircuitState,
  resetProviderCircuit,
} from "@/lib/engine/circuit-breaker";
import { calculateUnifiedRates } from "@/lib/engine/failover-orchestrator";
import { TursoRepository } from "@/lib/storage";
import { normalizeOpenResiRates } from "@/lib/vendors/normalizer";
import { formatOpenResiLocation } from "@/lib/vendors/openresi";

interface StubControl {
  requests: Array<{
    url: string;
    headers: http.IncomingHttpHeaders;
    body: Record<string, unknown>;
  }>;
  handler: (
    body: Record<string, unknown>,
    res: http.ServerResponse
  ) => void;
}

async function startOpenResiStub(
  initialHandler: StubControl["handler"]
): Promise<{
  baseUrl: string;
  control: StubControl;
  close: () => Promise<void>;
}> {
  const control: StubControl = {
    requests: [],
    handler: initialHandler,
  };

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c as Buffer));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body: Record<string, unknown> = {};
      try {
        body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      } catch {
        body = {};
      }
      control.requests.push({
        url: req.url ?? "",
        headers: req.headers,
        body,
      });
      if (req.url === "/api/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", service: "openresi" }));
        return;
      }
      control.handler(body, res);
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind ephemeral HTTP server");
  }

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    control,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  payload: unknown
) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(payload));
}

describe("OpenResi external provider integration", () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it("normalizes OpenResi services and strips hardcoded ninja estimates", () => {
    const rates = normalizeOpenResiRates([
      {
        courier: "Pos Indonesia",
        courierCode: "pos",
        service: "Pos Reguler",
        type: "210",
        name: "Pos Reguler",
        cost: 14000,
        etd: "3 HARI",
        description: "Pos Reguler",
      },
      {
        courier: "SiCepat Ekspres",
        courierCode: "sicepat",
        service: "GOKIL",
        type: "GOKIL",
        name: "SiCepat GOKIL",
        cost: 28000,
        etd: "2-3 hari",
        isCod: true,
      },
      {
        courier: "Ninja Xpress",
        courierCode: "ninja",
        service: "Ninja Reguler (Standard)",
        type: "REG",
        name: "Ninja Reguler (Standard)",
        cost: 18000,
        etd: "2 - 3 hari",
      },
      {
        courier: "TIKI",
        courierCode: "tiki",
        service: "ZERO",
        type: "ZERO",
        cost: 0,
      },
    ]);

    expect(rates).toHaveLength(2);
    expect(rates.some((r) => r.courier_code === "ninja")).toBe(false);
    expect(rates[0]).toMatchObject({
      courier_code: "pos",
      service_code: "POS REGULER",
      service_type: "regular",
      price: 14000,
    });
    expect(rates[1]).toMatchObject({
      courier_code: "sicepat",
      service_code: "GOKIL",
      service_type: "cargo",
      cod_available: true,
      price: 28000,
    });
  });

  it("serves Priority #1 OpenResi via env key, strips ninja, and caches in L1 + L2", async () => {
    const stub = await startOpenResiStub((_body, res) => {
      sendJson(res, 200, {
        success: true,
        services: [
          {
            courier: "JNE Express",
            courierCode: "jne",
            service: "REG",
            type: "REG",
            cost: 15000,
            etd: "1-2 hari",
          },
          {
            courier: "J&T Express",
            courierCode: "jnt",
            service: "EZ",
            type: "EZ",
            cost: 14000,
            etd: "2-3 hari",
          },
          {
            courier: "TIKI",
            courierCode: "tiki",
            service: "ECO",
            type: "ECO",
            cost: 12000,
            etd: "4 hari",
          },
          {
            courier: "Ninja Xpress",
            courierCode: "ninja",
            service: "REG",
            type: "REG",
            cost: 18000,
            etd: "2-3 hari",
          },
        ],
      });
    });

    try {
      process.env.VENDOR_MODE = "live";
      process.env.OPENRESI_BASE_URL = stub.baseUrl;
      process.env.OPENRESI_API_KEY = "or_test_secret_token_1234";

      const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
      const cache = new MemoryCache(true);

      const res = await calculateUnifiedRates(
        {
          origin: { district_code: "330211" },
          destination: { district_code: "317405" },
          weight_grams: 1000,
        },
        { repo, cache }
      );

      expect(res.meta.provider).toBe("openresi");
      expect(res.meta.cached).toBe(false);
      expect(res.data.rates).toHaveLength(3);
      expect(res.data.rates.some((r) => r.courier_code === "ninja")).toBe(false);
      expect(stub.control.requests).toHaveLength(1);
      expect(stub.control.requests[0].headers["x-api-key"]).toBe(
        "or_test_secret_token_1234"
      );
      expect(stub.control.requests[0].headers.authorization).toBe(
        "Bearer or_test_secret_token_1234"
      );
      expect(String(stub.control.requests[0].body.origin)).toContain("Banyumas");
      expect(String(stub.control.requests[0].body.courier)).not.toContain(
        "ninja"
      );

      const repeat = await calculateUnifiedRates(
        {
          origin: { district_code: "330211" },
          destination: { district_code: "317405" },
          weight_grams: 950,
          couriers: ["tiki"],
        },
        { repo, cache }
      );
      expect(repeat.meta.cached).toBe(true);
      expect(repeat.meta.cache_layer).toBe("l1");
      expect(repeat.meta.provider).toBe("openresi");
      expect(repeat.data.rates).toHaveLength(1);
      expect(stub.control.requests).toHaveLength(1);
    } finally {
      await stub.close();
    }
  });

  it("enforces Smart Threshold (min 3 couriers) & fails over to RajaOngkir without tripping circuit breaker", async () => {
    const stub = await startOpenResiStub((_body, res) => {
      sendJson(res, 200, {
        success: true,
        services: [
          {
            courier: "J&T Express",
            courierCode: "jnt",
            service: "EZ",
            type: "EZ",
            cost: 14000,
            etd: "2-3 hari",
          },
          {
            courier: "Pos Indonesia",
            courierCode: "pos",
            service: "Pos Reguler",
            type: "210",
            cost: 14000,
            etd: "3 hari",
          },
          {
            courier: "Ninja Xpress",
            courierCode: "ninja",
            service: "REG",
            type: "REG",
            cost: 18000,
            etd: "2-3 hari",
          },
        ],
      });
    });

    try {
      process.env.VENDOR_MODE = "live";
      process.env.OPENRESI_BASE_URL = stub.baseUrl;
      process.env.OPENRESI_API_KEY = "";

      const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
      const cache = new MemoryCache(true);

      await repo.createVendorKey({
        provider: "rajaongkir",
        label: "Mock Fallback RK",
        encrypted_key: encryptSecret("rk_mock_fallback"),
        key_masked: maskSecret("rk_mock_fallback"),
        priority: 1,
        metadata: { mock_behavior: "success" },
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
      expect(
        res.meta.fallback_chain.some(
          (a) =>
            a.provider === "openresi" &&
            a.error_code === "INCOMPLETE_RATES"
        )
      ).toBe(true);

      const cb = await getProviderCircuitState("openresi", cache);
      expect(cb.open).toBe(false);
      expect(cb.consecutive_failures).toBe(0);

      // Specific 1-2 courier request: missing requested courier fails over, exact match succeeds
      const specificFailover = await calculateUnifiedRates(
        {
          origin: { district_code: "317405" },
          destination: { district_code: "327301" },
          weight_grams: 1000,
          couriers: ["jne", "jnt"],
          bypass_cache: true,
        },
        { repo, cache }
      );
      expect(specificFailover.meta.provider).toBe("rajaongkir");

      const specificOk = await calculateUnifiedRates(
        {
          origin: { district_code: "317405" },
          destination: { district_code: "327301" },
          weight_grams: 1000,
          couriers: ["jnt"],
          bypass_cache: true,
        },
        { repo, cache }
      );
      expect(specificOk.meta.provider).toBe("openresi");
    } finally {
      await stub.close();
    }
  });

  it("pre-skips OpenResi cleanly for unsupported couriers (wahana, ninja, gosend) in 0 HTTP calls", async () => {
    const stub = await startOpenResiStub((_body, res) => {
      sendJson(res, 500, { error: "Should not be called" });
    });

    try {
      process.env.VENDOR_MODE = "live";
      process.env.OPENRESI_BASE_URL = stub.baseUrl;

      const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
      const cache = new MemoryCache(true);

      await repo.createVendorKey({
        provider: "rajaongkir",
        label: "Mock RK",
        encrypted_key: encryptSecret("rk_mock"),
        key_masked: maskSecret("rk_mock"),
        priority: 1,
        metadata: { mock_behavior: "success" },
      });

      const res = await calculateUnifiedRates(
        {
          origin: { district_code: "317405" },
          destination: { district_code: "327301" },
          weight_grams: 1000,
          couriers: ["jne", "wahana"],
        },
        { repo, cache }
      );

      expect(stub.control.requests).toHaveLength(0);
      expect(res.meta.provider).toBe("rajaongkir");
      expect(
        res.meta.fallback_chain.some(
          (a) =>
            a.provider === "openresi" &&
            a.error_code === "COURIER_UNSUPPORTED"
        )
      ).toBe(true);
    } finally {
      await stub.close();
    }
  });

  it("trips Circuit Breaker after 3 consecutive upstream failures and supports reset", async () => {
    let shouldFail = true;
    const stub = await startOpenResiStub((_body, res) => {
      if (shouldFail) {
        sendJson(res, 502, { error: "Bad Gateway" });
        return;
      }
      sendJson(res, 200, {
        success: true,
        services: [
          { courierCode: "jne", service: "REG", type: "REG", cost: 15000, etd: "1-2" },
          { courierCode: "jnt", service: "EZ", type: "EZ", cost: 14000, etd: "1-2" },
          { courierCode: "tiki", service: "REG", type: "REG", cost: 16000, etd: "1-2" },
        ],
      });
    });

    try {
      process.env.VENDOR_MODE = "live";
      process.env.OPENRESI_BASE_URL = stub.baseUrl;
      process.env.OPENRESI_CIRCUIT_THRESHOLD = "3";
      process.env.OPENRESI_CIRCUIT_COOLDOWN_SEC = "300";

      const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
      const cache = new MemoryCache(true);

      await repo.createVendorKey({
        provider: "rajaongkir",
        label: "Mock RK",
        encrypted_key: encryptSecret("rk_mock"),
        key_masked: maskSecret("rk_mock"),
        priority: 1,
        metadata: { mock_behavior: "success" },
      });

      for (let i = 0; i < 3; i++) {
        const r = await calculateUnifiedRates(
          {
            origin: { district_code: "317405" },
            destination: { district_code: "327301" },
            weight_grams: 1000,
            bypass_cache: true,
          },
          { repo, cache }
        );
        expect(r.meta.provider).toBe("rajaongkir");
      }

      expect(stub.control.requests).toHaveLength(3);
      const openState = await getProviderCircuitState("openresi", cache);
      expect(openState.open).toBe(true);

      // 4th call must short-circuit without calling OpenResi HTTP server
      shouldFail = false;
      const skippedRes = await calculateUnifiedRates(
        {
          origin: { district_code: "317405" },
          destination: { district_code: "327301" },
          weight_grams: 1000,
          bypass_cache: true,
        },
        { repo, cache }
      );
      expect(stub.control.requests).toHaveLength(3);
      expect(
        skippedRes.meta.fallback_chain.some(
          (a) =>
            a.provider === "openresi" && a.error_code === "CIRCUIT_OPEN"
        )
      ).toBe(true);

      // After reset, OpenResi succeeds and closes circuit
      await resetProviderCircuit("openresi", cache);
      const recovered = await calculateUnifiedRates(
        {
          origin: { district_code: "317405" },
          destination: { district_code: "327301" },
          weight_grams: 1000,
          bypass_cache: true,
        },
        { repo, cache }
      );
      expect(recovered.meta.provider).toBe("openresi");
      expect(stub.control.requests).toHaveLength(4);
    } finally {
      await stub.close();
    }
  });

  it("keeps OpenResi DB key active on transient 502 so 3-failure Circuit Breaker governs cooldown", async () => {
    const stub = await startOpenResiStub((_body, res) => {
      sendJson(res, 502, { error: "Transient 502" });
    });

    try {
      process.env.VENDOR_MODE = "live";
      process.env.OPENRESI_BASE_URL = stub.baseUrl;
      process.env.OPENRESI_CIRCUIT_THRESHOLD = "3";
      process.env.OPENRESI_CIRCUIT_COOLDOWN_SEC = "300";

      const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
      const cache = new MemoryCache(true);

      const orKey = await repo.createVendorKey({
        provider: "openresi",
        label: "Live OpenResi DB Key",
        encrypted_key: encryptSecret("or_test_db_key_001"),
        key_masked: maskSecret("or_test_db_key_001"),
        priority: 1,
      });

      await repo.createVendorKey({
        provider: "rajaongkir",
        label: "Mock RK",
        encrypted_key: encryptSecret("rk_mock"),
        key_masked: maskSecret("rk_mock"),
        priority: 1,
        metadata: { mock_behavior: "success" },
      });

      const res = await calculateUnifiedRates(
        {
          origin: { district_code: "317405" },
          destination: { district_code: "327301" },
          weight_grams: 1000,
          bypass_cache: true,
        },
        { repo, cache }
      );

      expect(res.meta.provider).toBe("rajaongkir");
      const keyAfter = await repo.getVendorKeyById(orKey.id);
      expect(keyAfter?.status).toBe("active");
      expect(
        await cache.get(cacheKeys.keyCooldown("openresi", orKey.id))
      ).toBeNull();

      const cb = await getProviderCircuitState("openresi", cache);
      expect(cb.open).toBe(false);
      expect(cb.consecutive_failures).toBe(1);
    } finally {
      await stub.close();
    }
  });

  it("auto-migrates pre-OpenResi 3-provider SQLite databases without losing keys or mappings", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ongkir-mig-"));
    const tmpDb = path.join(tmpDir, "legacy.db");

    try {
      const legacyClient = createClient({ url: `file:${tmpDb}` });
      await legacyClient.execute("PRAGMA foreign_keys = ON");
      await legacyClient.execute(`
        CREATE TABLE provider_configs (
          provider TEXT PRIMARY KEY CHECK (provider IN ('rajaongkir', 'biteship', 'apicoid')),
          display_name TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          priority INTEGER NOT NULL UNIQUE CHECK (priority > 0),
          rotation_strategy TEXT NOT NULL DEFAULT 'round_robin'
            CHECK (rotation_strategy IN ('round_robin', 'priority', 'least_used')),
          timeout_ms INTEGER NOT NULL DEFAULT 5000 CHECK (timeout_ms BETWEEN 500 AND 15000),
          supports_instant INTEGER NOT NULL DEFAULT 0,
          supports_cargo INTEGER NOT NULL DEFAULT 1,
          base_url TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
      await legacyClient.execute(`
        CREATE TABLE vendor_api_keys (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL REFERENCES provider_configs(provider) ON DELETE CASCADE,
          label TEXT NOT NULL,
          encrypted_key TEXT NOT NULL,
          key_masked TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active'
            CHECK (status IN ('active', 'disabled', 'invalid', 'cooldown')),
          priority INTEGER NOT NULL DEFAULT 100,
          daily_limit INTEGER NULL,
          monthly_limit INTEGER NULL,
          usage_today INTEGER NOT NULL DEFAULT 0,
          usage_month INTEGER NOT NULL DEFAULT 0,
          cooldown_until TEXT NULL,
          last_used_at TEXT NULL,
          last_error TEXT NULL,
          last_error_at TEXT NULL,
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )
      `);
      await legacyClient.execute(`
        CREATE TABLE provinces (code TEXT PRIMARY KEY, name TEXT NOT NULL)
      `);
      await legacyClient.execute(`
        CREATE TABLE regencies (
          code TEXT PRIMARY KEY,
          province_code TEXT NOT NULL REFERENCES provinces(code) ON DELETE CASCADE,
          name TEXT NOT NULL,
          type TEXT NOT NULL
        )
      `);
      await legacyClient.execute(`
        CREATE TABLE districts (
          code TEXT PRIMARY KEY,
          regency_code TEXT NOT NULL REFERENCES regencies(code) ON DELETE CASCADE,
          province_code TEXT NOT NULL REFERENCES provinces(code) ON DELETE CASCADE,
          name TEXT NOT NULL,
          regency_name TEXT NOT NULL,
          province_name TEXT NOT NULL,
          postal_codes_json TEXT NOT NULL DEFAULT '[]',
          latitude REAL NULL,
          longitude REAL NULL,
          search_text TEXT NOT NULL
        )
      `);
      await legacyClient.execute(`
        CREATE TABLE location_vendor_mappings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          district_code TEXT NOT NULL REFERENCES districts(code) ON DELETE CASCADE,
          provider TEXT NOT NULL REFERENCES provider_configs(provider) ON DELETE CASCADE,
          vendor_location_id TEXT NOT NULL,
          vendor_label TEXT NULL,
          postal_code TEXT NULL,
          confidence REAL NOT NULL DEFAULT 1.0,
          verified INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL,
          UNIQUE (district_code, provider)
        )
      `);

      const now = new Date().toISOString();
      await legacyClient.execute({
        sql: `INSERT INTO provider_configs VALUES ('rajaongkir', 'RajaOngkir', 1, 1, 'round_robin', 5000, 0, 1, 'https://rajaongkir.komerce.id/api/v1', ?)`,
        args: [now],
      });
      await legacyClient.execute({
        sql: `INSERT INTO provider_configs VALUES ('biteship', 'Biteship', 1, 2, 'round_robin', 5000, 1, 1, 'https://api.biteship.com/v1', ?)`,
        args: [now],
      });
      await legacyClient.execute({
        sql: `INSERT INTO provider_configs VALUES ('apicoid', 'api.co.id', 1, 3, 'round_robin', 5000, 0, 1, 'https://use.api.co.id', ?)`,
        args: [now],
      });
      await legacyClient.execute({
        sql: `INSERT INTO vendor_api_keys (id, provider, label, encrypted_key, key_masked, created_at, updated_at) VALUES ('vk_legacy_1', 'rajaongkir', 'Legacy Key', 'enc', 'SMLS****', ?, ?)`,
        args: [now, now],
      });
      await legacyClient.execute(
        `INSERT INTO provinces VALUES ('31', 'DKI Jakarta')`
      );
      await legacyClient.execute(
        `INSERT INTO regencies VALUES ('3174', '31', 'Kota Adm. Jakarta Selatan', 'kota')`
      );
      await legacyClient.execute(
        `INSERT INTO districts VALUES ('317405', '3174', '31', 'Kebayoran Baru', 'Kota Adm. Jakarta Selatan', 'DKI Jakarta', '["12110"]', -6.2441, 106.7995, 'kebayoran baru')`
      );
      await legacyClient.execute({
        sql: `INSERT INTO location_vendor_mappings (district_code, provider, vendor_location_id, vendor_label, postal_code, confidence, verified, updated_at) VALUES ('317405', 'rajaongkir', '17491', 'KEBAYORAN BARU', '12110', 1.0, 1, ?)`,
        args: [now],
      });
      legacyClient.close();

      process.env.OPENRESI_BASE_URL = "https://openresi-eight.vercel.app";
      const migratedRepo = new TursoRepository({
        url: `file:${tmpDb}`,
        seedMockKeys: false,
      });
      await migratedRepo.ensureInitialized();

      const providers = await migratedRepo.listProviderConfigs();
      expect(providers.map((p) => [p.provider, p.priority])).toEqual([
        ["openresi", 1],
        ["rajaongkir", 2],
        ["biteship", 3],
        ["apicoid", 4],
      ]);
      expect(providers[0].enabled).toBe(true);
      expect(providers[0].base_url).toBe("https://openresi-eight.vercel.app");

      const keys = await migratedRepo.listVendorKeys("rajaongkir");
      expect(keys.some((k) => k.id === "vk_legacy_1")).toBe(true);

      const mapping = await migratedRepo.getVendorLocationMapping(
        "317405",
        "rajaongkir"
      );
      expect(mapping?.vendor_location_id).toBe("17491");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("maps regency courier hubs (e.g. Banyumas -> Purwokerto) strictly for origin, preserving destination", () => {
    const banyumas = {
      code: "330211",
      regency_code: "3302",
      province_code: "33",
      name: "Banyumas",
      regency_name: "Kabupaten Banyumas",
      province_name: "Jawa Tengah",
      postal_codes: ["53192"],
      latitude: -7.5162,
      longitude: 109.2939,
      search_text: "banyumas",
    };

    expect(formatOpenResiLocation(banyumas, "53192", "origin")).toBe(
      "Banyumas, Purwokerto, Jawa Tengah (53192)"
    );
    expect(formatOpenResiLocation(banyumas, "53192", "destination")).toBe(
      "Banyumas, Kabupaten Banyumas, Jawa Tengah (53192)"
    );
  });
});

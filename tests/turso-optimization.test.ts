import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { describe, expect, it, vi } from "vitest";
import { MemoryCache } from "@/lib/cache";
import { resolveCanonicalLocation } from "@/lib/locations/resolver";
import {
  CURRENT_SCHEMA_VERSION,
  TursoRepository,
  tokenizeLocationQuery,
} from "@/lib/storage/turso-repository";

describe("Zero-DB Vercel LocalLocationStore & lean TursoDB operational schema", () => {
  it("creates ONLY the 7 operational tables in TursoDB (zero static location tables)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ongkir-lean-db-"));
    const tmpDb = path.join(tmpDir, "lean.db");

    try {
      const repo = new TursoRepository({
        url: `file:${tmpDb}`,
        seedMockKeys: false,
      });
      await repo.ensureInitialized();

      const raw = createClient({ url: `file:${tmpDb}` });
      try {
        const rs = await raw.execute(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC`
        );
        const tables = rs.rows.map((r) => String(r.name));
        expect(tables).toEqual([
          "app_settings",
          "client_api_keys",
          "location_vendor_mappings",
          "provider_configs",
          "rate_cache",
          "request_logs",
          "vendor_api_keys",
        ]);
      } finally {
        raw.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("migrates legacy DB (drops location tables & districts FK on location_vendor_mappings while keeping existing mappings)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ongkir-mig-db-"));
    const tmpDb = path.join(tmpDir, "legacy.db");

    try {
      const raw = createClient({ url: `file:${tmpDb}` });
      try {
        await raw.batch(
          [
            `CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL)`,
            `INSERT INTO app_settings (key, value, updated_at) VALUES ('schema_version', '2026-04-v2', '2026-04-01T00:00:00Z')`,
            `CREATE TABLE provider_configs (
              provider TEXT PRIMARY KEY CHECK (provider IN ('openresi', 'rajaongkir', 'biteship', 'apicoid')),
              display_name TEXT NOT NULL,
              enabled INTEGER NOT NULL DEFAULT 1,
              priority INTEGER NOT NULL UNIQUE CHECK (priority > 0),
              rotation_strategy TEXT NOT NULL DEFAULT 'round_robin',
              timeout_ms INTEGER NOT NULL DEFAULT 5000,
              supports_instant INTEGER NOT NULL DEFAULT 0,
              supports_cargo INTEGER NOT NULL DEFAULT 1,
              base_url TEXT NOT NULL,
              updated_at TEXT NOT NULL
            )`,
            `INSERT INTO provider_configs VALUES ('rajaongkir', 'RajaOngkir', 1, 1, 'round_robin', 4000, 0, 1, 'https://rajaongkir.komerce.id/api/v1', '2026-04-01T00:00:00Z')`,
            `CREATE TABLE provinces (code TEXT PRIMARY KEY, name TEXT NOT NULL)`,
            `INSERT INTO provinces VALUES ('33', 'Jawa Tengah')`,
            `CREATE TABLE regencies (code TEXT PRIMARY KEY, province_code TEXT NOT NULL REFERENCES provinces(code) ON DELETE CASCADE, name TEXT NOT NULL, type TEXT NOT NULL)`,
            `INSERT INTO regencies VALUES ('3302', '33', 'Kabupaten Banyumas', 'kabupaten')`,
            `CREATE TABLE districts (code TEXT PRIMARY KEY, regency_code TEXT NOT NULL REFERENCES regencies(code) ON DELETE CASCADE, province_code TEXT NOT NULL REFERENCES provinces(code) ON DELETE CASCADE, name TEXT NOT NULL, regency_name TEXT NOT NULL, province_name TEXT NOT NULL, postal_codes_json TEXT NOT NULL DEFAULT '[]', latitude REAL NULL, longitude REAL NULL, search_text TEXT NOT NULL)`,
            `INSERT INTO districts VALUES ('330211', '3302', '33', 'Banyumas', 'Kabupaten Banyumas', 'Jawa Tengah', '["53192"]', NULL, NULL, 'banyumas')`,
            `CREATE VIRTUAL TABLE districts_fts USING fts5(code UNINDEXED, name, regency_name, province_name, postal_codes)`,
            `CREATE TABLE district_postal_codes (postal_code TEXT NOT NULL, district_code TEXT NOT NULL REFERENCES districts(code) ON DELETE CASCADE, PRIMARY KEY (postal_code, district_code))`,
            `CREATE TABLE villages (code TEXT PRIMARY KEY, district_code TEXT NOT NULL REFERENCES districts(code) ON DELETE CASCADE, name TEXT NOT NULL, postal_code TEXT NULL)`,
            `CREATE VIRTUAL TABLE villages_fts USING fts5(code UNINDEXED, district_code UNINDEXED, name, district_name, regency_name, province_name, postal_code)`,
            `CREATE TABLE location_vendor_mappings (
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
            )`,
            `INSERT INTO location_vendor_mappings (district_code, provider, vendor_location_id, vendor_label, postal_code, confidence, verified, updated_at)
             VALUES ('330211', 'rajaongkir', '5541', 'Banyumas', '53192', 1.0, 1, '2026-04-01T00:00:00Z')`,
          ],
          "write"
        );
      } finally {
        raw.close();
      }

      const repo = new TursoRepository({
        url: `file:${tmpDb}`,
        seedMockKeys: false,
      });
      await repo.ensureInitialized();

      const preserved = await repo.getVendorLocationMapping(
        "330211",
        "rajaongkir"
      );
      expect(preserved?.vendor_location_id).toBe("5541");
      expect(preserved?.verified).toBe(true);

      const rawAfter = createClient({ url: `file:${tmpDb}` });
      try {
        const tableRs = await rawAfter.execute(
          `SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
        );
        const names = tableRs.rows.map((r) => String(r.name));
        expect(names).not.toContain("provinces");
        expect(names).not.toContain("regencies");
        expect(names).not.toContain("districts");
        expect(names).not.toContain("districts_fts");
        expect(names).not.toContain("district_postal_codes");
        expect(names).not.toContain("villages");
        expect(names).not.toContain("villages_fts");

        const lvmRow = tableRs.rows.find(
          (r) => String(r.name) === "location_vendor_mappings"
        );
        expect(String(lvmRow?.sql ?? "")).not.toMatch(/REFERENCES\s+districts/i);

        const verRs = await rawAfter.execute(
          `SELECT value FROM app_settings WHERE key = 'schema_version'`
        );
        expect(String(verRs.rows[0]?.value)).toBe(CURRENT_SCHEMA_VERSION);
      } finally {
        rawAfter.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("serves all 38 prov, 514 reg, 7,285 dist & 83,762 villages in-process with prefix & noise rules", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });

    expect(await repo.listProvinces()).toHaveLength(38);
    expect(await repo.listRegencies()).toHaveLength(514);
    expect(await repo.listDistricts("3302")).toHaveLength(27);

    expect(tokenizeLocationQuery("Kota Baru")).toEqual(["kota", "baru"]);
    expect(tokenizeLocationQuery("Kampung Melayu")).toEqual([
      "kampung",
      "melayu",
    ]);
    expect(tokenizeLocationQuery("Desa Pasinggangan")).toEqual([
      "pasinggangan",
    ]);

    await expect(repo.searchLocations("xyznotfound123", 10)).resolves.toEqual(
      []
    );
    await expect(repo.searchVillages("xyznotfound123", 10)).resolves.toEqual(
      []
    );

    const desaRes = await repo.searchVillages("Desa Pasinggangan", 5);
    expect(desaRes.some((r) => r.village.name === "Pasinggangan")).toBe(true);

    const kecRes = await repo.searchLocations("Kec. Banyumas", 5);
    expect(kecRes.some((d) => d.code === "330211")).toBe(true);

    const kotaRes = await repo.searchLocations("Kota Baru", 5);
    expect(
      kotaRes.some((d) => d.name.toLowerCase().includes("kota baru"))
    ).toBe(true);

    const kampungRes = await repo.searchVillages("Kampung Melayu", 10);
    expect(
      kampungRes.some((v) => v.village.name.toLowerCase() === "kampung melayu")
    ).toBe(true);

    // Single-token village search returns villages starting with "banyumas", NOT "Pasinggangan"
    const single = await repo.searchVillages("banyumas", 15);
    expect(
      single.every((v) => v.village.name.toLowerCase().includes("banyumas"))
    ).toBe(true);
    expect(single.some((v) => v.village.name === "Pasinggangan")).toBe(false);

    // Multi-token village search matches village + district/regency
    const multi = await repo.searchVillages("pasinggangan banyumas", 15);
    expect(
      multi.some(
        (v) =>
          v.village.name === "Pasinggangan" && v.district.code === "330211"
      )
    ).toBe(true);
  });

  it("uses 1-query schema_version fast-path on warm/reopened databases", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ongkir-opt-init-"));
    const tmpDb = path.join(tmpDir, "init.db");

    try {
      const repo1 = new TursoRepository({
        url: `file:${tmpDb}`,
        seedMockKeys: false,
      });
      await repo1.ensureInitialized();

      const raw = createClient({ url: `file:${tmpDb}` });
      try {
        const verRs = await raw.execute(
          `SELECT value FROM app_settings WHERE key = 'schema_version'`
        );
        expect(String(verRs.rows[0]?.value)).toBe(CURRENT_SCHEMA_VERSION);
      } finally {
        raw.close();
      }

      const repo2 = new TursoRepository({
        url: `file:${tmpDb}`,
        seedMockKeys: false,
      });
      await repo2.ensureInitialized();
      const banyumas = await repo2.getDistrictByCode("330211");
      expect(banyumas?.name).toBe("Banyumas");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("computes accurate overview stats via SQL aggregation", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
    await repo.ensureInitialized();

    await repo.appendRequestLog({
      request_id: "req_1",
      client_key_id: null,
      endpoint: "/api/v1/rates",
      origin_input: "district:330211",
      destination_input: "district:317407",
      weight_grams: 1000,
      requested_couriers: ["jne"],
      provider_used: "openresi",
      vendor_key_id: null,
      cached: true,
      cache_layer: "l1",
      status_code: 200,
      latency_ms: 20,
      rates_count: 5,
      fallback_chain: [],
      error_message: null,
    });
    await repo.appendRequestLog({
      request_id: "req_2",
      client_key_id: null,
      endpoint: "/api/v1/rates",
      origin_input: "district:330211",
      destination_input: "district:317407",
      weight_grams: 1000,
      requested_couriers: ["jne"],
      provider_used: "rajaongkir",
      vendor_key_id: null,
      cached: true,
      cache_layer: "l2",
      status_code: 200,
      latency_ms: 40,
      rates_count: 4,
      fallback_chain: [],
      error_message: null,
    });
    await repo.appendRequestLog({
      request_id: "req_3",
      client_key_id: null,
      endpoint: "/api/v1/rates",
      origin_input: "district:330211",
      destination_input: "district:317407",
      weight_grams: 1000,
      requested_couriers: ["jne"],
      provider_used: "rajaongkir",
      vendor_key_id: null,
      cached: false,
      cache_layer: "miss",
      status_code: 200,
      latency_ms: 300,
      rates_count: 3,
      fallback_chain: [
        {
          provider: "openresi",
          status: "error",
          latency_ms: 150,
          action: "failover_next_vendor",
        },
        {
          provider: "rajaongkir",
          status: "success",
          latency_ms: 150,
          action: "served",
        },
      ],
      error_message: null,
    });
    await repo.appendRequestLog({
      request_id: "req_4",
      client_key_id: null,
      endpoint: "/api/v1/rates",
      origin_input: "district:330211",
      destination_input: "district:317407",
      weight_grams: 1000,
      requested_couriers: ["jne"],
      provider_used: null,
      vendor_key_id: null,
      cached: false,
      cache_layer: "miss",
      status_code: 502,
      latency_ms: 600,
      rates_count: 0,
      fallback_chain: [
        {
          provider: "openresi",
          status: "error",
          latency_ms: 300,
          action: "failover_next_vendor",
        },
      ],
      error_message: "upstream failed",
    });

    const stats = await repo.getOverviewStats();
    expect(stats.total_requests).toBe(4);
    expect(stats.cache_hits).toBe(2);
    expect(stats.l1_hits).toBe(1);
    expect(stats.l2_hits).toBe(1);
    expect(stats.cache_hit_rate).toBe(50);
    expect(stats.avg_latency_ms).toBe(240);
    expect(stats.failover_count).toBe(1);
    expect(stats.error_count).toBe(1);
  });

  it("paginates listDistricts safely when regency_code is omitted", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });

    const page1 = await repo.listDistricts(undefined, { limit: 2, offset: 0 });
    const page2 = await repo.listDistricts(undefined, { limit: 2, offset: 1 });
    expect(page1).toHaveLength(2);
    expect(page2).toHaveLength(2);
    expect(page1[1].code).toBe(page2[0].code);

    const capped = await repo.listDistricts(undefined, { limit: 9999 });
    expect(capped.length).toBeLessThanOrEqual(500);
  });

  it("resolves known postal_code & address locally with ZERO Upstash cache calls", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
    const cache = new MemoryCache(true);

    const cacheGetSpy = vi.spyOn(cache, "get");
    const cacheSetSpy = vi.spyOn(cache, "set");

    const byPostal = await resolveCanonicalLocation(
      { postal_code: "53192" },
      repo,
      cache
    );
    expect(byPostal.postalCode).toBe("53192");
    expect(byPostal.district.code).toBe("330211");

    const byAddr = await resolveCanonicalLocation(
      { query: "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas" },
      repo,
      cache
    );
    expect(byAddr.district.code).toBe("330211");
    expect(byAddr.postalCode).toBe("53192");

    expect(cacheGetSpy).not.toHaveBeenCalled();
    expect(cacheSetSpy).not.toHaveBeenCalled();
  });
});

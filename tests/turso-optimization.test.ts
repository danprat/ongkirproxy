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

describe("TursoDB query-plan, cold-start, and caching optimizations", () => {
  it("uses FTS5 virtual table index + PK lookup with zero full-table SCAN on districts and villages", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ongkir-opt-plan-"));
    const tmpDb = path.join(tmpDir, "plan.db");

    try {
      const repo = new TursoRepository({
        url: `file:${tmpDb}`,
        seedMockKeys: false,
      });
      await repo.ensureInitialized();

      const raw = createClient({ url: `file:${tmpDb}` });
      try {
        const distPlan = await raw.execute({
          sql: `EXPLAIN QUERY PLAN
                SELECT d.*
                FROM (
                  SELECT code, rank
                  FROM districts_fts
                  WHERE districts_fts MATCH ?
                  ORDER BY rank
                  LIMIT ?
                ) f
                JOIN districts d ON d.code = f.code
                ORDER BY f.rank, d.name ASC`,
          args: ["banyumas*", 15],
        });
        const distDetails = distPlan.rows.map((r) => String(r.detail));
        expect(distDetails.some((d) => d.includes("CO-ROUTINE"))).toBe(true);
        expect(distDetails.some((d) => d.includes("VIRTUAL TABLE INDEX"))).toBe(
          true
        );
        expect(
          distDetails.some(
            (d) => d.includes("SEARCH d USING") && d.includes("INDEX")
          )
        ).toBe(true);
        expect(distDetails.some((d) => /^SCAN districts\b/i.test(d))).toBe(
          false
        );

        const villagePlan = await raw.execute({
          sql: `EXPLAIN QUERY PLAN
                SELECT v.code AS v_code, d.code AS d_code
                FROM (
                  SELECT code, rank
                  FROM villages_fts
                  WHERE villages_fts MATCH ?
                  ORDER BY rank
                  LIMIT ?
                ) f
                JOIN villages v ON v.code = f.code
                JOIN districts d ON d.code = v.district_code
                ORDER BY f.rank, v.name ASC`,
          args: ["{name postal_code} : pasing*", 15],
        });
        const villageDetails = villagePlan.rows.map((r) => String(r.detail));
        expect(villageDetails.some((d) => d.includes("CO-ROUTINE"))).toBe(true);
        expect(
          villageDetails.some((d) => d.includes("VIRTUAL TABLE INDEX"))
        ).toBe(true);
        expect(
          villageDetails.some(
            (d) => d.includes("SEARCH v USING") && d.includes("INDEX")
          )
        ).toBe(true);
        expect(
          villageDetails.some((d) => /^SCAN (v|villages)\b/i.test(d))
        ).toBe(false);

        const listPlan = await raw.execute({
          sql: `EXPLAIN QUERY PLAN SELECT * FROM districts ORDER BY name ASC LIMIT 100 OFFSET 0`,
        });
        const listDetails = listPlan.rows.map((r) => String(r.detail));
        expect(
          listDetails.some((d) => d.includes("districts_name_idx"))
        ).toBe(true);
        expect(
          listDetails.some((d) => d.includes("TEMP B-TREE FOR ORDER BY"))
        ).toBe(false);
      } finally {
        raw.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("returns empty array cleanly on unknown queries without LIKE fallback", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
    await repo.ensureInitialized();

    await expect(repo.searchLocations("xyznotfound123", 10)).resolves.toEqual(
      []
    );
    await expect(repo.searchVillages("xyznotfound123", 10)).resolves.toEqual(
      []
    );
  });

  it("strips admin noise prefixes while preserving 'Kota' and 'Kampung'", async () => {
    expect(tokenizeLocationQuery("Kota Baru")).toEqual(["kota", "baru"]);
    expect(tokenizeLocationQuery("Kampung Melayu")).toEqual([
      "kampung",
      "melayu",
    ]);
    expect(tokenizeLocationQuery("Desa Pasinggangan")).toEqual([
      "pasinggangan",
    ]);

    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
    await repo.ensureInitialized();
    const banyumas = await repo.getDistrictByCode("330211");
    expect(banyumas).not.toBeNull();

    await repo.upsertFullIndonesiaBulk({
      provinces: [
        { code: "33", name: "Jawa Tengah" },
        { code: "31", name: "DKI Jakarta" },
        { code: "63", name: "Kalimantan Selatan" },
      ],
      regencies: [
        {
          code: "3302",
          province_code: "33",
          name: "Kabupaten Banyumas",
          type: "kabupaten",
        },
        {
          code: "3175",
          province_code: "31",
          name: "Kota Administrasi Jakarta Timur",
          type: "kota",
        },
        {
          code: "6302",
          province_code: "63",
          name: "Kabupaten Kotabaru",
          type: "kabupaten",
        },
      ],
      districts: [
        banyumas!,
        {
          code: "630206",
          regency_code: "6302",
          province_code: "63",
          name: "Kota Baru Utara",
          regency_name: "Kabupaten Kotabaru",
          province_name: "Kalimantan Selatan",
          postal_codes: ["72111"],
          latitude: null,
          longitude: null,
          search_text: "kota baru utara kotabaru kalimantan selatan 72111",
        },
        {
          code: "317503",
          regency_code: "3175",
          province_code: "31",
          name: "Jatinegara",
          regency_name: "Kota Administrasi Jakarta Timur",
          province_name: "DKI Jakarta",
          postal_codes: ["13320"],
          latitude: null,
          longitude: null,
          search_text: "jatinegara jakarta timur dki jakarta 13320",
        },
      ],
      villages: [
        {
          code: "3302112002",
          district_code: "330211",
          name: "Pasinggangan",
          district_name: banyumas!.name,
          regency_name: banyumas!.regency_name,
          province_name: banyumas!.province_name,
          postal_code: "53192",
        },
        {
          code: "3175031002",
          district_code: "317503",
          name: "Kampung Melayu",
          district_name: "Jatinegara",
          regency_name: "Kota Administrasi Jakarta Timur",
          province_name: "DKI Jakarta",
          postal_code: "13320",
        },
      ],
    });

    const desaRes = await repo.searchVillages("Desa Pasinggangan", 5);
    expect(desaRes.map((r) => r.village.name)).toContain("Pasinggangan");

    const kecRes = await repo.searchLocations("Kec. Banyumas", 5);
    expect(kecRes.some((d) => d.code === "330211")).toBe(true);

    const kotaRes = await repo.searchLocations("Kota Baru", 5);
    expect(kotaRes.some((d) => d.code === "630206")).toBe(true);

    const kampungRes = await repo.searchVillages("Kampung Melayu", 5);
    expect(kampungRes.some((v) => v.village.name === "Kampung Melayu")).toBe(
      true
    );
  });

  it("scopes single-token village searches to {name postal_code} only", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
    await repo.ensureInitialized();
    const banyumas = await repo.getDistrictByCode("330211");
    expect(banyumas).not.toBeNull();

    await repo.upsertFullIndonesiaBulk({
      provinces: [{ code: "33", name: "Jawa Tengah" }],
      regencies: [
        {
          code: "3302",
          province_code: "33",
          name: "Kabupaten Banyumas",
          type: "kabupaten",
        },
      ],
      districts: [banyumas!],
      villages: [
        {
          code: "3302112002",
          district_code: "330211",
          name: "Pasinggangan",
          district_name: banyumas!.name,
          regency_name: banyumas!.regency_name,
          province_name: banyumas!.province_name,
          postal_code: "53192",
        },
        {
          code: "3302112003",
          district_code: "330211",
          name: "Banyumas",
          district_name: banyumas!.name,
          regency_name: banyumas!.regency_name,
          province_name: banyumas!.province_name,
          postal_code: "53192",
        },
      ],
    });

    const single = await repo.searchVillages("banyumas", 15);
    expect(single.map((v) => v.village.name)).toEqual(["Banyumas"]);

    const multi = await repo.searchVillages("pasinggangan banyumas", 15);
    expect(multi.map((v) => v.village.name)).toEqual(["Pasinggangan"]);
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
    await repo.ensureInitialized();

    const page1 = await repo.listDistricts(undefined, { limit: 2, offset: 0 });
    const page2 = await repo.listDistricts(undefined, { limit: 2, offset: 1 });
    expect(page1).toHaveLength(2);
    expect(page2).toHaveLength(2);
    expect(page1[1].code).toBe(page2[0].code);

    const capped = await repo.listDistricts(undefined, { limit: 9999 });
    expect(capped.length).toBeLessThanOrEqual(500);
  });

  it("caches postal_code lookups in L1 during resolveCanonicalLocation", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
    await repo.ensureInitialized();
    const cache = new MemoryCache(true);

    const spy = vi.spyOn(repo, "getDistrictsByPostalCode");

    const first = await resolveCanonicalLocation(
      { postal_code: "53192" },
      repo,
      cache
    );
    const second = await resolveCanonicalLocation(
      { postal_code: "53192" },
      repo,
      cache
    );

    expect(first.postalCode).toBe("53192");
    expect(second.district.code).toBe(first.district.code);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

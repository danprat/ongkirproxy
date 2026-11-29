import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const PORT = 3099;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DEMO_KEY = "ongkir_test_demo_key_12345";
const DB_REL = ".local-data/e2e.db";
const DB_ABS = path.resolve(process.cwd(), DB_REL);

function cleanupDbFiles() {
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${DB_ABS}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

async function waitForHealth(timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/health`);
      if (res.ok) return;
    } catch {
      // keep polling until Next.js server accepts connections
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server did not become healthy within ${timeoutMs}ms`);
}

function extractCookie(res: Response, name: string): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${name}=([^;]+)`));
  if (!match) {
    throw new Error(`Missing cookie ${name} in response`);
  }
  return `${name}=${match[1]}`;
}

async function runE2E() {
  cleanupDbFiles();

  let server: ChildProcess | null = null;
  let serverLogs = "";

  const startCmd = fs.existsSync(path.resolve(process.cwd(), ".next/BUILD_ID"))
    ? ["next", "start", "-p", String(PORT), "-H", "127.0.0.1"]
    : ["next", "dev", "-p", String(PORT), "-H", "127.0.0.1"];

  console.log(`Starting Next.js server (${startCmd.join(" ")}) on ${BASE_URL}...`);
  server = spawn("npx", startCmd, {
    env: {
      ...process.env,
      TURSO_DATABASE_URL: `file:${DB_REL}`,
      TURSO_AUTH_TOKEN: "",
      CACHE_BACKEND: "memory",
      VENDOR_MODE: "mock",
      OPENRESI_BASE_URL: "",
      OPENRESI_API_KEY: "",
      ADMIN_EMAIL: "admin@ongkirproxy.local",
      ADMIN_PASSWORD: "admin123456",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  server.stdout?.on("data", (d) => {
    serverLogs += d.toString();
  });
  server.stderr?.on("data", (d) => {
    serverLogs += d.toString();
  });

  try {
    await waitForHealth(35_000);
    console.log("[1/17] Health check OK (libsql-local + FTS5)");

    const healthRes = await fetch(`${BASE_URL}/api/v1/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, "ok");
    assert.equal(healthJson.runtime.storage_backend, "libsql-local");
    assert.equal(healthJson.providers.length, 4);

    const openApiRes = await fetch(`${BASE_URL}/api/openapi.json`);
    assert.equal(openApiRes.status, 200);
    const openApiJson = await openApiRes.json();
    assert.equal(openApiJson.openapi, "3.1.0");
    assert.ok(openApiJson.paths["/api/v1/rates"]);
    console.log("[2/17] OpenAPI 3.1.0 JSON OK");

    for (const pagePath of ["/", "/docs", "/login"]) {
      const pageRes = await fetch(`${BASE_URL}${pagePath}`);
      assert.equal(pageRes.status, 200, `Expected 200 for ${pagePath}`);
    }
    console.log("[3/17] Public UI routes (/, /docs, /login) OK");

    const unauthRates = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(unauthRates.status, 401);

    const badKeyRates = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": "ongkir_invalid_xyz",
      },
      body: JSON.stringify({}),
    });
    assert.equal(badKeyRates.status, 401);
    console.log("[4/17] Consumer auth guard (401 missing/invalid key) OK");

    // FTS5 Location search (Banyumas + Kebayoran + Postal Code)
    const bmsRes = await fetch(
      `${BASE_URL}/api/v1/locations/search?q=banyumas`,
      { headers: { "x-api-key": DEMO_KEY } }
    );
    assert.equal(bmsRes.status, 200);
    const bmsJson = await bmsRes.json();
    assert.ok(
      bmsJson.data.some((d: { district_code: string }) => d.district_code === "330211")
    );

    const postalRes = await fetch(
      `${BASE_URL}/api/v1/locations/search?q=40151`,
      { headers: { "x-api-key": DEMO_KEY } }
    );
    assert.equal(postalRes.status, 200);
    const postalJson = await postalRes.json();
    assert.equal(postalJson.data[0].district_code, "327301");
    console.log("[5/17] FTS5 location search (Banyumas & postal code) OK");

    const provRes = await fetch(`${BASE_URL}/api/v1/locations/provinces`, {
      headers: { "x-api-key": DEMO_KEY },
    });
    assert.equal(provRes.status, 200);
    const regRes = await fetch(
      `${BASE_URL}/api/v1/locations/regencies?province_code=33`,
      { headers: { "x-api-key": DEMO_KEY } }
    );
    assert.equal(regRes.status, 200);
    const distRes = await fetch(
      `${BASE_URL}/api/v1/locations/districts?regency_code=3302`,
      { headers: { "x-api-key": DEMO_KEY } }
    );
    assert.equal(distRes.status, 200);
    const distJson = await distRes.json();
    assert.equal(distJson.count, 27);
    const couriersRes = await fetch(`${BASE_URL}/api/v1/couriers`);
    assert.equal(couriersRes.status, 200);
    console.log("[6/17] Location hierarchy (27 Banyumas districts) & couriers OK");

    // Primary rate calculation & Balanced Smart Cache (weight bucket + cross-courier filter)
    const rate1Res = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": DEMO_KEY,
      },
      body: JSON.stringify({
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 650,
        couriers: ["jne"],
      }),
    });
    assert.equal(rate1Res.status, 200);
    const rate1 = await rate1Res.json();
    assert.equal(rate1.success, true);
    assert.equal(rate1.meta.provider, "rajaongkir");
    assert.equal(rate1.meta.cached, false);
    assert.equal(rate1.meta.weight_bucket_grams, 1000);
    assert.ok(rate1.data.rates.every((r: { courier_code: string }) => r.courier_code === "jne"));
    console.log("[7/17] Primary RajaOngkir unified rates (bucket 650g -> 1000g) OK");

    // Different weight (900g) + different courier filter (sicepat, jnt) -> L1 Smart Cache HIT!
    const rate2Res = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": DEMO_KEY,
      },
      body: JSON.stringify({
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 900,
        couriers: ["sicepat", "jnt"],
      }),
    });
    assert.equal(rate2Res.status, 200);
    const rate2 = await rate2Res.json();
    assert.equal(rate2.meta.cached, true);
    assert.equal(rate2.meta.cache_layer, "l1");
    assert.ok(rate2.data.rates.some((r: { courier_code: string }) => r.courier_code === "sicepat"));
    console.log("[8/17] Smart Cache L1 hit across weight bucket & different courier filter OK");

    const rawRes = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": DEMO_KEY,
      },
      body: JSON.stringify({
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1200,
        couriers: ["jne", "sicepat"],
        bypass_cache: true,
        include_raw: true,
      }),
    });
    assert.equal(rawRes.status, 200);
    const rawJson = await rawRes.json();
    assert.equal(rawJson.meta.cached, false);
    assert.equal(rawJson.meta.weight_bucket_grams, 2000);
    assert.ok(rawJson.data.raw);
    console.log("[9/17] bypass_cache + include_raw + 1200g -> 2000g bucket OK");

    const apicoidRes = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": DEMO_KEY,
      },
      body: JSON.stringify({
        origin: { postal_code: "12110" },
        destination: { postal_code: "40151" },
        weight_grams: 1500,
        provider: "apicoid",
      }),
    });
    assert.equal(apicoidRes.status, 200);
    const apicoidJson = await apicoidRes.json();
    assert.equal(apicoidJson.meta.provider, "apicoid");
    console.log("[10/17] Explicit provider override (api.co.id V2 + postal_code) OK");

    const instantRes = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": DEMO_KEY,
      },
      body: JSON.stringify({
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
      }),
    });
    assert.equal(instantRes.status, 200);
    const instantJson = await instantRes.json();
    assert.equal(instantJson.meta.provider, "biteship");
    assert.ok(
      instantJson.data.rates.some(
        (r: { courier_code: string }) => r.courier_code === "gosend"
      )
    );
    console.log("[11/17] Instant courier smart routing -> Biteship OK");

    const loginRes = await fetch(`${BASE_URL}/api/admin/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "admin@ongkirproxy.local",
        password: "admin123456",
      }),
    });
    assert.equal(loginRes.status, 200);
    const adminCookie = extractCookie(loginRes, "ongkir_admin_session");
    console.log("[12/17] Admin login session cookie OK");

    // Purge Rate Cache (epoch bump + L2 wipe) -> next regular check must MISS
    const purgeRes = await fetch(`${BASE_URL}/api/admin/cache/purge`, {
      method: "POST",
      headers: { Cookie: adminCookie },
    });
    assert.equal(purgeRes.status, 200);
    const purgeJson = await purgeRes.json();
    assert.equal(purgeJson.success, true);
    assert.equal(purgeJson.new_epoch, "2");

    const postPurgeRes = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": DEMO_KEY },
      body: JSON.stringify({
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 650,
        couriers: ["jne"],
      }),
    });
    const postPurgeJson = await postPurgeRes.json();
    assert.equal(postPurgeJson.meta.cached, false);
    console.log("[13/17] Admin Purge Rate Cache (epoch v2 + L2 wipe) OK");

    await fetch(`${BASE_URL}/api/admin/providers`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        provider: "rajaongkir",
        rotation_strategy: "priority",
      }),
    });

    const vkListRes = await fetch(
      `${BASE_URL}/api/admin/vendor-keys?provider=rajaongkir`,
      { headers: { Cookie: adminCookie } }
    );
    const vkList = (await vkListRes.json()).data as Array<{
      id: string;
      label: string;
      encrypted_key?: unknown;
    }>;
    assert.equal(vkList[0].encrypted_key, undefined, "Never leak encrypted_key");

    await fetch(`${BASE_URL}/api/admin/vendor-keys/${vkList[0].id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ mock_behavior: "rate_limit_429" }),
    });

    const lvl1Res = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": DEMO_KEY },
      body: JSON.stringify({
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1000,
        couriers: ["jne", "sicepat", "jnt"],
        bypass_cache: true,
      }),
    });
    assert.equal(lvl1Res.status, 200);
    const lvl1Json = await lvl1Res.json();
    assert.equal(lvl1Json.meta.provider, "rajaongkir");
    assert.equal(lvl1Json.meta.vendor_key_label, vkList[1].label);
    assert.equal(lvl1Json.meta.fallback_chain[0].error_code, "RATE_LIMIT");
    console.log("[14/17] Level-1 Failover (Key #1 429 -> Key #2 RajaOngkir) OK");

    await fetch(`${BASE_URL}/api/admin/vendor-keys/${vkList[1].id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ mock_behavior: "rate_limit_429" }),
    });

    const lvl2Res = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": DEMO_KEY },
      body: JSON.stringify({
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1000,
        couriers: ["jne", "sicepat", "jnt"],
        bypass_cache: true,
      }),
    });
    assert.equal(lvl2Res.status, 200);
    const lvl2Json = await lvl2Res.json();
    assert.equal(lvl2Json.meta.provider, "biteship");
    assert.ok(
      lvl2Json.meta.fallback_chain.some(
        (a: { provider: string; status: string }) =>
          a.provider === "rajaongkir" && a.status === "skipped"
      )
    );
    console.log("[15/17] Level-2 Failover (RajaOngkir exhausted -> Biteship) OK");

    const ckCreateRes = await fetch(`${BASE_URL}/api/admin/client-keys`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        name: "E2E Rate-Limited Client",
        rate_limit_per_min: 2,
      }),
    });
    assert.equal(ckCreateRes.status, 201);
    const ckJson = await ckCreateRes.json();
    const limitedKey = ckJson.plaintext_key as string;
    assert.ok(limitedKey.startsWith("ongkir_live_"));

    for (let i = 0; i < 2; i++) {
      const okCall = await fetch(`${BASE_URL}/api/v1/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": limitedKey },
        body: JSON.stringify({
          origin: { district_code: "317405" },
          destination: { district_code: "327301" },
          weight_grams: 1000,
        }),
      });
      assert.equal(okCall.status, 200);
    }
    const throttledCall = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": limitedKey },
      body: JSON.stringify({
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1000,
      }),
    });
    assert.equal(throttledCall.status, 429);
    console.log("[16/17] Client Key generation + L1 auth cache + 429 rate limiting OK");

    const pgRes = await fetch(`${BASE_URL}/api/admin/playground`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        origin: { district_code: "317405" },
        destination: { district_code: "327301" },
        weight_grams: 1000,
        bypass_cache: true,
      }),
    });
    assert.equal(pgRes.status, 200);

    const ovRes = await fetch(`${BASE_URL}/api/admin/overview`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(ovRes.status, 200);
    const ovJson = await ovRes.json();
    assert.ok(ovJson.stats.total_requests >= 6);
    assert.equal(ovJson.runtime.storage_backend, "libsql-local");

    const logsRes = await fetch(`${BASE_URL}/api/admin/logs`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(logsRes.status, 200);

    const mapRes = await fetch(`${BASE_URL}/api/admin/locations/mappings`, {
      headers: { Cookie: adminCookie },
    });
    assert.equal(mapRes.status, 200);
    const mapJson = await mapRes.json();
    assert.ok(mapJson.count >= 2);
    console.log("[17/17] Admin Playground, Overview, Logs, Mappings OK");

    console.log("\nALL 17 TURSO + SMART CACHE E2E CHECKS PASSED!");
  } catch (err) {
    console.error("\nE2E FAILED:", err);
    console.error("\n--- Server Logs ---\n", serverLogs);
    process.exitCode = 1;
  } finally {
    if (server) {
      server.kill("SIGTERM");
    }
    cleanupDbFiles();
  }
}

void runE2E();

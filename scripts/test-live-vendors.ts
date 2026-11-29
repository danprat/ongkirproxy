import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const PORT = 3098;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const DEMO_KEY = "ongkir_test_demo_key_12345";
const DB_REL = ".local-data/live-e2e.db";
const DB_ABS = path.resolve(process.cwd(), DB_REL);
const CREDENTIALS_FILE = path.resolve(process.cwd(), "api.co.id.txt");

function cleanupDbFiles() {
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${DB_ABS}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
}

function parseCredentialsFile(): {
  apicoidKeys: string[];
  biteshipKey: string;
} {
  if (!fs.existsSync(CREDENTIALS_FILE)) {
    throw new Error(`Missing credentials file at ${CREDENTIALS_FILE}`);
  }
  const lines = fs
    .readFileSync(CREDENTIALS_FILE, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const apicoidKeys = lines.filter((l) => /^[A-Za-z0-9]{40,64}$/.test(l));
  const biteshipKey = lines.find((l) => l.startsWith("biteship_live."));

  assert.ok(apicoidKeys.length >= 2, "Expected >= 2 api.co.id keys in api.co.id.txt");
  assert.ok(biteshipKey, "Expected a biteship_live.* key in api.co.id.txt");
  return { apicoidKeys, biteshipKey };
}

async function waitForHealth(timeoutMs = 30_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/health`);
      if (res.ok) return;
    } catch {
      // Wait for Next.js server
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server did not become healthy within ${timeoutMs}ms`);
}

function extractCookie(res: Response, name: string): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(new RegExp(`${name}=([^;]+)`));
  if (!match) {
    throw new Error(`Missing cookie ${name}`);
  }
  return `${name}=${match[1]}`;
}

async function runLiveTest() {
  const { apicoidKeys, biteshipKey } = parseCredentialsFile();
  console.log(
    `Loaded ${apicoidKeys.length} live api.co.id keys and 1 live Biteship key (redacted).`
  );

  cleanupDbFiles();

  let server: ChildProcess | null = null;
  let serverLogs = "";

  const startCmd = fs.existsSync(path.resolve(process.cwd(), ".next/BUILD_ID"))
    ? ["next", "start", "-p", String(PORT), "-H", "127.0.0.1"]
    : ["next", "dev", "-p", String(PORT), "-H", "127.0.0.1"];

  console.log(`Starting live-mode Next.js server on ${BASE_URL}...`);
  server = spawn("npx", startCmd, {
    env: {
      ...process.env,
      TURSO_DATABASE_URL: `file:${DB_REL}`,
      TURSO_AUTH_TOKEN: "",
      CACHE_BACKEND: "memory",
      VENDOR_MODE: "live",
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

    const healthJson = await (await fetch(`${BASE_URL}/api/v1/health`)).json();
    assert.equal(healthJson.runtime.vendor_mode, "live");
    assert.equal(healthJson.runtime.storage_backend, "libsql-local");
    console.log("[1/6] Server booted in VENDOR_MODE=live with Turso/libSQL");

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

    const existingKeys = (
      await (
        await fetch(`${BASE_URL}/api/admin/vendor-keys`, {
          headers: { Cookie: adminCookie },
        })
      ).json()
    ).data as Array<{ id: string }>;

    for (const k of existingKeys) {
      await fetch(`${BASE_URL}/api/admin/vendor-keys/${k.id}`, {
        method: "DELETE",
        headers: { Cookie: adminCookie },
      });
    }

    const bsCreate = await fetch(`${BASE_URL}/api/admin/vendor-keys`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        provider: "biteship",
        label: "Live Biteship #1",
        api_key: biteshipKey,
        priority: 1,
      }),
    });
    assert.equal(bsCreate.status, 201);

    for (let i = 0; i < apicoidKeys.length; i++) {
      const res = await fetch(`${BASE_URL}/api/admin/vendor-keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: adminCookie },
        body: JSON.stringify({
          provider: "apicoid",
          label: `Live api.co.id #${i + 1}`,
          api_key: apicoidKeys[i],
          priority: i + 1,
        }),
      });
      assert.equal(res.status, 201);
    }

    await fetch(`${BASE_URL}/api/admin/providers`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({ provider: "rajaongkir", enabled: false }),
    });
    await fetch(`${BASE_URL}/api/admin/providers`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: adminCookie },
      body: JSON.stringify({
        ordered_providers: ["biteship", "apicoid", "rajaongkir"],
      }),
    });
    console.log(
      `[2/6] Configured live key pool (1 Biteship + ${apicoidKeys.length} api.co.id keys)`
    );

    // 3. Real Live Level-2 Failover: Biteship (402) -> api.co.id (200 OK)
    const failoverRes = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": DEMO_KEY },
      body: JSON.stringify({
        origin: { district_code: "330211" },
        destination: { district_code: "317405" },
        weight_grams: 500,
        couriers: ["jne"],
      }),
    });
    assert.equal(failoverRes.status, 200);
    const failoverJson = await failoverRes.json();
    assert.equal(failoverJson.success, true);
    assert.equal(failoverJson.meta.provider, "apicoid");
    assert.equal(failoverJson.meta.cached, false);
    assert.equal(failoverJson.meta.weight_bucket_grams, 1000);
    assert.ok(failoverJson.data.rates.every((r: { courier_code: string }) => r.courier_code === "jne"));

    const biteshipErr = failoverJson.meta.fallback_chain.find(
      (a: { provider: string; status: string }) =>
        a.provider === "biteship" && a.status === "error"
    );
    assert.ok(biteshipErr, "Expected Biteship error in fallback_chain");
    assert.equal(biteshipErr.http_status, 402);
    console.log(
      `[3/6] Live Failover OK: Biteship 402 -> api.co.id 200 (${failoverJson.data.rates.length} JNE rates from unfiltered cache, ${failoverJson.meta.latency_ms}ms)`
    );

    // 4. Smart Cache Hit across DIFFERENT weight (850g <= 1kg) & DIFFERENT couriers (["sicepat", "idexpress"]) -> 0 vendor calls!
    const smartHitRes = await fetch(`${BASE_URL}/api/v1/rates`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": DEMO_KEY },
      body: JSON.stringify({
        origin: { district_code: "330211" },
        destination: { district_code: "317405" },
        weight_grams: 850,
        couriers: ["sicepat", "idexpress"],
      }),
    });
    assert.equal(smartHitRes.status, 200);
    const smartHitJson = await smartHitRes.json();
    assert.equal(smartHitJson.meta.cached, true);
    assert.equal(smartHitJson.meta.cache_layer, "l1");
    assert.ok(
      smartHitJson.data.rates.some(
        (r: { courier_code: string }) => r.courier_code === "sicepat"
      )
    );
    console.log(
      `[4/6] Live Smart Cache Hit OK (850g + ["sicepat","idexpress"] served from 500g JNE call in ${smartHitJson.meta.latency_ms}ms!)`
    );

    // 5. Live Multi-Key Round-Robin Rotation
    const labelsUsed = new Set<string>([failoverJson.meta.vendor_key_label]);
    for (let i = 0; i < 2; i++) {
      const rrRes = await fetch(`${BASE_URL}/api/v1/rates`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": DEMO_KEY },
        body: JSON.stringify({
          origin: { district_code: "330211" },
          destination: { district_code: "317405" },
          weight_grams: 1000,
          couriers: ["jne", "sicepat", "idexpress"],
          provider: "apicoid",
          bypass_cache: true,
        }),
      });
      assert.equal(rrRes.status, 200);
      const rrJson = await rrRes.json();
      assert.equal(rrJson.meta.provider, "apicoid");
      assert.ok(rrJson.data.rates.length > 0);
      labelsUsed.add(rrJson.meta.vendor_key_label);
    }
    assert.ok(
      labelsUsed.size >= 2,
      `Expected round-robin across >=2 distinct api.co.id keys, got: ${Array.from(labelsUsed).join(", ")}`
    );
    console.log(
      `[5/6] Live Multi-Key Round-Robin OK (${Array.from(labelsUsed).join(" -> ")})`
    );

    // 6. Overview reports L2 entry stored
    const ovRes = await fetch(`${BASE_URL}/api/admin/overview`, {
      headers: { Cookie: adminCookie },
    });
    const ovJson = await ovRes.json();
    assert.ok(ovJson.stats.l2_entries_count >= 1);
    console.log(
      `[6/6] Overview telemetry OK (L2 cached routes: ${ovJson.stats.l2_entries_count})`
    );

    console.log("\nALL 6 LIVE VENDOR + SMART CACHE CHECKS PASSED!");
  } catch (err) {
    console.error("\nLIVE TEST FAILED:", err);
    console.error("\n--- Server Logs ---\n", serverLogs);
    process.exitCode = 1;
  } finally {
    if (server) {
      server.kill("SIGTERM");
    }
    cleanupDbFiles();
  }
}

void runLiveTest();

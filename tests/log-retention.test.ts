import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { afterEach, describe, expect, it } from "vitest";
import { TursoRepository } from "@/lib/storage";

describe("request log clearing & automatic retention pruning", () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it("clears logs older than N days, prunes max rows & expired L2 cache, and clears all", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ongkir-log-"));
    const tmpDb = path.join(tmpDir, "logs.db");

    try {
      const repo = new TursoRepository({
        url: `file:${tmpDb}`,
        seedMockKeys: false,
      });
      await repo.ensureInitialized();

      for (let i = 1; i <= 5; i++) {
        await repo.appendRequestLog({
          request_id: `req_test_${i}`,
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
          latency_ms: 100,
          rates_count: 3,
          fallback_chain: [],
          error_message: null,
        });
      }

      const rawClient = createClient({ url: `file:${tmpDb}` });
      const oldDate = new Date(Date.now() - 10 * 86_400_000).toISOString();
      await rawClient.execute({
        sql: `UPDATE request_logs SET created_at = ? WHERE request_id IN ('req_test_1', 'req_test_2')`,
        args: [oldDate],
      });

      await rawClient.execute({
        sql: `INSERT INTO rate_cache (cache_key, provider, payload_json, expires_at, created_at)
              VALUES ('k_expired', 'rajaongkir', '{}', ?, ?), ('k_valid', 'rajaongkir', '{}', ?, ?)`,
        args: [
          new Date(Date.now() - 60_000).toISOString(),
          oldDate,
          new Date(Date.now() + 3600_000).toISOString(),
          new Date().toISOString(),
        ],
      });
      rawClient.close();

      // 1. Delete logs older than 7 days -> removes 2 old logs, keeps 3 fresh ones
      const deletedOld = await repo.clearRequestLogs({ olderThanDays: 7 });
      expect(deletedOld).toBe(2);
      const afterAge = await repo.listRequestLogs({ limit: 50 });
      expect(afterAge).toHaveLength(3);

      // 2. Auto-prune enforces LOG_MAX_ROWS=2 & removes expired L2 cache row
      process.env.LOG_MAX_ROWS = "2";
      const pruned = await repo.pruneExpiredData();
      expect(pruned.pruned_logs).toBe(1);
      expect(pruned.pruned_l2_cache).toBe(1);

      const afterMax = await repo.listRequestLogs({ limit: 50 });
      expect(afterMax.map((l) => l.request_id)).toEqual([
        "req_test_5",
        "req_test_4",
      ]);
      expect(await repo.countL2RateCache()).toBe(1);

      // 3. Clear all remaining logs
      const clearedAll = await repo.clearRequestLogs();
      expect(clearedAll).toBe(2);
      expect(await repo.listRequestLogs({ limit: 50 })).toHaveLength(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

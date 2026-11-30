import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClient, type Client, type InStatement } from "@libsql/client";
import { getRuntimeConfig } from "../config";
import { encryptSecret, hashApiKey, maskSecret } from "../crypto";
import { getLocalLocationStore } from "../locations/local-store";
export { tokenizeLocationQuery } from "../locations/tokenize";
import type {
  CacheLayer,
  ClientApiKey,
  District,
  FallbackAttempt,
  KeyStatus,
  LocationVendorMapping,
  ProviderConfig,
  ProviderId,
  Province,
  Regency,
  RequestLog,
  RotationStrategy,
  VendorApiKey,
  VillageSearchMatch,
} from "../types/domain";
import type {
  CachedRoutePayload,
  CreateClientKeyInput,
  CreateVendorKeyInput,
  L2RateCacheEntry,
  LogQueryFilter,
  OverviewStats,
  Repository,
  UpdateClientKeyInput,
  UpdateProviderConfigInput,
  UpdateVendorKeyInput,
} from "./types";

export const DEMO_CLIENT_API_KEY = "ongkir_test_demo_key_12345";
export const CURRENT_SCHEMA_VERSION = "2026-04-v3";

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS provider_configs (
    provider TEXT PRIMARY KEY CHECK (provider IN ('openresi', 'rajaongkir', 'biteship', 'apicoid')),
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
  )`,
  `CREATE TABLE IF NOT EXISTS vendor_api_keys (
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
  )`,
  `CREATE INDEX IF NOT EXISTS vendor_api_keys_provider_status_priority_idx
    ON vendor_api_keys (provider, status, priority)`,
  `CREATE TABLE IF NOT EXISTS client_api_keys (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    rate_limit_per_min INTEGER NOT NULL DEFAULT 60,
    allowed_providers_json TEXT NULL,
    last_used_at TEXT NULL,
    total_requests INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS client_api_keys_status_idx
    ON client_api_keys (status)`,
  `CREATE TABLE IF NOT EXISTS location_vendor_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    district_code TEXT NOT NULL,
    provider TEXT NOT NULL REFERENCES provider_configs(provider) ON DELETE CASCADE,
    vendor_location_id TEXT NOT NULL,
    vendor_label TEXT NULL,
    postal_code TEXT NULL,
    confidence REAL NOT NULL DEFAULT 1.0,
    verified INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    UNIQUE (district_code, provider)
  )`,
  `CREATE INDEX IF NOT EXISTS location_vendor_mappings_provider_vendor_id_idx
    ON location_vendor_mappings (provider, vendor_location_id)`,
  `CREATE TABLE IF NOT EXISTS rate_cache (
    cache_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS rate_cache_expires_at_idx
    ON rate_cache (expires_at)`,
  `CREATE TABLE IF NOT EXISTS request_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id TEXT NOT NULL,
    client_key_id TEXT NULL REFERENCES client_api_keys(id) ON DELETE SET NULL,
    endpoint TEXT NOT NULL,
    origin_input TEXT NOT NULL,
    destination_input TEXT NOT NULL,
    weight_grams INTEGER NOT NULL,
    requested_couriers_json TEXT NULL,
    provider_used TEXT NULL,
    vendor_key_id TEXT NULL REFERENCES vendor_api_keys(id) ON DELETE SET NULL,
    cached INTEGER NOT NULL DEFAULT 0,
    cache_layer TEXT NULL,
    status_code INTEGER NOT NULL,
    latency_ms INTEGER NOT NULL,
    rates_count INTEGER NOT NULL DEFAULT 0,
    fallback_chain_json TEXT NOT NULL DEFAULT '[]',
    error_message TEXT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS request_logs_created_at_idx
    ON request_logs (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS request_logs_provider_created_at_idx
    ON request_logs (provider_used, created_at DESC)`,
];

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapProviderRow(row: Record<string, unknown>): ProviderConfig {
  return {
    provider: row.provider as ProviderId,
    display_name: String(row.display_name),
    enabled: Number(row.enabled) === 1,
    priority: Number(row.priority),
    rotation_strategy: row.rotation_strategy as RotationStrategy,
    timeout_ms: Number(row.timeout_ms),
    supports_instant: Number(row.supports_instant) === 1,
    supports_cargo: Number(row.supports_cargo) === 1,
    base_url: String(row.base_url),
    updated_at: String(row.updated_at),
  };
}

function mapVendorKeyRow(row: Record<string, unknown>): VendorApiKey {
  return {
    id: String(row.id),
    provider: row.provider as ProviderId,
    label: String(row.label),
    encrypted_key: String(row.encrypted_key),
    key_masked: String(row.key_masked),
    status: row.status as KeyStatus,
    priority: Number(row.priority),
    daily_limit: row.daily_limit !== null ? Number(row.daily_limit) : null,
    monthly_limit: row.monthly_limit !== null ? Number(row.monthly_limit) : null,
    usage_today: Number(row.usage_today ?? 0),
    usage_month: Number(row.usage_month ?? 0),
    cooldown_until: row.cooldown_until ? String(row.cooldown_until) : null,
    last_used_at: row.last_used_at ? String(row.last_used_at) : null,
    last_error: row.last_error ? String(row.last_error) : null,
    last_error_at: row.last_error_at ? String(row.last_error_at) : null,
    metadata: safeJsonParse(row.metadata_json, {}),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

function mapClientKeyRow(row: Record<string, unknown>): ClientApiKey {
  return {
    id: String(row.id),
    name: String(row.name),
    key_prefix: String(row.key_prefix),
    key_hash: String(row.key_hash),
    status: row.status as "active" | "revoked",
    rate_limit_per_min: Number(row.rate_limit_per_min),
    allowed_providers: safeJsonParse<ProviderId[] | null>(
      row.allowed_providers_json,
      null
    ),
    last_used_at: row.last_used_at ? String(row.last_used_at) : null,
    total_requests: Number(row.total_requests ?? 0),
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at),
  };
}

function mapMappingRow(row: Record<string, unknown>): LocationVendorMapping {
  return {
    id: Number(row.id),
    district_code: String(row.district_code),
    provider: row.provider as ProviderId,
    vendor_location_id: String(row.vendor_location_id),
    vendor_label: row.vendor_label ? String(row.vendor_label) : null,
    postal_code: row.postal_code ? String(row.postal_code) : null,
    confidence: Number(row.confidence ?? 1),
    verified: Number(row.verified) === 1,
    updated_at: String(row.updated_at),
  };
}

function mapLogRow(row: Record<string, unknown>): RequestLog {
  return {
    id: Number(row.id),
    request_id: String(row.request_id),
    client_key_id: row.client_key_id ? String(row.client_key_id) : null,
    endpoint: String(row.endpoint),
    origin_input: String(row.origin_input),
    destination_input: String(row.destination_input),
    weight_grams: Number(row.weight_grams),
    requested_couriers: safeJsonParse<string[] | null>(
      row.requested_couriers_json,
      null
    ),
    provider_used: row.provider_used
      ? (String(row.provider_used) as ProviderId)
      : null,
    vendor_key_id: row.vendor_key_id ? String(row.vendor_key_id) : null,
    cached: Number(row.cached) === 1,
    cache_layer: row.cache_layer
      ? (String(row.cache_layer) as CacheLayer)
      : null,
    status_code: Number(row.status_code),
    latency_ms: Number(row.latency_ms),
    rates_count: Number(row.rates_count ?? 0),
    fallback_chain: safeJsonParse<FallbackAttempt[]>(
      row.fallback_chain_json,
      []
    ),
    error_message: row.error_message ? String(row.error_message) : null,
    created_at: String(row.created_at),
  };
}

export class TursoRepository implements Repository {
  readonly backendName: "turso" | "libsql-local";
  private readonly client: Client;
  private readonly isLocalFile: boolean;
  private readonly isInMemory: boolean;
  private readonly seedMockKeys: boolean;
  private initPromise: Promise<void> | null = null;

  constructor(options?: {
    url?: string;
    authToken?: string | null;
    seedMockKeys?: boolean;
  }) {
    const cfg = getRuntimeConfig();
    const url = options?.url ?? cfg.tursoUrl;
    const authToken =
      options?.authToken !== undefined ? options.authToken : cfg.tursoAuthToken;

    const isRemote =
      url.startsWith("libsql://") ||
      url.startsWith("https://") ||
      url.startsWith("http://");
    this.isLocalFile = url.startsWith("file:");
    this.isInMemory = url === ":memory:";
    this.backendName = isRemote ? "turso" : "libsql-local";
    this.seedMockKeys =
      options?.seedMockKeys ?? cfg.vendorMode === "mock";

    if (this.isLocalFile) {
      const filePath = url.slice(5);
      const dir = path.dirname(path.resolve(process.cwd(), filePath));
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }

    this.client = createClient({
      url,
      ...(authToken ? { authToken } : {}),
    });
  }

  async ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.initialize().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async initialize(): Promise<void> {
    if (this.isLocalFile) {
      await this.client.execute("PRAGMA journal_mode = WAL");
      await this.client.execute("PRAGMA busy_timeout = 5000");
      await this.client.execute("PRAGMA foreign_keys = ON");
    } else if (this.isInMemory) {
      await this.client.execute("PRAGMA foreign_keys = ON");
    }

    // 1-row cold-start fast-path for already initialized databases
    try {
      const verRs = await this.client.execute(
        `SELECT value FROM app_settings WHERE key = 'schema_version'`
      );
      if (String(verRs.rows[0]?.value ?? "") === CURRENT_SCHEMA_VERSION) {
        return;
      }
    } catch {
      // Fresh database (app_settings does not exist yet) -> proceed to full init
    }

    if (!this.isLocalFile && !this.isInMemory) {
      await this.client.execute("PRAGMA foreign_keys = ON");
    }

    for (const stmt of SCHEMA_STATEMENTS) {
      await this.client.execute(stmt);
    }

    const now = new Date().toISOString();
    const cfg = getRuntimeConfig();

    // Auto-migrate pre-OpenResi provider_configs table CHECK constraint safely
    const ddlRs = await this.client.execute(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'provider_configs'`
    );
    const existingDdl = String(ddlRs.rows[0]?.sql ?? "");
    if (existingDdl && !existingDdl.includes("'openresi'")) {
      await this.client.execute("PRAGMA foreign_keys = OFF");
      try {
        await this.client.execute("DROP TABLE IF EXISTS provider_configs_migrated");
        await this.client.execute(
          `CREATE TABLE provider_configs_migrated (
            provider TEXT PRIMARY KEY CHECK (provider IN ('openresi', 'rajaongkir', 'biteship', 'apicoid')),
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
          )`
        );
        await this.client.execute(
          `INSERT INTO provider_configs_migrated
            (provider, display_name, enabled, priority, rotation_strategy, timeout_ms, supports_instant, supports_cargo, base_url, updated_at)
           SELECT provider, display_name, enabled, priority, rotation_strategy, timeout_ms, supports_instant, supports_cargo, base_url, updated_at
           FROM provider_configs`
        );
        await this.client.execute("DROP TABLE provider_configs");
        await this.client.execute(
          "ALTER TABLE provider_configs_migrated RENAME TO provider_configs"
        );
      } finally {
        await this.client.execute("PRAGMA foreign_keys = ON");
      }
    }

    await this.client.execute({
      sql: `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('cache_epoch', '1', ?)`,
      args: [now],
    });

    // Seed / migrate default provider configs safely without priority collisions
    const existingProvidersRs = await this.client.execute(
      "SELECT provider, base_url FROM provider_configs"
    );
    const existingCount = existingProvidersRs.rows.length;
    const openresiRow = existingProvidersRs.rows.find(
      (r) => String(r.provider) === "openresi"
    );
    const openresiEnabled = cfg.openresiBaseUrl ? 1 : 0;
    const openresiBaseUrl = cfg.openresiBaseUrl ?? "";

    if (existingCount === 0) {
      const defaultProviders: Array<{
        provider: ProviderId;
        display_name: string;
        enabled: number;
        priority: number;
        timeout_ms: number;
        supports_instant: number;
        base_url: string;
      }> = [
        {
          provider: "openresi",
          display_name: "OpenResi (Free Self-Hosted)",
          enabled: openresiEnabled,
          priority: 1,
          timeout_ms: 5500,
          supports_instant: 0,
          base_url: openresiBaseUrl,
        },
        {
          provider: "rajaongkir",
          display_name: "RajaOngkir (Komerce V2)",
          enabled: 1,
          priority: 2,
          timeout_ms: 5000,
          supports_instant: 0,
          base_url: "https://rajaongkir.komerce.id/api/v1",
        },
        {
          provider: "biteship",
          display_name: "Biteship V1",
          enabled: 1,
          priority: 3,
          timeout_ms: 5000,
          supports_instant: 1,
          base_url: "https://api.biteship.com/v1",
        },
        {
          provider: "apicoid",
          display_name: "api.co.id V2",
          enabled: 1,
          priority: 4,
          timeout_ms: 5000,
          supports_instant: 0,
          base_url: "https://use.api.co.id",
        },
      ];

      for (const p of defaultProviders) {
        await this.client.execute({
          sql: `INSERT OR IGNORE INTO provider_configs
            (provider, display_name, enabled, priority, rotation_strategy, timeout_ms, supports_instant, supports_cargo, base_url, updated_at)
            VALUES (?, ?, ?, ?, 'round_robin', ?, ?, 1, ?, ?)`,
          args: [
            p.provider,
            p.display_name,
            p.enabled,
            p.priority,
            p.timeout_ms,
            p.supports_instant,
            p.base_url,
            now,
          ],
        });
      }
    } else if (!openresiRow) {
      // Shift existing priorities +1 safely via temporary offset to preserve UNIQUE(priority)
      await this.client.batch(
        [
          {
            sql: "UPDATE provider_configs SET priority = priority + 100, updated_at = ?",
            args: [now],
          },
          {
            sql: "UPDATE provider_configs SET priority = priority - 99, updated_at = ?",
            args: [now],
          },
          {
            sql: `INSERT INTO provider_configs
              (provider, display_name, enabled, priority, rotation_strategy, timeout_ms, supports_instant, supports_cargo, base_url, updated_at)
              VALUES ('openresi', 'OpenResi (Free Self-Hosted)', ?, 1, 'round_robin', 5500, 0, 1, ?, ?)`,
            args: [openresiEnabled, openresiBaseUrl, now],
          },
        ],
        "write"
      );
    } else if (!String(openresiRow.base_url ?? "").trim() && cfg.openresiBaseUrl) {
      await this.client.execute({
        sql: `UPDATE provider_configs SET base_url = ?, enabled = 1, updated_at = ? WHERE provider = 'openresi'`,
        args: [cfg.openresiBaseUrl, now],
      });
    }

    // Seed demo client key if table is empty (1 row read via LIMIT 1)
    const clientPresentRs = await this.client.execute(
      "SELECT 1 AS present FROM client_api_keys LIMIT 1"
    );
    if (clientPresentRs.rows.length === 0) {
      await this.client.execute({
        sql: `INSERT INTO client_api_keys (id, name, key_prefix, key_hash, status, rate_limit_per_min, allowed_providers_json, total_requests, created_at)
              VALUES (?, ?, ?, ?, 'active', 120, NULL, 0, ?)`,
        args: [
          crypto.randomUUID(),
          "Local Demo Storefront",
          DEMO_CLIENT_API_KEY.slice(0, 16),
          hashApiKey(DEMO_CLIENT_API_KEY),
          now,
        ],
      });
    }

    // Seed mock vendor keys only in mock mode when pool is empty
    if (this.seedMockKeys) {
      const vkPresentRs = await this.client.execute(
        "SELECT 1 AS present FROM vendor_api_keys LIMIT 1"
      );
      if (vkPresentRs.rows.length === 0) {
        const mockSeeds: Array<{
          provider: ProviderId;
          label: string;
          rawKey: string;
          priority: number;
          dailyLimit: number;
        }> = [
          {
            provider: "rajaongkir",
            label: "RajaOngkir Primary #1",
            rawKey: "rk_mock_primary_key_001_alpha",
            priority: 1,
            dailyLimit: 1000,
          },
          {
            provider: "rajaongkir",
            label: "RajaOngkir Backup #2",
            rawKey: "rk_mock_backup_key_002_beta",
            priority: 2,
            dailyLimit: 1000,
          },
          {
            provider: "biteship",
            label: "Biteship Primary #1",
            rawKey: "biteship_mock_primary_001_alpha",
            priority: 1,
            dailyLimit: 2000,
          },
          {
            provider: "biteship",
            label: "Biteship Backup #2",
            rawKey: "biteship_mock_backup_002_beta",
            priority: 2,
            dailyLimit: 2000,
          },
          {
            provider: "apicoid",
            label: "api.co.id Primary #1",
            rawKey: "apicoid_mock_primary_001_alpha",
            priority: 1,
            dailyLimit: 5000,
          },
          {
            provider: "apicoid",
            label: "api.co.id Backup #2",
            rawKey: "apicoid_mock_backup_002_beta",
            priority: 2,
            dailyLimit: 5000,
          },
        ];

        const stmts: InStatement[] = mockSeeds.map((k) => ({
          sql: `INSERT INTO vendor_api_keys
            (id, provider, label, encrypted_key, key_masked, status, priority, daily_limit, monthly_limit, usage_today, usage_month, metadata_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'active', ?, ?, NULL, 0, 0, '{"mock_behavior":"default"}', ?, ?)`,
          args: [
            crypto.randomUUID(),
            k.provider,
            k.label,
            encryptSecret(k.rawKey),
            maskSecret(k.rawKey),
            k.priority,
            k.dailyLimit,
            now,
            now,
          ],
        }));
        await this.client.batch(stmts, "write");
      }
    }

    // Migrate legacy location_vendor_mappings (drop REFERENCES districts FK) & drop legacy location tables
    const lvmDdlRs = await this.client.execute(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'location_vendor_mappings'`
    );
    const existingLvmDdl = String(lvmDdlRs.rows[0]?.sql ?? "");
    if (existingLvmDdl && /REFERENCES\s+districts/i.test(existingLvmDdl)) {
      await this.client.execute("PRAGMA foreign_keys = OFF");
      try {
        await this.client.execute(
          "DROP TABLE IF EXISTS location_vendor_mappings_migrated"
        );
        await this.client.execute(
          `CREATE TABLE location_vendor_mappings_migrated (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            district_code TEXT NOT NULL,
            provider TEXT NOT NULL REFERENCES provider_configs(provider) ON DELETE CASCADE,
            vendor_location_id TEXT NOT NULL,
            vendor_label TEXT NULL,
            postal_code TEXT NULL,
            confidence REAL NOT NULL DEFAULT 1.0,
            verified INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            UNIQUE (district_code, provider)
          )`
        );
        await this.client.execute(
          `INSERT INTO location_vendor_mappings_migrated
            (id, district_code, provider, vendor_location_id, vendor_label, postal_code, confidence, verified, updated_at)
           SELECT id, district_code, provider, vendor_location_id, vendor_label, postal_code, confidence, verified, updated_at
           FROM location_vendor_mappings`
        );
        await this.client.execute("DROP TABLE location_vendor_mappings");
        await this.client.execute(
          "ALTER TABLE location_vendor_mappings_migrated RENAME TO location_vendor_mappings"
        );
        await this.client.execute(
          `CREATE INDEX IF NOT EXISTS location_vendor_mappings_provider_vendor_id_idx
            ON location_vendor_mappings (provider, vendor_location_id)`
        );
      } finally {
        await this.client.execute("PRAGMA foreign_keys = ON");
      }
    }

    await this.client.execute("PRAGMA foreign_keys = OFF");
    try {
      for (const dropSql of [
        "DROP TABLE IF EXISTS villages_fts",
        "DROP TABLE IF EXISTS villages",
        "DROP TABLE IF EXISTS district_postal_codes",
        "DROP TABLE IF EXISTS districts_fts",
        "DROP TABLE IF EXISTS districts",
        "DROP TABLE IF EXISTS regencies",
        "DROP TABLE IF EXISTS provinces",
      ]) {
        await this.client.execute(dropSql);
      }
    } finally {
      await this.client.execute("PRAGMA foreign_keys = ON");
    }

    await this.client.execute({
      sql: `INSERT INTO app_settings (key, value, updated_at) VALUES ('schema_version', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: [CURRENT_SCHEMA_VERSION, now],
    });
  }

  // App Settings & Cache Epoch -----------------------------------------------
  async getCacheEpoch(): Promise<string> {
    await this.ensureInitialized();
    const rs = await this.client.execute(
      `SELECT value FROM app_settings WHERE key = 'cache_epoch'`
    );
    return rs.rows[0]?.value ? String(rs.rows[0].value) : "1";
  }

  async bumpCacheEpoch(): Promise<string> {
    await this.ensureInitialized();
    const current = Number.parseInt(await this.getCacheEpoch(), 10) || 1;
    const next = String(current + 1);
    const now = new Date().toISOString();
    await this.client.execute({
      sql: `INSERT INTO app_settings (key, value, updated_at) VALUES ('cache_epoch', ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      args: [next, now],
    });
    return next;
  }

  // Providers ----------------------------------------------------------------
  async listProviderConfigs(): Promise<ProviderConfig[]> {
    await this.ensureInitialized();
    const rs = await this.client.execute(
      `SELECT * FROM provider_configs ORDER BY priority ASC`
    );
    return rs.rows.map((r) => mapProviderRow(r as Record<string, unknown>));
  }

  async getProviderConfig(
    provider: ProviderId
  ): Promise<ProviderConfig | null> {
    await this.ensureInitialized();
    const rs = await this.client.execute({
      sql: `SELECT * FROM provider_configs WHERE provider = ?`,
      args: [provider],
    });
    return rs.rows[0]
      ? mapProviderRow(rs.rows[0] as Record<string, unknown>)
      : null;
  }

  async updateProviderConfig(
    provider: ProviderId,
    input: UpdateProviderConfigInput
  ): Promise<ProviderConfig> {
    await this.ensureInitialized();
    const current = await this.getProviderConfig(provider);
    if (!current) {
      throw new Error(`Provider config not found: ${provider}`);
    }
    const updated: ProviderConfig = {
      ...current,
      ...input,
      updated_at: new Date().toISOString(),
    };
    await this.client.execute({
      sql: `UPDATE provider_configs
            SET enabled = ?, priority = ?, rotation_strategy = ?, timeout_ms = ?, base_url = ?, updated_at = ?
            WHERE provider = ?`,
      args: [
        updated.enabled ? 1 : 0,
        updated.priority,
        updated.rotation_strategy,
        updated.timeout_ms,
        updated.base_url,
        updated.updated_at,
        provider,
      ],
    });
    return updated;
  }

  async reorderProviders(
    orderedProviders: ProviderId[]
  ): Promise<ProviderConfig[]> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const stmts: InStatement[] = [];
    orderedProviders.forEach((p, idx) => {
      stmts.push({
        sql: `UPDATE provider_configs SET priority = ?, updated_at = ? WHERE provider = ?`,
        args: [100 + idx, now, p],
      });
    });
    orderedProviders.forEach((p, idx) => {
      stmts.push({
        sql: `UPDATE provider_configs SET priority = ?, updated_at = ? WHERE provider = ?`,
        args: [idx + 1, now, p],
      });
    });
    await this.client.batch(stmts, "write");
    return this.listProviderConfigs();
  }

  // Vendor API Keys ----------------------------------------------------------
  async listVendorKeys(provider?: ProviderId): Promise<VendorApiKey[]> {
    await this.ensureInitialized();
    const rs = provider
      ? await this.client.execute({
          sql: `SELECT * FROM vendor_api_keys WHERE provider = ? ORDER BY priority ASC, created_at ASC`,
          args: [provider],
        })
      : await this.client.execute(
          `SELECT * FROM vendor_api_keys ORDER BY priority ASC, created_at ASC`
        );
    return rs.rows.map((r) => mapVendorKeyRow(r as Record<string, unknown>));
  }

  async getVendorKeyById(id: string): Promise<VendorApiKey | null> {
    await this.ensureInitialized();
    const rs = await this.client.execute({
      sql: `SELECT * FROM vendor_api_keys WHERE id = ?`,
      args: [id],
    });
    return rs.rows[0]
      ? mapVendorKeyRow(rs.rows[0] as Record<string, unknown>)
      : null;
  }

  async createVendorKey(input: CreateVendorKeyInput): Promise<VendorApiKey> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const metadata = input.metadata ?? { mock_behavior: "default" };
    await this.client.execute({
      sql: `INSERT INTO vendor_api_keys
        (id, provider, label, encrypted_key, key_masked, status, priority, daily_limit, monthly_limit, usage_today, usage_month, metadata_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, 0, 0, ?, ?, ?)`,
      args: [
        id,
        input.provider,
        input.label,
        input.encrypted_key,
        input.key_masked,
        input.priority ?? 100,
        input.daily_limit ?? null,
        input.monthly_limit ?? null,
        JSON.stringify(metadata),
        now,
        now,
      ],
    });
    return (await this.getVendorKeyById(id))!;
  }

  async updateVendorKey(
    id: string,
    input: UpdateVendorKeyInput
  ): Promise<VendorApiKey | null> {
    await this.ensureInitialized();
    const current = await this.getVendorKeyById(id);
    if (!current) return null;

    const merged: VendorApiKey = {
      ...current,
      ...input,
      metadata: input.metadata
        ? { ...current.metadata, ...input.metadata }
        : current.metadata,
      updated_at: new Date().toISOString(),
    };

    await this.client.execute({
      sql: `UPDATE vendor_api_keys SET
        label = ?, encrypted_key = ?, key_masked = ?, status = ?, priority = ?,
        daily_limit = ?, monthly_limit = ?, usage_today = ?, usage_month = ?,
        cooldown_until = ?, last_used_at = ?, last_error = ?, last_error_at = ?,
        metadata_json = ?, updated_at = ?
        WHERE id = ?`,
      args: [
        merged.label,
        merged.encrypted_key,
        merged.key_masked,
        merged.status,
        merged.priority,
        merged.daily_limit,
        merged.monthly_limit,
        merged.usage_today,
        merged.usage_month,
        merged.cooldown_until,
        merged.last_used_at,
        merged.last_error,
        merged.last_error_at,
        JSON.stringify(merged.metadata),
        merged.updated_at,
        id,
      ],
    });

    return merged;
  }

  async deleteVendorKey(id: string): Promise<boolean> {
    await this.ensureInitialized();
    const rs = await this.client.execute({
      sql: `DELETE FROM vendor_api_keys WHERE id = ?`,
      args: [id],
    });
    return rs.rowsAffected > 0;
  }

  async incrementVendorKeyUsage(id: string): Promise<void> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    await this.client.execute({
      sql: `UPDATE vendor_api_keys
            SET usage_today = usage_today + 1, usage_month = usage_month + 1, last_used_at = ?, updated_at = ?
            WHERE id = ?`,
      args: [now, now, id],
    });
  }

  // Client API Keys ----------------------------------------------------------
  async listClientKeys(): Promise<ClientApiKey[]> {
    await this.ensureInitialized();
    const rs = await this.client.execute(
      `SELECT * FROM client_api_keys ORDER BY created_at DESC`
    );
    return rs.rows.map((r) => mapClientKeyRow(r as Record<string, unknown>));
  }

  async findClientKeyByHash(keyHash: string): Promise<ClientApiKey | null> {
    await this.ensureInitialized();
    const rs = await this.client.execute({
      sql: `SELECT * FROM client_api_keys WHERE key_hash = ?`,
      args: [keyHash],
    });
    return rs.rows[0]
      ? mapClientKeyRow(rs.rows[0] as Record<string, unknown>)
      : null;
  }

  async createClientKey(input: CreateClientKeyInput): Promise<ClientApiKey> {
    await this.ensureInitialized();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.client.execute({
      sql: `INSERT INTO client_api_keys
        (id, name, key_prefix, key_hash, status, rate_limit_per_min, allowed_providers_json, total_requests, created_by, created_at)
        VALUES (?, ?, ?, ?, 'active', ?, ?, 0, ?, ?)`,
      args: [
        id,
        input.name,
        input.key_prefix,
        input.key_hash,
        input.rate_limit_per_min ?? 60,
        input.allowed_providers
          ? JSON.stringify(input.allowed_providers)
          : null,
        input.created_by ?? null,
        now,
      ],
    });
    const rs = await this.client.execute({
      sql: `SELECT * FROM client_api_keys WHERE id = ?`,
      args: [id],
    });
    return mapClientKeyRow(rs.rows[0] as Record<string, unknown>);
  }

  async updateClientKey(
    id: string,
    input: UpdateClientKeyInput
  ): Promise<ClientApiKey | null> {
    await this.ensureInitialized();
    const rs0 = await this.client.execute({
      sql: `SELECT * FROM client_api_keys WHERE id = ?`,
      args: [id],
    });
    if (!rs0.rows[0]) return null;
    const current = mapClientKeyRow(rs0.rows[0] as Record<string, unknown>);
    const merged: ClientApiKey = { ...current, ...input };

    await this.client.execute({
      sql: `UPDATE client_api_keys
            SET name = ?, status = ?, rate_limit_per_min = ?, allowed_providers_json = ?
            WHERE id = ?`,
      args: [
        merged.name,
        merged.status,
        merged.rate_limit_per_min,
        merged.allowed_providers
          ? JSON.stringify(merged.allowed_providers)
          : null,
        id,
      ],
    });
    return merged;
  }

  async deleteClientKey(id: string): Promise<boolean> {
    await this.ensureInitialized();
    const rs = await this.client.execute({
      sql: `DELETE FROM client_api_keys WHERE id = ?`,
      args: [id],
    });
    return rs.rowsAffected > 0;
  }

  async touchClientKeyUsage(id: string): Promise<void> {
    await this.ensureInitialized();
    await this.client.execute({
      sql: `UPDATE client_api_keys SET total_requests = total_requests + 1, last_used_at = ? WHERE id = ?`,
      args: [new Date().toISOString(), id],
    });
  }

  // Master Locations (Bundled Vercel LocalLocationStore — 0 TursoDB reads) ----
  async searchLocations(query: string, limit = 15): Promise<District[]> {
    const store = await getLocalLocationStore();
    return store.searchLocations(query, limit);
  }

  async searchVillages(
    query: string,
    limit = 15
  ): Promise<VillageSearchMatch[]> {
    const store = await getLocalLocationStore();
    return store.searchVillages(query, limit);
  }

  async getDistrictByCode(code: string): Promise<District | null> {
    const store = await getLocalLocationStore();
    return store.getDistrictByCode(code);
  }

  async getDistrictsByPostalCode(postalCode: string): Promise<District[]> {
    const store = await getLocalLocationStore();
    return store.getDistrictsByPostalCode(postalCode);
  }

  async listProvinces(): Promise<Province[]> {
    const store = await getLocalLocationStore();
    return store.listProvinces();
  }

  async listRegencies(provinceCode?: string): Promise<Regency[]> {
    const store = await getLocalLocationStore();
    return store.listRegencies(provinceCode);
  }

  async listDistricts(
    regencyCode?: string,
    options?: { limit?: number; offset?: number }
  ): Promise<District[]> {
    const store = await getLocalLocationStore();
    return store.listDistricts(regencyCode, options);
  }

  // Vendor Location Mappings -------------------------------------------------
  async getVendorLocationMapping(
    districtCode: string,
    provider: ProviderId
  ): Promise<LocationVendorMapping | null> {
    await this.ensureInitialized();
    const rs = await this.client.execute({
      sql: `SELECT * FROM location_vendor_mappings WHERE district_code = ? AND provider = ?`,
      args: [districtCode, provider],
    });
    return rs.rows[0]
      ? mapMappingRow(rs.rows[0] as Record<string, unknown>)
      : null;
  }

  async upsertVendorLocationMapping(
    mapping: Omit<LocationVendorMapping, "id" | "updated_at">
  ): Promise<LocationVendorMapping> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    await this.client.execute({
      sql: `INSERT INTO location_vendor_mappings
        (district_code, provider, vendor_location_id, vendor_label, postal_code, confidence, verified, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(district_code, provider) DO UPDATE SET
          vendor_location_id = excluded.vendor_location_id,
          vendor_label = excluded.vendor_label,
          postal_code = excluded.postal_code,
          confidence = excluded.confidence,
          verified = excluded.verified,
          updated_at = excluded.updated_at`,
      args: [
        mapping.district_code,
        mapping.provider,
        mapping.vendor_location_id,
        mapping.vendor_label,
        mapping.postal_code,
        mapping.confidence,
        mapping.verified ? 1 : 0,
        now,
      ],
    });
    return (await this.getVendorLocationMapping(
      mapping.district_code,
      mapping.provider
    ))!;
  }

  async listVendorLocationMappings(
    query?: string,
    limit = 100
  ): Promise<LocationVendorMapping[]> {
    await this.ensureInitialized();
    const q = query?.trim();
    const rs = q
      ? await this.client.execute({
          sql: `SELECT * FROM location_vendor_mappings
                WHERE district_code LIKE ? OR vendor_location_id LIKE ? OR vendor_label LIKE ? OR postal_code LIKE ?
                ORDER BY updated_at DESC LIMIT ?`,
          args: [`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, limit],
        })
      : await this.client.execute({
          sql: `SELECT * FROM location_vendor_mappings ORDER BY updated_at DESC LIMIT ?`,
          args: [limit],
        });
    return rs.rows.map((r) => mapMappingRow(r as Record<string, unknown>));
  }

  async deleteVendorLocationMapping(
    districtCode: string,
    provider: ProviderId
  ): Promise<boolean> {
    await this.ensureInitialized();
    const rs = await this.client.execute({
      sql: `DELETE FROM location_vendor_mappings WHERE district_code = ? AND provider = ?`,
      args: [districtCode, provider],
    });
    return rs.rowsAffected > 0;
  }

  // L2 Persistent Rate Cache -------------------------------------------------
  async getL2RateCache(cacheKey: string): Promise<L2RateCacheEntry | null> {
    await this.ensureInitialized();
    const nowIso = new Date().toISOString();
    const rs = await this.client.execute({
      sql: `SELECT * FROM rate_cache WHERE cache_key = ? AND expires_at > ?`,
      args: [cacheKey, nowIso],
    });
    const row = rs.rows[0];
    if (!row) return null;
    const payload = safeJsonParse<CachedRoutePayload | null>(
      row.payload_json,
      null
    );
    if (!payload) return null;
    return {
      cache_key: String(row.cache_key),
      provider: String(row.provider) as ProviderId,
      payload,
      expires_at: String(row.expires_at),
      created_at: String(row.created_at),
    };
  }

  async setL2RateCache(
    cacheKey: string,
    provider: ProviderId,
    payload: CachedRoutePayload,
    ttlSec: number
  ): Promise<void> {
    await this.ensureInitialized();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlSec * 1000).toISOString();
    await this.client.execute({
      sql: `INSERT INTO rate_cache (cache_key, provider, payload_json, expires_at, created_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(cache_key) DO UPDATE SET
              provider = excluded.provider,
              payload_json = excluded.payload_json,
              expires_at = excluded.expires_at,
              created_at = excluded.created_at`,
      args: [
        cacheKey,
        provider,
        JSON.stringify(payload),
        expiresAt,
        now.toISOString(),
      ],
    });
  }

  async purgeL2RateCache(): Promise<number> {
    await this.ensureInitialized();
    const rs = await this.client.execute(`DELETE FROM rate_cache`);
    return rs.rowsAffected;
  }

  async countL2RateCache(): Promise<number> {
    await this.ensureInitialized();
    const rs = await this.client.execute({
      sql: `SELECT COUNT(*) AS cnt FROM rate_cache WHERE expires_at > ?`,
      args: [new Date().toISOString()],
    });
    return Number(rs.rows[0]?.cnt ?? 0);
  }

  // Request Logs -------------------------------------------------------------
  async appendRequestLog(
    log: Omit<RequestLog, "id" | "created_at">
  ): Promise<RequestLog> {
    await this.ensureInitialized();
    const now = new Date().toISOString();
    const rs = await this.client.execute({
      sql: `INSERT INTO request_logs
        (request_id, client_key_id, endpoint, origin_input, destination_input, weight_grams, requested_couriers_json, provider_used, vendor_key_id, cached, cache_layer, status_code, latency_ms, rates_count, fallback_chain_json, error_message, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        log.request_id,
        log.client_key_id,
        log.endpoint,
        log.origin_input,
        log.destination_input,
        log.weight_grams,
        log.requested_couriers ? JSON.stringify(log.requested_couriers) : null,
        log.provider_used,
        log.vendor_key_id,
        log.cached ? 1 : 0,
        log.cache_layer ?? null,
        log.status_code,
        log.latency_ms,
        log.rates_count,
        JSON.stringify(log.fallback_chain),
        log.error_message,
        now,
      ],
    });

    const insertedId = rs.lastInsertRowid ? Number(rs.lastInsertRowid) : undefined;
    if (insertedId && insertedId % 200 === 0) {
      void this.pruneExpiredData().catch(() => undefined);
    }

    return {
      ...log,
      id: insertedId,
      created_at: now,
    };
  }

  async clearRequestLogs(options?: {
    olderThanDays?: number;
  }): Promise<number> {
    await this.ensureInitialized();
    const days = options?.olderThanDays;
    if (days !== undefined && days > 0) {
      const cutoff = new Date(
        Date.now() - days * 86_400_000
      ).toISOString();
      const rs = await this.client.execute({
        sql: `DELETE FROM request_logs WHERE created_at < ?`,
        args: [cutoff],
      });
      return rs.rowsAffected;
    }

    const rs = await this.client.execute(`DELETE FROM request_logs`);
    return rs.rowsAffected;
  }

  async pruneExpiredData(): Promise<{
    pruned_logs: number;
    pruned_l2_cache: number;
  }> {
    await this.ensureInitialized();
    const cfg = getRuntimeConfig();
    const nowIso = new Date().toISOString();
    const cutoffIso = new Date(
      Date.now() - cfg.logRetentionDays * 86_400_000
    ).toISOString();

    const [byAge, byMaxRows, expiredCache] = await this.client.batch(
      [
        {
          sql: `DELETE FROM request_logs WHERE created_at < ?`,
          args: [cutoffIso],
        },
        {
          sql: `DELETE FROM request_logs
                WHERE id <= COALESCE(
                  (SELECT id FROM request_logs ORDER BY id DESC LIMIT 1 OFFSET ?),
                  -1
                )`,
          args: [cfg.logMaxRows],
        },
        {
          sql: `DELETE FROM rate_cache WHERE expires_at <= ?`,
          args: [nowIso],
        },
      ],
      "write"
    );

    return {
      pruned_logs:
        Number(byAge.rowsAffected ?? 0) + Number(byMaxRows.rowsAffected ?? 0),
      pruned_l2_cache: Number(expiredCache.rowsAffected ?? 0),
    };
  }

  async listRequestLogs(filter?: LogQueryFilter): Promise<RequestLog[]> {
    await this.ensureInitialized();
    const conditions: string[] = [];
    const args: Array<string | number> = [];

    if (filter?.provider) {
      conditions.push("provider_used = ?");
      args.push(filter.provider);
    }
    if (filter?.cached !== undefined) {
      conditions.push("cached = ?");
      args.push(filter.cached ? 1 : 0);
    }
    if (filter?.status === "success") {
      conditions.push("status_code >= 200 AND status_code < 400");
    } else if (filter?.status === "error") {
      conditions.push("status_code >= 400");
    }

    const where =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const limit = filter?.limit ?? 50;
    const offset = filter?.offset ?? 0;

    const rs = await this.client.execute({
      sql: `SELECT * FROM request_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
      args: [...args, limit, offset],
    });
    return rs.rows.map((r) => mapLogRow(r as Record<string, unknown>));
  }

  async getOverviewStats(): Promise<OverviewStats> {
    await this.ensureInitialized();
    const [aggRs, l2Count] = await Promise.all([
      this.client.execute(`
        SELECT
          COUNT(*) AS total_requests,
          COALESCE(SUM(CASE WHEN cached = 1 THEN 1 ELSE 0 END), 0) AS cache_hits,
          COALESCE(SUM(CASE WHEN cached = 1 AND (cache_layer IS NULL OR cache_layer != 'l2') THEN 1 ELSE 0 END), 0) AS l1_hits,
          COALESCE(SUM(CASE WHEN cached = 1 AND cache_layer = 'l2' THEN 1 ELSE 0 END), 0) AS l2_hits,
          COALESCE(AVG(latency_ms), 0) AS avg_latency_ms,
          COALESCE(SUM(CASE WHEN status_code >= 400 THEN 1 ELSE 0 END), 0) AS error_count,
          COALESCE(SUM(CASE WHEN status_code < 400 AND json_valid(fallback_chain_json) AND EXISTS (
            SELECT 1 FROM json_each(fallback_chain_json) WHERE json_extract(value, '$.status') = 'error'
          ) THEN 1 ELSE 0 END), 0) AS failover_count
        FROM (
          SELECT cached, cache_layer, latency_ms, status_code, fallback_chain_json
          FROM request_logs
          ORDER BY id DESC
          LIMIT 500
        )
      `),
      this.countL2RateCache(),
    ]);

    const row = aggRs.rows[0] as Record<string, unknown> | undefined;
    const total = Number(row?.total_requests ?? 0);
    if (total === 0) {
      return {
        total_requests: 0,
        cache_hits: 0,
        l1_hits: 0,
        l2_hits: 0,
        cache_hit_rate: 0,
        avg_latency_ms: 0,
        failover_count: 0,
        error_count: 0,
        l2_entries_count: l2Count,
      };
    }

    const cacheHits = Number(row?.cache_hits ?? 0);
    const l1Hits = Number(row?.l1_hits ?? 0);
    const l2Hits = Number(row?.l2_hits ?? 0);
    const avgLatency = Math.round(Number(row?.avg_latency_ms ?? 0));
    const failovers = Number(row?.failover_count ?? 0);
    const errors = Number(row?.error_count ?? 0);

    return {
      total_requests: total,
      cache_hits: cacheHits,
      l1_hits: l1Hits,
      l2_hits: l2Hits,
      cache_hit_rate: Number(((cacheHits / total) * 100).toFixed(1)),
      avg_latency_ms: avgLatency,
      failover_count: failovers,
      error_count: errors,
      l2_entries_count: l2Count,
    };
  }
}

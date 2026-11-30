export type StorageBackendMode = "turso" | "libsql-local";
export type CacheBackendMode = "memory" | "upstash";
export type VendorMode = "mock" | "live";
export type WeightBucketMode = "1kg" | "500g" | "exact";

export interface RuntimeConfig {
  storageBackend: StorageBackendMode;
  cacheBackend: CacheBackendMode;
  vendorMode: VendorMode;
  tursoUrl: string;
  tursoAuthToken: string | null;
  upstashUrl: string | null;
  upstashToken: string | null;
  adminEmail: string;
  adminPassword: string;
  adminSessionSecret: string;
  encryptionKeyHex: string;
  weightBucketMode: WeightBucketMode;
  rateCacheL1TtlSec: number;
  rateCacheL2TtlSec: number;
  rateCacheTtlInstantSec: number;
  totalTimeoutBudgetMs: number;
  defaultVendorTimeoutMs: number;
  openresiBaseUrl: string | null;
  openresiApiKey: string | null;
  openresiCircuitThreshold: number;
  openresiCircuitCooldownSec: number;
  logRetentionDays: number;
  logMaxRows: number;
  fallbackClientApiKeys: string[];
  disableDemoFallback: boolean;
  fallbackVendorKeys: {
    rajaongkir: string[];
    biteship: string[];
    apicoid: string[];
  };
}

const DEFAULT_DEV_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const DEFAULT_DEV_SESSION_SECRET =
  "ongkir-proxy-local-dev-session-secret-change-in-production";

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseCsvList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function getRuntimeConfig(): RuntimeConfig {
  const defaultLocalDb = process.env.VERCEL
    ? "file:/tmp/ongkir.db"
    : "file:.local-data/ongkir.db";
  const tursoUrl = process.env.TURSO_DATABASE_URL?.trim() || defaultLocalDb;
  const tursoAuthToken = process.env.TURSO_AUTH_TOKEN?.trim() || null;
  const isRemoteTurso =
    tursoUrl.startsWith("libsql://") ||
    tursoUrl.startsWith("https://") ||
    tursoUrl.startsWith("http://");

  const upstashUrl = process.env.UPSTASH_REDIS_REST_URL?.trim() || null;
  const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN?.trim() || null;
  const hasUpstash = Boolean(upstashUrl && upstashToken);

  const cacheEnv = process.env.CACHE_BACKEND?.trim().toLowerCase();
  const cacheBackend: CacheBackendMode =
    cacheEnv === "upstash" || (cacheEnv !== "memory" && hasUpstash)
      ? "upstash"
      : "memory";

  const vendorEnv = process.env.VENDOR_MODE?.trim().toLowerCase();
  const vendorMode: VendorMode = vendorEnv === "live" ? "live" : "mock";

  const bucketEnv = process.env.WEIGHT_BUCKET_MODE?.trim().toLowerCase();
  const weightBucketMode: WeightBucketMode =
    bucketEnv === "500g" || bucketEnv === "exact" ? bucketEnv : "1kg";

  const encryptionKeyHex =
    process.env.APP_ENCRYPTION_KEY?.trim() || DEFAULT_DEV_ENCRYPTION_KEY;

  const adminSessionSecret =
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.APP_ENCRYPTION_KEY?.trim() ||
    DEFAULT_DEV_SESSION_SECRET;

  return {
    storageBackend: isRemoteTurso ? "turso" : "libsql-local",
    cacheBackend,
    vendorMode,
    tursoUrl,
    tursoAuthToken,
    upstashUrl,
    upstashToken,
    adminEmail:
      process.env.ADMIN_EMAIL?.trim() ||
      process.env.LOCAL_ADMIN_EMAIL?.trim() ||
      "admin@ongkirproxy.local",
    adminPassword:
      process.env.ADMIN_PASSWORD?.trim() ||
      process.env.LOCAL_ADMIN_PASSWORD?.trim() ||
      "admin123456",
    adminSessionSecret,
    encryptionKeyHex,
    weightBucketMode,
    rateCacheL1TtlSec: parsePositiveInt(
      process.env.RATE_CACHE_L1_TTL_SEC,
      86400
    ),
    rateCacheL2TtlSec: parsePositiveInt(
      process.env.RATE_CACHE_L2_TTL_SEC,
      604800
    ),
    rateCacheTtlInstantSec: parsePositiveInt(
      process.env.RATE_CACHE_TTL_INSTANT_SEC,
      60
    ),
    totalTimeoutBudgetMs: parsePositiveInt(
      process.env.TOTAL_TIMEOUT_BUDGET_MS,
      10000
    ),
    defaultVendorTimeoutMs: parsePositiveInt(
      process.env.DEFAULT_VENDOR_TIMEOUT_MS,
      5000
    ),
    openresiBaseUrl:
      process.env.OPENRESI_BASE_URL?.trim().replace(/\/+$/, "") || null,
    openresiApiKey: process.env.OPENRESI_API_KEY?.trim() || null,
    openresiCircuitThreshold: parsePositiveInt(
      process.env.OPENRESI_CIRCUIT_THRESHOLD,
      3
    ),
    openresiCircuitCooldownSec: parsePositiveInt(
      process.env.OPENRESI_CIRCUIT_COOLDOWN_SEC,
      300
    ),
    logRetentionDays: parsePositiveInt(process.env.LOG_RETENTION_DAYS, 30),
    logMaxRows: parsePositiveInt(process.env.LOG_MAX_ROWS, 10000),
    fallbackClientApiKeys: parseCsvList(process.env.FALLBACK_CLIENT_API_KEYS),
    disableDemoFallback:
      process.env.DISABLE_DEMO_FALLBACK?.trim().toLowerCase() === "true",
    fallbackVendorKeys: {
      rajaongkir: parseCsvList(process.env.FALLBACK_RAJAONGKIR_API_KEYS),
      biteship: parseCsvList(process.env.FALLBACK_BITESHIP_API_KEYS),
      apicoid: parseCsvList(process.env.FALLBACK_APICOID_API_KEYS),
    },
  };
}

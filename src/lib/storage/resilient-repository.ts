import { getRuntimeConfig } from "../config";
import { encryptSecret, hashApiKey, maskSecret } from "../crypto";
import { getFallbackLocationStore } from "../locations/fallback-store";
import type {
  ClientApiKey,
  District,
  LocationVendorMapping,
  ProviderConfig,
  ProviderId,
  Province,
  Regency,
  RequestLog,
  VendorApiKey,
  Village,
  VillageSearchMatch,
} from "../types/domain";
import { DEMO_CLIENT_API_KEY } from "./turso-repository";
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

const DEGRADED_WRITE_ERROR_MSG =
  "Primary database (Turso) is unavailable or over quota; write operations paused while API stays live in degraded fallback mode.";

export class ResilientRepository implements Repository {
  readonly backendName: "turso" | "libsql-local";
  private readonly primary: Repository;
  private readonly cooldownMs: number;
  private degradedUntilMs = 0;
  private lastError: string | null = null;

  // Fallback-only warm snapshots (NEVER used to serve stale reads while primary is healthy)
  private lastKnownProviders: ProviderConfig[] | null = null;
  private lastKnownVendorKeys: VendorApiKey[] | null = null;
  private lastKnownClientKeys: ClientApiKey[] | null = null;
  private readonly knownClientKeysByHash = new Map<string, ClientApiKey>();
  private lastKnownCacheEpoch = "1";

  constructor(primary: Repository, options?: { cooldownMs?: number }) {
    this.primary = primary;
    this.backendName = primary.backendName;
    this.cooldownMs = options?.cooldownMs ?? 60_000;
  }

  isDegraded(): boolean {
    return Date.now() < this.degradedUntilMs;
  }

  degradedReason(): string | null {
    return this.isDegraded() ? this.lastError : null;
  }

  private markDegraded(err: unknown): void {
    this.degradedUntilMs = Date.now() + this.cooldownMs;
    this.lastError =
      err instanceof Error ? err.message : String(err ?? "Storage error");
  }

  private async readWithFallback<T>(
    primaryOp: () => Promise<T>,
    fallbackOp: () => Promise<T> | T
  ): Promise<T> {
    if (Date.now() < this.degradedUntilMs) {
      return await fallbackOp();
    }
    try {
      const res = await primaryOp();
      this.lastError = null;
      return res;
    } catch (err) {
      this.markDegraded(err);
      return await fallbackOp();
    }
  }

  private async writeFailOpen(primaryOp: () => Promise<void>): Promise<void> {
    if (Date.now() < this.degradedUntilMs) {
      return;
    }
    try {
      await primaryOp();
    } catch (err) {
      this.markDegraded(err);
    }
  }

  private async writeOrThrow<T>(primaryOp: () => Promise<T>): Promise<T> {
    if (Date.now() < this.degradedUntilMs) {
      throw new Error(DEGRADED_WRITE_ERROR_MSG);
    }
    try {
      const res = await primaryOp();
      this.lastError = null;
      return res;
    } catch (err) {
      this.markDegraded(err);
      throw new Error(DEGRADED_WRITE_ERROR_MSG);
    }
  }

  private buildEnvProviderConfigs(): ProviderConfig[] {
    const cfg = getRuntimeConfig();
    const now = new Date().toISOString();
    return [
      {
        provider: "openresi",
        display_name: "OpenResi (Free Self-Hosted)",
        enabled: Boolean(cfg.openresiBaseUrl),
        priority: 1,
        rotation_strategy: "round_robin",
        timeout_ms: cfg.defaultVendorTimeoutMs,
        supports_instant: false,
        supports_cargo: true,
        base_url: cfg.openresiBaseUrl ?? "",
        updated_at: now,
      },
      {
        provider: "rajaongkir",
        display_name: "RajaOngkir (Komerce V2)",
        enabled: cfg.fallbackVendorKeys.rajaongkir.length > 0,
        priority: 2,
        rotation_strategy: "round_robin",
        timeout_ms: cfg.defaultVendorTimeoutMs,
        supports_instant: false,
        supports_cargo: true,
        base_url: "https://rajaongkir.komerce.id/api/v1",
        updated_at: now,
      },
      {
        provider: "biteship",
        display_name: "Biteship V1",
        enabled: cfg.fallbackVendorKeys.biteship.length > 0,
        priority: 3,
        rotation_strategy: "round_robin",
        timeout_ms: cfg.defaultVendorTimeoutMs,
        supports_instant: true,
        supports_cargo: true,
        base_url: "https://api.biteship.com/v1",
        updated_at: now,
      },
      {
        provider: "apicoid",
        display_name: "api.co.id V2",
        enabled: cfg.fallbackVendorKeys.apicoid.length > 0,
        priority: 4,
        rotation_strategy: "round_robin",
        timeout_ms: cfg.defaultVendorTimeoutMs,
        supports_instant: false,
        supports_cargo: true,
        base_url: "https://use.api.co.id",
        updated_at: now,
      },
    ];
  }

  private buildEnvVendorKeys(provider?: ProviderId): VendorApiKey[] {
    const cfg = getRuntimeConfig();
    const now = new Date().toISOString();
    const out: VendorApiKey[] = [];

    const mapKeys = (p: "rajaongkir" | "biteship" | "apicoid", keys: string[]) => {
      if (provider && provider !== p) return;
      keys.forEach((rawKey, idx) => {
        out.push({
          id: `env_fallback_${p}_${idx + 1}`,
          provider: p,
          label: `${p} Env Fallback #${idx + 1}`,
          encrypted_key: encryptSecret(rawKey),
          key_masked: maskSecret(rawKey),
          status: "active",
          priority: idx + 1,
          daily_limit: null,
          monthly_limit: null,
          usage_today: 0,
          usage_month: 0,
          cooldown_until: null,
          last_used_at: null,
          last_error: null,
          last_error_at: null,
          metadata: {},
          created_at: now,
          updated_at: now,
        });
      });
    };

    mapKeys("rajaongkir", cfg.fallbackVendorKeys.rajaongkir);
    mapKeys("biteship", cfg.fallbackVendorKeys.biteship);
    mapKeys("apicoid", cfg.fallbackVendorKeys.apicoid);
    // Note: for 'openresi', returning [] lets failover-orchestrator synthesize OPENRESI_ENV_VIRTUAL_KEY_ID using cfg.openresiApiKey
    return out;
  }

  private findFallbackClientKey(keyHash: string): ClientApiKey | null {
    const cached = this.knownClientKeysByHash.get(keyHash);
    if (cached) return cached;

    const cfg = getRuntimeConfig();
    const now = new Date().toISOString();

    for (let i = 0; i < cfg.fallbackClientApiKeys.length; i++) {
      const entry = cfg.fallbackClientApiKeys[i];
      const expectedHash = entry.startsWith("sha256:")
        ? entry.slice(7).trim().toLowerCase()
        : hashApiKey(entry);
      if (expectedHash && expectedHash === keyHash.toLowerCase()) {
        return {
          id: `env_fallback_client_${i + 1}`,
          name: `Fallback Env Key #${i + 1}`,
          key_prefix: entry.startsWith("sha256:")
            ? "sha256_env"
            : entry.slice(0, 16),
          key_hash: expectedHash,
          status: "active",
          rate_limit_per_min: 120,
          allowed_providers: null,
          last_used_at: null,
          total_requests: 0,
          created_by: "system-fallback",
          created_at: now,
        };
      }
    }

    if (
      cfg.fallbackClientApiKeys.length === 0 &&
      !cfg.disableDemoFallback &&
      hashApiKey(DEMO_CLIENT_API_KEY) === keyHash
    ) {
      return {
        id: "env_fallback_demo",
        name: "Fallback Demo Storefront",
        key_prefix: DEMO_CLIENT_API_KEY.slice(0, 16),
        key_hash: keyHash,
        status: "active",
        rate_limit_per_min: 120,
        allowed_providers: null,
        last_used_at: null,
        total_requests: 0,
        created_by: "system-fallback",
        created_at: now,
      };
    }

    return null;
  }

  async ensureInitialized(): Promise<void> {
    if (Date.now() < this.degradedUntilMs) {
      return;
    }
    try {
      await this.primary.ensureInitialized();
      this.lastError = null;
    } catch (err) {
      this.markDegraded(err);
    }
  }

  // App Settings & Cache Epoch -----------------------------------------------
  async getCacheEpoch(): Promise<string> {
    return this.readWithFallback(
      async () => {
        const epoch = await this.primary.getCacheEpoch();
        this.lastKnownCacheEpoch = epoch;
        return epoch;
      },
      () => this.lastKnownCacheEpoch
    );
  }

  async bumpCacheEpoch(): Promise<string> {
    return this.writeOrThrow(async () => {
      const next = await this.primary.bumpCacheEpoch();
      this.lastKnownCacheEpoch = next;
      return next;
    });
  }

  // Providers ----------------------------------------------------------------
  async listProviderConfigs(): Promise<ProviderConfig[]> {
    return this.readWithFallback(
      async () => {
        const list = await this.primary.listProviderConfigs();
        this.lastKnownProviders = list;
        return list;
      },
      () => this.lastKnownProviders ?? this.buildEnvProviderConfigs()
    );
  }

  async getProviderConfig(provider: ProviderId): Promise<ProviderConfig | null> {
    return this.readWithFallback(
      () => this.primary.getProviderConfig(provider),
      () => {
        const list = this.lastKnownProviders ?? this.buildEnvProviderConfigs();
        return list.find((p) => p.provider === provider) ?? null;
      }
    );
  }

  async updateProviderConfig(
    provider: ProviderId,
    input: UpdateProviderConfigInput
  ): Promise<ProviderConfig> {
    return this.writeOrThrow(() =>
      this.primary.updateProviderConfig(provider, input)
    );
  }

  async reorderProviders(
    orderedProviders: ProviderId[]
  ): Promise<ProviderConfig[]> {
    return this.writeOrThrow(() =>
      this.primary.reorderProviders(orderedProviders)
    );
  }

  // Vendor API Keys ----------------------------------------------------------
  async listVendorKeys(provider?: ProviderId): Promise<VendorApiKey[]> {
    return this.readWithFallback(
      async () => {
        const keys = await this.primary.listVendorKeys(provider);
        if (!provider) {
          this.lastKnownVendorKeys = keys;
        }
        return keys;
      },
      () => {
        if (this.lastKnownVendorKeys) {
          return provider
            ? this.lastKnownVendorKeys.filter((k) => k.provider === provider)
            : this.lastKnownVendorKeys;
        }
        return this.buildEnvVendorKeys(provider);
      }
    );
  }

  async getVendorKeyById(id: string): Promise<VendorApiKey | null> {
    return this.readWithFallback(
      () => this.primary.getVendorKeyById(id),
      () => {
        const pool = this.lastKnownVendorKeys ?? this.buildEnvVendorKeys();
        return pool.find((k) => k.id === id) ?? null;
      }
    );
  }

  async createVendorKey(input: CreateVendorKeyInput): Promise<VendorApiKey> {
    return this.writeOrThrow(() => this.primary.createVendorKey(input));
  }

  async updateVendorKey(
    id: string,
    input: UpdateVendorKeyInput
  ): Promise<VendorApiKey | null> {
    if (id.startsWith("env_fallback_")) {
      return null;
    }
    return this.writeOrThrow(() => this.primary.updateVendorKey(id, input));
  }

  async deleteVendorKey(id: string): Promise<boolean> {
    return this.writeOrThrow(() => this.primary.deleteVendorKey(id));
  }

  async incrementVendorKeyUsage(id: string): Promise<void> {
    if (id.startsWith("env_fallback_")) {
      return;
    }
    await this.writeFailOpen(() => this.primary.incrementVendorKeyUsage(id));
  }

  // Client API Keys ----------------------------------------------------------
  async listClientKeys(): Promise<ClientApiKey[]> {
    return this.readWithFallback(
      async () => {
        const list = await this.primary.listClientKeys();
        this.lastKnownClientKeys = list;
        for (const item of list) {
          this.knownClientKeysByHash.set(item.key_hash, item);
        }
        return list;
      },
      () => this.lastKnownClientKeys ?? []
    );
  }

  async findClientKeyByHash(keyHash: string): Promise<ClientApiKey | null> {
    return this.readWithFallback(
      async () => {
        const found = await this.primary.findClientKeyByHash(keyHash);
        if (found) {
          this.knownClientKeysByHash.set(keyHash, found);
        }
        return found;
      },
      () => this.findFallbackClientKey(keyHash)
    );
  }

  async createClientKey(input: CreateClientKeyInput): Promise<ClientApiKey> {
    return this.writeOrThrow(() => this.primary.createClientKey(input));
  }

  async updateClientKey(
    id: string,
    input: UpdateClientKeyInput
  ): Promise<ClientApiKey | null> {
    return this.writeOrThrow(() => this.primary.updateClientKey(id, input));
  }

  async deleteClientKey(id: string): Promise<boolean> {
    return this.writeOrThrow(() => this.primary.deleteClientKey(id));
  }

  async touchClientKeyUsage(id: string): Promise<void> {
    if (id.startsWith("env_fallback_")) {
      return;
    }
    await this.writeFailOpen(() => this.primary.touchClientKeyUsage(id));
  }

  // Master Locations ---------------------------------------------------------
  async searchLocations(query: string, limit = 15): Promise<District[]> {
    return this.readWithFallback(
      () => this.primary.searchLocations(query, limit),
      async () => {
        const store = await getFallbackLocationStore();
        return store.searchLocations(query, limit);
      }
    );
  }

  async searchVillages(
    query: string,
    limit = 15
  ): Promise<VillageSearchMatch[]> {
    return this.readWithFallback(
      () => this.primary.searchVillages(query, limit),
      () => []
    );
  }

  async getDistrictByCode(code: string): Promise<District | null> {
    return this.readWithFallback(
      () => this.primary.getDistrictByCode(code),
      async () => {
        const store = await getFallbackLocationStore();
        return store.getDistrictByCode(code);
      }
    );
  }

  async getDistrictsByPostalCode(postalCode: string): Promise<District[]> {
    return this.readWithFallback(
      () => this.primary.getDistrictsByPostalCode(postalCode),
      async () => {
        const store = await getFallbackLocationStore();
        return store.getDistrictsByPostalCode(postalCode);
      }
    );
  }

  async listProvinces(): Promise<Province[]> {
    return this.readWithFallback(
      () => this.primary.listProvinces(),
      async () => {
        const store = await getFallbackLocationStore();
        return store.listProvinces();
      }
    );
  }

  async listRegencies(provinceCode?: string): Promise<Regency[]> {
    return this.readWithFallback(
      () => this.primary.listRegencies(provinceCode),
      async () => {
        const store = await getFallbackLocationStore();
        return store.listRegencies(provinceCode);
      }
    );
  }

  async listDistricts(
    regencyCode?: string,
    options?: { limit?: number; offset?: number }
  ): Promise<District[]> {
    return this.readWithFallback(
      () => this.primary.listDistricts(regencyCode, options),
      async () => {
        const store = await getFallbackLocationStore();
        return store.listDistricts(regencyCode, options);
      }
    );
  }

  async upsertLocationsBatch(data: {
    provinces?: Province[];
    regencies?: Regency[];
    districts?: District[];
  }): Promise<void> {
    await this.writeOrThrow(() => this.primary.upsertLocationsBatch(data));
  }

  async upsertFullIndonesiaBulk(data: {
    provinces: Province[];
    regencies: Regency[];
    districts: District[];
    villages: Village[];
  }): Promise<void> {
    await this.writeOrThrow(() => this.primary.upsertFullIndonesiaBulk(data));
  }

  // Vendor Location Mappings -------------------------------------------------
  async getVendorLocationMapping(
    districtCode: string,
    provider: ProviderId
  ): Promise<LocationVendorMapping | null> {
    return this.readWithFallback(
      () => this.primary.getVendorLocationMapping(districtCode, provider),
      () => null
    );
  }

  async upsertVendorLocationMapping(
    mapping: Omit<LocationVendorMapping, "id" | "updated_at">
  ): Promise<LocationVendorMapping> {
    const now = new Date().toISOString();
    if (Date.now() < this.degradedUntilMs) {
      return { ...mapping, id: 0, updated_at: now };
    }
    try {
      return await this.primary.upsertVendorLocationMapping(mapping);
    } catch (err) {
      this.markDegraded(err);
      return { ...mapping, id: 0, updated_at: now };
    }
  }

  async listVendorLocationMappings(
    query?: string,
    limit = 100
  ): Promise<LocationVendorMapping[]> {
    return this.readWithFallback(
      () => this.primary.listVendorLocationMappings(query, limit),
      () => []
    );
  }

  async deleteVendorLocationMapping(
    districtCode: string,
    provider: ProviderId
  ): Promise<boolean> {
    return this.writeOrThrow(() =>
      this.primary.deleteVendorLocationMapping(districtCode, provider)
    );
  }

  // L2 Persistent Rate Cache -------------------------------------------------
  async getL2RateCache(cacheKey: string): Promise<L2RateCacheEntry | null> {
    return this.readWithFallback(
      () => this.primary.getL2RateCache(cacheKey),
      () => null
    );
  }

  async setL2RateCache(
    cacheKey: string,
    provider: ProviderId,
    payload: CachedRoutePayload,
    ttlSec: number
  ): Promise<void> {
    await this.writeFailOpen(() =>
      this.primary.setL2RateCache(cacheKey, provider, payload, ttlSec)
    );
  }

  async purgeL2RateCache(): Promise<number> {
    return this.writeOrThrow(() => this.primary.purgeL2RateCache());
  }

  async countL2RateCache(): Promise<number> {
    return this.readWithFallback(
      () => this.primary.countL2RateCache(),
      () => 0
    );
  }

  // Request Logs -------------------------------------------------------------
  async appendRequestLog(
    log: Omit<RequestLog, "id" | "created_at">
  ): Promise<RequestLog> {
    const now = new Date().toISOString();
    if (Date.now() < this.degradedUntilMs) {
      return { ...log, id: 0, created_at: now };
    }
    try {
      return await this.primary.appendRequestLog(log);
    } catch (err) {
      this.markDegraded(err);
      return { ...log, id: 0, created_at: now };
    }
  }

  async listRequestLogs(filter?: LogQueryFilter): Promise<RequestLog[]> {
    return this.readWithFallback(
      () => this.primary.listRequestLogs(filter),
      () => []
    );
  }

  async clearRequestLogs(options?: { olderThanDays?: number }): Promise<number> {
    return this.writeOrThrow(() => this.primary.clearRequestLogs(options));
  }

  async pruneExpiredData(): Promise<{
    pruned_logs: number;
    pruned_l2_cache: number;
  }> {
    if (Date.now() < this.degradedUntilMs) {
      return { pruned_logs: 0, pruned_l2_cache: 0 };
    }
    try {
      return await this.primary.pruneExpiredData();
    } catch (err) {
      this.markDegraded(err);
      return { pruned_logs: 0, pruned_l2_cache: 0 };
    }
  }

  async getOverviewStats(): Promise<OverviewStats> {
    return this.readWithFallback(
      () => this.primary.getOverviewStats(),
      () => ({
        total_requests: 0,
        cache_hits: 0,
        l1_hits: 0,
        l2_hits: 0,
        cache_hit_rate: 0,
        avg_latency_ms: 0,
        failover_count: 0,
        error_count: 0,
        l2_entries_count: 0,
      })
    );
  }
}

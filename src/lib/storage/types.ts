import type {
  ClientApiKey,
  District,
  KeyStatus,
  LocationVendorMapping,
  MockBehavior,
  NormalizedRate,
  ProviderConfig,
  ProviderId,
  Province,
  Regency,
  RequestLog,
  ResolvedLocationSummary,
  RotationStrategy,
  VendorApiKey,
  Village,
  VillageSearchMatch,
} from "../types/domain";

export interface CreateVendorKeyInput {
  provider: ProviderId;
  label: string;
  encrypted_key: string;
  key_masked: string;
  priority?: number;
  daily_limit?: number | null;
  monthly_limit?: number | null;
  metadata?: { mock_behavior?: MockBehavior; [key: string]: unknown };
}

export interface UpdateVendorKeyInput {
  label?: string;
  encrypted_key?: string;
  key_masked?: string;
  status?: KeyStatus;
  priority?: number;
  daily_limit?: number | null;
  monthly_limit?: number | null;
  cooldown_until?: string | null;
  last_used_at?: string | null;
  last_error?: string | null;
  last_error_at?: string | null;
  usage_today?: number;
  usage_month?: number;
  metadata?: { mock_behavior?: MockBehavior; [key: string]: unknown };
}

export interface UpdateProviderConfigInput {
  enabled?: boolean;
  priority?: number;
  rotation_strategy?: RotationStrategy;
  timeout_ms?: number;
  base_url?: string;
}

export interface CreateClientKeyInput {
  name: string;
  key_prefix: string;
  key_hash: string;
  rate_limit_per_min?: number;
  allowed_providers?: ProviderId[] | null;
  created_by?: string | null;
}

export interface UpdateClientKeyInput {
  name?: string;
  status?: "active" | "revoked";
  rate_limit_per_min?: number;
  allowed_providers?: ProviderId[] | null;
}

export interface LogQueryFilter {
  provider?: ProviderId;
  cached?: boolean;
  status?: "success" | "error";
  limit?: number;
  offset?: number;
}

export interface OverviewStats {
  total_requests: number;
  cache_hits: number;
  l1_hits: number;
  l2_hits: number;
  cache_hit_rate: number;
  avg_latency_ms: number;
  failover_count: number;
  error_count: number;
  l2_entries_count: number;
}

export interface CachedRoutePayload {
  provider: ProviderId;
  vendor_key_label: string | null;
  origin: ResolvedLocationSummary;
  destination: ResolvedLocationSummary;
  weight_bucket_grams: number;
  rates: NormalizedRate[];
  warnings: string[];
  expires_at_ms: number;
}

export interface L2RateCacheEntry {
  cache_key: string;
  provider: ProviderId;
  payload: CachedRoutePayload;
  expires_at: string;
  created_at: string;
}

export interface Repository {
  readonly backendName: "turso" | "libsql-local";

  ensureInitialized(): Promise<void>;

  // App Settings & Cache Epoch
  getCacheEpoch(): Promise<string>;
  bumpCacheEpoch(): Promise<string>;

  // Providers
  listProviderConfigs(): Promise<ProviderConfig[]>;
  getProviderConfig(provider: ProviderId): Promise<ProviderConfig | null>;
  updateProviderConfig(
    provider: ProviderId,
    input: UpdateProviderConfigInput
  ): Promise<ProviderConfig>;
  reorderProviders(orderedProviders: ProviderId[]): Promise<ProviderConfig[]>;

  // Vendor API Keys
  listVendorKeys(provider?: ProviderId): Promise<VendorApiKey[]>;
  getVendorKeyById(id: string): Promise<VendorApiKey | null>;
  createVendorKey(input: CreateVendorKeyInput): Promise<VendorApiKey>;
  updateVendorKey(
    id: string,
    input: UpdateVendorKeyInput
  ): Promise<VendorApiKey | null>;
  deleteVendorKey(id: string): Promise<boolean>;
  incrementVendorKeyUsage(id: string): Promise<void>;

  // Client API Keys
  listClientKeys(): Promise<ClientApiKey[]>;
  findClientKeyByHash(keyHash: string): Promise<ClientApiKey | null>;
  createClientKey(input: CreateClientKeyInput): Promise<ClientApiKey>;
  updateClientKey(
    id: string,
    input: UpdateClientKeyInput
  ): Promise<ClientApiKey | null>;
  deleteClientKey(id: string): Promise<boolean>;
  touchClientKeyUsage(id: string): Promise<void>;

  // Master Locations
  searchLocations(query: string, limit?: number): Promise<District[]>;
  searchVillages(query: string, limit?: number): Promise<VillageSearchMatch[]>;
  getDistrictByCode(code: string): Promise<District | null>;
  getDistrictsByPostalCode(postalCode: string): Promise<District[]>;
  listProvinces(): Promise<Province[]>;
  listRegencies(provinceCode?: string): Promise<Regency[]>;
  listDistricts(
    regencyCode?: string,
    options?: { limit?: number; offset?: number }
  ): Promise<District[]>;
  upsertLocationsBatch(data: {
    provinces?: Province[];
    regencies?: Regency[];
    districts?: District[];
  }): Promise<void>;
  upsertFullIndonesiaBulk(data: {
    provinces: Province[];
    regencies: Regency[];
    districts: District[];
    villages: Village[];
  }): Promise<void>;

  // Vendor Location Mappings
  getVendorLocationMapping(
    districtCode: string,
    provider: ProviderId
  ): Promise<LocationVendorMapping | null>;
  upsertVendorLocationMapping(
    mapping: Omit<LocationVendorMapping, "id" | "updated_at">
  ): Promise<LocationVendorMapping>;
  listVendorLocationMappings(
    query?: string,
    limit?: number
  ): Promise<LocationVendorMapping[]>;
  deleteVendorLocationMapping(
    districtCode: string,
    provider: ProviderId
  ): Promise<boolean>;

  // L2 Persistent Rate Cache
  getL2RateCache(cacheKey: string): Promise<L2RateCacheEntry | null>;
  setL2RateCache(
    cacheKey: string,
    provider: ProviderId,
    payload: CachedRoutePayload,
    ttlSec: number
  ): Promise<void>;
  purgeL2RateCache(): Promise<number>;
  countL2RateCache(): Promise<number>;

  // Request Logs
  appendRequestLog(
    log: Omit<RequestLog, "id" | "created_at">
  ): Promise<RequestLog>;
  listRequestLogs(filter?: LogQueryFilter): Promise<RequestLog[]>;
  clearRequestLogs(options?: { olderThanDays?: number }): Promise<number>;
  pruneExpiredData(): Promise<{
    pruned_logs: number;
    pruned_l2_cache: number;
  }>;
  getOverviewStats(): Promise<OverviewStats>;

  isDegraded?: () => boolean;
  degradedReason?: () => string | null;
}

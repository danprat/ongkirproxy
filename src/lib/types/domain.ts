import { z } from "zod";

export const PROVIDERS = ["openresi", "rajaongkir", "biteship", "apicoid"] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export const ROTATION_STRATEGIES = [
  "round_robin",
  "priority",
  "least_used",
] as const;
export type RotationStrategy = (typeof ROTATION_STRATEGIES)[number];

export const KEY_STATUSES = [
  "active",
  "disabled",
  "invalid",
  "cooldown",
] as const;
export type KeyStatus = (typeof KEY_STATUSES)[number];

export const SERVICE_TYPES = [
  "regular",
  "express",
  "economy",
  "cargo",
  "sameday",
  "instant",
  "other",
] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];

export const MOCK_BEHAVIORS = [
  "default",
  "success",
  "rate_limit_429",
  "auth_invalid_401",
  "upstream_500",
  "timeout",
  "empty_rates",
] as const;
export type MockBehavior = (typeof MOCK_BEHAVIORS)[number];

export interface ProviderConfig {
  provider: ProviderId;
  display_name: string;
  enabled: boolean;
  priority: number;
  rotation_strategy: RotationStrategy;
  timeout_ms: number;
  supports_instant: boolean;
  supports_cargo: boolean;
  base_url: string;
  updated_at: string;
}

export interface ProviderCircuitState {
  open: boolean;
  cooldown_ttl_sec: number;
  consecutive_failures: number;
  reason: string | null;
}

export interface EnrichedProviderConfig extends ProviderConfig {
  circuit_breaker?: ProviderCircuitState;
  has_env_key?: boolean;
}

export interface VendorApiKey {
  id: string;
  provider: ProviderId;
  label: string;
  encrypted_key: string;
  key_masked: string;
  status: KeyStatus;
  priority: number;
  daily_limit: number | null;
  monthly_limit: number | null;
  usage_today: number;
  usage_month: number;
  cooldown_until: string | null;
  last_used_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  metadata: {
    mock_behavior?: MockBehavior;
    [key: string]: unknown;
  };
  created_at: string;
  updated_at: string;
}

export type PublicVendorApiKey = Omit<VendorApiKey, "encrypted_key">;

export interface ClientApiKey {
  id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  status: "active" | "revoked";
  rate_limit_per_min: number;
  allowed_providers: ProviderId[] | null;
  last_used_at: string | null;
  total_requests: number;
  created_by: string | null;
  created_at: string;
}

export type PublicClientApiKey = Omit<ClientApiKey, "key_hash">;

export interface Province {
  code: string;
  name: string;
}

export interface Regency {
  code: string;
  province_code: string;
  name: string;
  type: "kota" | "kabupaten";
}

export interface District {
  code: string;
  regency_code: string;
  province_code: string;
  name: string;
  regency_name: string;
  province_name: string;
  postal_codes: string[];
  latitude: number | null;
  longitude: number | null;
  search_text: string;
}

export interface Village {
  code: string;
  district_code: string;
  name: string;
  district_name: string;
  regency_name: string;
  province_name: string;
  postal_code: string | null;
}

export interface VillageSearchMatch {
  village: Village;
  district: District;
}

export interface LocationVendorMapping {
  id?: number;
  district_code: string;
  provider: ProviderId;
  vendor_location_id: string;
  vendor_label: string | null;
  postal_code: string | null;
  confidence: number;
  verified: boolean;
  updated_at: string;
}

export interface NormalizedEtd {
  min_days: number | null;
  max_days: number | null;
  min_hours: number | null;
  max_hours: number | null;
  unit: "days" | "hours" | "unknown";
  label: string;
}

export interface NormalizedRate {
  courier_code: string;
  courier_name: string;
  service_code: string;
  service_name: string;
  service_type: ServiceType;
  description: string;
  price: number;
  currency: "IDR";
  etd: NormalizedEtd;
  cod_available: boolean;
  insurance_available: boolean;
  insurance_fee: number | null;
}

export interface FallbackAttempt {
  provider: ProviderId;
  key_id?: string;
  key_label?: string;
  key_masked?: string;
  status: "success" | "error" | "skipped";
  http_status?: number;
  error_code?: string;
  error_message?: string;
  latency_ms: number;
  action?: string;
}

export type CacheLayer = "l1" | "l2" | "miss";

export interface RequestLog {
  id?: number;
  request_id: string;
  client_key_id: string | null;
  endpoint: string;
  origin_input: string;
  destination_input: string;
  weight_grams: number;
  requested_couriers: string[] | null;
  provider_used: ProviderId | null;
  vendor_key_id: string | null;
  cached: boolean;
  cache_layer?: CacheLayer | null;
  status_code: number;
  latency_ms: number;
  rates_count: number;
  fallback_chain: FallbackAttempt[];
  error_message: string | null;
  created_at: string;
}

export interface ResolvedLocationSummary {
  district_code: string;
  district_name: string;
  regency_name: string;
  province_name: string;
  postal_code: string | null;
  matched_village?: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface UnifiedRatesResponse {
  success: true;
  meta: {
    request_id: string;
    provider: ProviderId;
    vendor_key_label: string | null;
    cached: boolean;
    cache_layer?: CacheLayer;
    cache_ttl_sec: number;
    weight_bucket_grams?: number;
    latency_ms: number;
    fallback_chain: FallbackAttempt[];
    warnings: string[];
  };
  data: {
    origin: ResolvedLocationSummary;
    destination: ResolvedLocationSummary;
    weight_grams: number;
    rates: NormalizedRate[];
    raw?: unknown;
  };
}

export const LocationPointSchema = z
  .object({
    district_code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "district_code must be a 6-digit Kemendagri code")
      .optional(),
    postal_code: z
      .string()
      .trim()
      .regex(/^\d{5}$/, "postal_code must be a 5-digit Indonesian postal code")
      .optional(),
    query: z.string().trim().min(2).max(240).optional(),
    village: z.string().trim().min(2).max(120).optional(),
    district: z.string().trim().min(2).max(120).optional(),
    regency: z.string().trim().min(2).max(120).optional(),
    province: z.string().trim().min(2).max(120).optional(),
    latitude: z.number().min(-12).max(7).optional(),
    longitude: z.number().min(94).max(142).optional(),
  })
  .refine(
    (val) =>
      Boolean(val.district_code) ||
      Boolean(val.postal_code) ||
      Boolean(val.query) ||
      Boolean(val.village) ||
      Boolean(val.district) ||
      (val.latitude !== undefined && val.longitude !== undefined),
    {
      message:
        "Each location requires district_code, postal_code, query, village, district, or latitude + longitude",
    }
  );

export type LocationPointInput = z.infer<typeof LocationPointSchema>;

export const RateRequestSchema = z.object({
  origin: LocationPointSchema,
  destination: LocationPointSchema,
  weight_grams: z.number().int().min(1).max(500_000),
  couriers: z.array(z.string().trim().min(1)).max(25).optional(),
  service_types: z.array(z.enum(SERVICE_TYPES)).optional(),
  item_value: z.number().min(0).max(1_000_000_000).optional(),
  dimensions: z
    .object({
      length_cm: z.number().positive().max(500),
      width_cm: z.number().positive().max(500),
      height_cm: z.number().positive().max(500),
    })
    .optional(),
  insurance: z.boolean().optional(),
  provider: z.enum(PROVIDERS).optional(),
  allow_fallback: z.boolean().optional(),
  bypass_cache: z.boolean().optional(),
  include_raw: z.boolean().optional(),
});

export type RateRequestInput = z.infer<typeof RateRequestSchema>;

-- ============================================================================
-- OngkirProxy - Turso (libSQL / SQLite + FTS5) Schema
-- ============================================================================

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_configs (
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
);

CREATE TABLE IF NOT EXISTS vendor_api_keys (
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
);

CREATE INDEX IF NOT EXISTS vendor_api_keys_provider_status_priority_idx
  ON vendor_api_keys (provider, status, priority);

CREATE TABLE IF NOT EXISTS client_api_keys (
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
);

CREATE INDEX IF NOT EXISTS client_api_keys_status_idx
  ON client_api_keys (status);

CREATE TABLE IF NOT EXISTS provinces (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS regencies (
  code TEXT PRIMARY KEY,
  province_code TEXT NOT NULL REFERENCES provinces(code) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS regencies_province_code_idx
  ON regencies (province_code);

CREATE TABLE IF NOT EXISTS districts (
  code TEXT PRIMARY KEY,
  regency_code TEXT NOT NULL REFERENCES regencies(code) ON DELETE CASCADE,
  province_code TEXT NOT NULL REFERENCES provinces(code) ON DELETE CASCADE,
  name TEXT NOT NULL,
  regency_name TEXT NOT NULL,
  province_name TEXT NOT NULL,
  postal_codes_json TEXT NOT NULL DEFAULT '[]',
  latitude REAL NULL,
  longitude REAL NULL,
  search_text TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS districts_regency_code_idx
  ON districts (regency_code);

CREATE INDEX IF NOT EXISTS districts_province_code_idx
  ON districts (province_code);

CREATE VIRTUAL TABLE IF NOT EXISTS districts_fts USING fts5(
  code UNINDEXED,
  name,
  regency_name,
  province_name,
  postal_codes,
  tokenize='unicode61'
);

CREATE TABLE IF NOT EXISTS district_postal_codes (
  postal_code TEXT NOT NULL,
  district_code TEXT NOT NULL REFERENCES districts(code) ON DELETE CASCADE,
  PRIMARY KEY (postal_code, district_code)
);

CREATE INDEX IF NOT EXISTS district_postal_codes_district_code_idx
  ON district_postal_codes (district_code);

CREATE TABLE IF NOT EXISTS villages (
  code TEXT PRIMARY KEY,
  district_code TEXT NOT NULL REFERENCES districts(code) ON DELETE CASCADE,
  name TEXT NOT NULL,
  postal_code TEXT NULL
);

CREATE INDEX IF NOT EXISTS villages_district_code_idx
  ON villages (district_code);

CREATE VIRTUAL TABLE IF NOT EXISTS villages_fts USING fts5(
  code UNINDEXED,
  district_code UNINDEXED,
  name,
  district_name,
  regency_name,
  province_name,
  postal_code,
  tokenize='unicode61'
);

CREATE TABLE IF NOT EXISTS location_vendor_mappings (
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
);

CREATE INDEX IF NOT EXISTS location_vendor_mappings_provider_vendor_id_idx
  ON location_vendor_mappings (provider, vendor_location_id);

CREATE TABLE IF NOT EXISTS rate_cache (
  cache_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS rate_cache_expires_at_idx
  ON rate_cache (expires_at);

CREATE TABLE IF NOT EXISTS request_logs (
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
);

CREATE INDEX IF NOT EXISTS request_logs_created_at_idx
  ON request_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS request_logs_provider_created_at_idx
  ON request_logs (provider_used, created_at DESC);

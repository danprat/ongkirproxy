export const SAMPLE_RATE_RESPONSE = {
  success: true,
  meta: {
    request_id: "req_4b8c1d2e3f4a5b6c",
    provider: "openresi",
    vendor_key_label: "Live OpenResi #1",
    cached: false,
    cache_layer: "miss",
    cache_ttl_sec: 86400,
    weight_bucket_grams: 1000,
    latency_ms: 2345,
    fallback_chain: [
      {
        provider: "openresi",
        status: "success",
        http_status: 200,
        latency_ms: 2310,
      },
    ],
    warnings: [
      'Resolved "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas" to Desa/Kel. Pasinggangan, Kec. Banyumas, Kabupaten Banyumas (330211, postal 53192).',
    ],
  },
  data: {
    origin: {
      district_code: "330211",
      district_name: "Banyumas",
      regency_name: "Kabupaten Banyumas",
      province_name: "Jawa Tengah",
      postal_code: "53192",
      matched_village: "Pasinggangan",
      latitude: -7.5162,
      longitude: 109.2939,
    },
    destination: {
      district_code: "317407",
      district_name: "Kebayoran Baru",
      regency_name: "Kota Administrasi Jakarta Selatan",
      province_name: "Daerah Khusus Ibukota Jakarta",
      postal_code: "12120",
      matched_village: null,
      latitude: -6.2441,
      longitude: 106.7995,
    },
    weight_grams: 1000,
    rates: [
      {
        courier_code: "sicepat",
        courier_name: "SiCepat Ekspres",
        service_code: "HALU",
        service_name: "SiCepat HALU",
        service_type: "economy",
        description: "Harga Mulai Lima Ribu",
        price: 11000,
        currency: "IDR",
        etd: {
          min_days: 3,
          max_days: 5,
          min_hours: null,
          max_hours: null,
          unit: "days",
          label: "3 - 5 hari",
        },
        cod_available: true,
        insurance_available: false,
        insurance_fee: null,
      },
      {
        courier_code: "jne",
        courier_name: "JNE Express",
        service_code: "REG",
        service_name: "JNE REG",
        service_type: "regular",
        description: "Layanan Reguler",
        price: 17000,
        currency: "IDR",
        etd: {
          min_days: 1,
          max_days: 2,
          min_hours: null,
          max_hours: null,
          unit: "days",
          label: "1-2 Hari",
        },
        cod_available: false,
        insurance_available: false,
        insurance_fee: null,
      },
    ],
  },
};

export function buildOpenApiSpec(serverUrl = "") {
  const cleanOrigin = (serverUrl || "").replace(/\/+$/, "");

  return {
    openapi: "3.1.0",
    info: {
      title: "OngkirProxy — Multi-Vendor Indonesia Shipping Rates API",
      version: "1.1.0",
      description:
        "Unified shipping rate proxy API normalizing OpenResi (Priority #1 free external adapter), RajaOngkir (Komerce V2), api.co.id V2, and Biteship V1 with 2-level failover (key pool rotation + circuit breaker + inter-vendor failover), full Kepmendagri 2025 location resolution (38 provinces, 514 regencies, 7,285 districts, 83,762 villages/desa, 11,604 postal codes — including dusun/desa without postal code), and Turso FTS5 + Upstash Redis L1/L2 caching. AI agent index available at /llms.txt and /llms-full.txt.",
    },
    servers: [
      {
        url: cleanOrigin || "/",
        description: "Current Deployment",
      },
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: "apiKey",
          in: "header",
          name: "x-api-key",
          description:
            "Client API key generated in the OngkirProxy Admin Console (e.g. ongkir_live_...). Authorization: Bearer <key> is also accepted.",
        },
      },
      schemas: {
        LocationPoint: {
          type: "object",
          description:
            "Provide at least one of: district_code (6-digit), postal_code (5-digit), query (free-text dusun/desa/kecamatan), village/district/regency, or latitude + longitude.",
          properties: {
            district_code: {
              type: "string",
              pattern: "^\\d{6}$",
              example: "317407",
              description: "6-digit Kemendagri district code (fastest & exact).",
            },
            postal_code: {
              type: "string",
              pattern: "^\\d{5}$",
              example: "53192",
              description: "5-digit Indonesian postal code.",
            },
            query: {
              type: "string",
              example: "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas",
              description:
                "Free-text Indonesian address (dusun/RT/RW automatically stripped; resolves desa -> kecamatan + postal code).",
            },
            village: {
              type: "string",
              example: "Pasinggangan",
              description: "Desa / Kelurahan name (no postal code required).",
            },
            district: {
              type: "string",
              example: "Banyumas",
              description: "Kecamatan name.",
            },
            regency: {
              type: "string",
              example: "Kabupaten Banyumas",
              description: "Kota / Kabupaten name.",
            },
            province: {
              type: "string",
              example: "Jawa Tengah",
              description: "Province name.",
            },
            latitude: { type: "number", example: -6.2441 },
            longitude: { type: "number", example: 106.7995 },
          },
        },
        RateRequest: {
          type: "object",
          required: ["origin", "destination", "weight_grams"],
          properties: {
            origin: { $ref: "#/components/schemas/LocationPoint" },
            destination: { $ref: "#/components/schemas/LocationPoint" },
            weight_grams: {
              type: "integer",
              minimum: 1,
              maximum: 500000,
              example: 1000,
              description: "Package weight in grams (normalized to 1kg weight buckets for regular/cargo cache).",
            },
            couriers: {
              type: "array",
              items: { type: "string" },
              example: ["jne", "sicepat", "jnt"],
              description:
                "Optional canonical courier codes (e.g. jne, jnt, sicepat, anteraja, idexpress, lion, pos, tiki, wahana, sap, paxel, jntcargo, rex, gosend, grab, lalamove). Use ['jne'] for JNE only. Omit for all regular/cargo couriers.",
            },
            service_types: {
              type: "array",
              items: {
                type: "string",
                enum: [
                  "regular",
                  "express",
                  "economy",
                  "cargo",
                  "sameday",
                  "instant",
                  "other",
                ],
              },
            },
            item_value: { type: "number", example: 250000 },
            dimensions: {
              type: "object",
              properties: {
                length_cm: { type: "number", example: 20 },
                width_cm: { type: "number", example: 15 },
                height_cm: { type: "number", example: 10 },
              },
            },
            insurance: { type: "boolean", default: false },
            provider: {
              type: "string",
              enum: ["openresi", "rajaongkir", "biteship", "apicoid"],
              description:
                "Optional explicit upstream vendor override (also accepted via x-provider header). This is separate from courier filtering. Omit to select vendors automatically.",
            },
            allow_fallback: {
              type: "boolean",
              default: false,
              description:
                "If true when provider override is set, allows failing over to remaining vendors on error.",
            },
            bypass_cache: { type: "boolean", default: false },
            include_raw: { type: "boolean", default: false },
          },
        },
        NormalizedRate: {
          type: "object",
          properties: {
            courier_code: { type: "string", example: "jne" },
            courier_name: { type: "string", example: "JNE Express" },
            service_code: { type: "string", example: "REG" },
            service_name: { type: "string", example: "JNE REG" },
            service_type: {
              type: "string",
              enum: [
                "regular",
                "express",
                "economy",
                "cargo",
                "sameday",
                "instant",
                "other",
              ],
              example: "regular",
            },
            description: { type: "string", example: "Layanan Reguler" },
            price: { type: "integer", example: 17000 },
            currency: { type: "string", example: "IDR" },
            etd: {
              type: "object",
              properties: {
                min_days: { type: "integer", nullable: true, example: 1 },
                max_days: { type: "integer", nullable: true, example: 2 },
                min_hours: { type: "integer", nullable: true },
                max_hours: { type: "integer", nullable: true },
                unit: { type: "string", enum: ["days", "hours", "unknown"] },
                label: { type: "string", example: "1-2 Hari" },
              },
            },
            cod_available: { type: "boolean" },
            insurance_available: { type: "boolean" },
            insurance_fee: { type: "integer", nullable: true },
          },
        },
        FallbackAttempt: {
          type: "object",
          properties: {
            provider: {
              type: "string",
              enum: ["openresi", "rajaongkir", "biteship", "apicoid"],
            },
            key_label: { type: "string" },
            key_masked: { type: "string" },
            status: { type: "string", enum: ["success", "error", "skipped"] },
            http_status: { type: "integer" },
            error_code: { type: "string" },
            error_message: { type: "string" },
            latency_ms: { type: "integer" },
            action: { type: "string" },
          },
        },
        UnifiedRatesResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: true },
            meta: {
              type: "object",
              properties: {
                request_id: { type: "string", example: "req_4b8c1d2e3f4a5b6c" },
                provider: {
                  type: "string",
                  enum: ["openresi", "rajaongkir", "biteship", "apicoid"],
                },
                vendor_key_label: { type: "string", nullable: true },
                cached: { type: "boolean" },
                cache_layer: { type: "string", enum: ["l1", "l2", "miss"] },
                cache_ttl_sec: { type: "integer" },
                weight_bucket_grams: { type: "integer" },
                latency_ms: { type: "integer" },
                fallback_chain: {
                  type: "array",
                  items: { $ref: "#/components/schemas/FallbackAttempt" },
                },
                warnings: {
                  type: "array",
                  items: { type: "string" },
                },
              },
            },
            data: {
              type: "object",
              properties: {
                origin: {
                  type: "object",
                  properties: {
                    district_code: { type: "string", example: "330211" },
                    district_name: { type: "string", example: "Banyumas" },
                    regency_name: { type: "string", example: "Kabupaten Banyumas" },
                    province_name: { type: "string", example: "Jawa Tengah" },
                    postal_code: { type: "string", nullable: true, example: "53192" },
                    matched_village: { type: "string", nullable: true, example: "Pasinggangan" },
                    latitude: { type: "number", nullable: true },
                    longitude: { type: "number", nullable: true },
                  },
                },
                destination: {
                  type: "object",
                  properties: {
                    district_code: { type: "string", example: "317407" },
                    district_name: { type: "string", example: "Kebayoran Baru" },
                    regency_name: {
                      type: "string",
                      example: "Kota Administrasi Jakarta Selatan",
                    },
                    province_name: {
                      type: "string",
                      example: "Daerah Khusus Ibukota Jakarta",
                    },
                    postal_code: { type: "string", nullable: true, example: "12120" },
                    matched_village: { type: "string", nullable: true },
                    latitude: { type: "number", nullable: true },
                    longitude: { type: "number", nullable: true },
                  },
                },
                weight_grams: { type: "integer", example: 1000 },
                rates: {
                  type: "array",
                  items: { $ref: "#/components/schemas/NormalizedRate" },
                },
              },
            },
          },
        },
        LocationSearchItem: {
          type: "object",
          properties: {
            district_code: { type: "string", example: "330211" },
            district_name: { type: "string", example: "Banyumas" },
            regency_code: { type: "string", example: "3302" },
            regency_name: { type: "string", example: "Kabupaten Banyumas" },
            province_code: { type: "string", example: "33" },
            province_name: { type: "string", example: "Jawa Tengah" },
            postal_codes: {
              type: "array",
              items: { type: "string" },
              example: ["53192"],
            },
            matched_village: {
              type: "string",
              nullable: true,
              example: "Pasinggangan",
            },
            latitude: { type: "number", nullable: true },
            longitude: { type: "number", nullable: true },
            label: {
              type: "string",
              example:
                "Desa/Kel. Pasinggangan, Kec. Banyumas, Kabupaten Banyumas, Jawa Tengah",
            },
          },
        },
        CourierCatalogItem: {
          type: "object",
          properties: {
            code: { type: "string", example: "jne" },
            name: { type: "string", example: "JNE Express" },
            category: {
              type: "string",
              enum: ["regular", "cargo", "instant"],
            },
            providers: {
              type: "object",
              properties: {
                openresi: { type: "boolean" },
                rajaongkir: { type: "boolean" },
                biteship: { type: "boolean" },
                apicoid: { type: "boolean" },
              },
            },
          },
        },
        ErrorResponse: {
          type: "object",
          properties: {
            success: { type: "boolean", example: false },
            error: {
              type: "object",
              properties: {
                code: { type: "string", example: "LOCATION_NOT_FOUND" },
                message: { type: "string" },
                fallback_chain: {
                  type: "array",
                  items: { $ref: "#/components/schemas/FallbackAttempt" },
                },
              },
            },
          },
        },
      },
    },
    paths: {
      "/api/v1/rates": {
        post: {
          operationId: "calculateShippingRates",
          summary: "Calculate unified shipping rates across Indonesian couriers",
          description:
            "Queries enabled shipping vendors (OpenResi -> RajaOngkir -> api.co.id -> Biteship; instant couriers auto-route to Biteship) and returns normalized IDR rates sorted cheapest first. Accepts 6-digit district_code, 5-digit postal_code, free-text Indonesian address (query), structured {village, district, regency}, or coordinates.",
          security: [{ ApiKeyAuth: [] }],
          parameters: [
            {
              name: "x-provider",
              in: "header",
              required: false,
              schema: {
                type: "string",
                enum: ["openresi", "rajaongkir", "biteship", "apicoid"],
              },
              description: "Optional explicit vendor override header.",
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RateRequest" },
                example: {
                  origin: { district_code: "330211" },
                  destination: { district_code: "317407" },
                  weight_grams: 1000,
                  couriers: ["jne", "sicepat", "jnt"],
                },
                examples: {
                  by_dusun_desa_no_postal: {
                    summary: "Dusun / Desa / Kecamatan without postal code",
                    value: {
                      origin: {
                        query: "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas",
                      },
                      destination: {
                        village: "Bangka",
                        district: "Mampang Prapatan",
                      },
                      weight_grams: 1000,
                    },
                  },
                  by_district_code: {
                    summary: "Exact 6-digit Kemendagri district_code",
                    value: {
                      origin: { district_code: "330211" },
                      destination: { district_code: "317407" },
                      weight_grams: 1200,
                      couriers: ["jne", "sicepat", "jnt"],
                    },
                  },
                  by_postal_code: {
                    summary: "5-digit Indonesian postal_code",
                    value: {
                      origin: { postal_code: "53192" },
                      destination: { postal_code: "12120" },
                      weight_grams: 1000,
                    },
                  },
                  instant_courier: {
                    summary: "Same-city Instant Courier (auto-routes to Biteship)",
                    value: {
                      origin: {
                        district_code: "317407",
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
                    },
                  },
                },
              },
            },
          },
          responses: {
            "200": {
              description: "Normalized shipping rates sorted cheapest first, with cache & failover telemetry.",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/UnifiedRatesResponse" },
                  example: SAMPLE_RATE_RESPONSE,
                },
              },
            },
            "400": {
              description: "Invalid payload or unresolvable location (VALIDATION_ERROR / LOCATION_NOT_FOUND / PROVIDER_DISABLED).",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
            "401": {
              description: "Missing or invalid x-api-key header (UNAUTHORIZED).",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
            "429": {
              description: "Client API key per-minute rate limit exceeded (RATE_LIMIT_EXCEEDED). Respect Retry-After header.",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
            "502": {
              description: "All eligible upstream vendors failed or returned empty rates (ALL_PROVIDERS_FAILED).",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
            "504": {
              description: "Upstream providers exceeded gateway 10s timeout budget (ALL_PROVIDERS_FAILED).",
              content: {
                "application/json": {
                  schema: { $ref: "#/components/schemas/ErrorResponse" },
                },
              },
            },
          },
        },
      },
      "/api/v1/locations/search": {
        get: {
          operationId: "searchLocations",
          summary:
            "Search 7,285 Indonesian districts, 83,762 villages (desa/kelurahan), & 11,604 postal codes",
          description:
            "Uses Turso FTS5 full-text search across official Kepmendagri 2025 districts and villages. Returns 6-digit district_code, postal_codes, and matched_village when matching at village level.",
          security: [{ ApiKeyAuth: [] }],
          parameters: [
            {
              name: "q",
              in: "query",
              required: true,
              schema: { type: "string", minLength: 2 },
              example: "Pasinggangan",
              description:
                "District name, desa/kelurahan name, 6-digit district code, or 5-digit postal code (min 2 chars).",
            },
            {
              name: "limit",
              in: "query",
              required: false,
              schema: { type: "integer", default: 15, minimum: 1, maximum: 50 },
              example: 10,
              description: "Maximum number of results to return (1–50).",
            },
          ],
          responses: {
            "200": {
              description:
                "List of matching Kemendagri 6-digit districts & desa/kelurahan with postal codes.",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      success: { type: "boolean" },
                      count: { type: "integer" },
                      data: {
                        type: "array",
                        items: { $ref: "#/components/schemas/LocationSearchItem" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/v1/locations/provinces": {
        get: {
          operationId: "listProvinces",
          summary: "List all 38 Indonesian provinces (Kepmendagri 2025)",
          security: [{ ApiKeyAuth: [] }],
          responses: { "200": { description: "List of provinces" } },
        },
      },
      "/api/v1/locations/regencies": {
        get: {
          operationId: "listRegencies",
          summary: "List regencies/cities optionally filtered by province_code",
          security: [{ ApiKeyAuth: [] }],
          parameters: [
            {
              name: "province_code",
              in: "query",
              required: false,
              schema: { type: "string" },
              example: "33",
              description: "2-digit Kemendagri province code (e.g. 33 for Jawa Tengah).",
            },
          ],
          responses: { "200": { description: "List of regencies/cities" } },
        },
      },
      "/api/v1/locations/districts": {
        get: {
          operationId: "listDistricts",
          summary: "List districts (kecamatan) optionally filtered by regency_code",
          security: [{ ApiKeyAuth: [] }],
          parameters: [
            {
              name: "regency_code",
              in: "query",
              required: false,
              schema: { type: "string" },
              example: "3302",
              description: "4-digit Kemendagri regency code (e.g. 3302 for Kab. Banyumas). When omitted, results are paginated (default limit=100, max=500).",
            },
            {
              name: "limit",
              in: "query",
              required: false,
              schema: { type: "integer", minimum: 1, maximum: 500, default: 100 },
              description: "Max number of districts returned when paginating (1-500, default 100 when regency_code is omitted).",
            },
            {
              name: "offset",
              in: "query",
              required: false,
              schema: { type: "integer", minimum: 0, default: 0 },
              description: "Pagination offset (default 0).",
            },
          ],
          responses: { "200": { description: "List of districts with postal codes" } },
        },
      },
      "/api/v1/couriers": {
        get: {
          operationId: "listCouriers",
          summary: "List supported canonical couriers and vendor capability matrix",
          description:
            "Public endpoint returning all supported courier codes and which upstream providers support each courier.",
          responses: {
            "200": {
              description: "Courier catalog",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      success: { type: "boolean" },
                      count: { type: "integer" },
                      data: {
                        type: "array",
                        items: { $ref: "#/components/schemas/CourierCatalogItem" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/api/v1/health": {
        get: {
          operationId: "getGatewayHealth",
          summary: "Gateway health, runtime mode, & vendor key pool summary",
          description:
            "Public health check reporting Turso DB status, Upstash Redis L1 status, active vendor mode, and per-provider active/cooldown/invalid key counts.",
          responses: { "200": { description: "Healthy status & backend metadata" } },
        },
      },
    },
  };
}

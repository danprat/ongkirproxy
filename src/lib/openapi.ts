export function buildOpenApiSpec(serverUrl = "") {
  return {
    openapi: "3.1.0",
    info: {
      title: "OngkirProxy — Multi-Vendor Indonesia Shipping Rates API",
      version: "1.0.0",
      description:
        "Unified shipping rate proxy API normalizing OpenResi (optional Priority #1 free external HTTP adapter), RajaOngkir (Komerce V2), Biteship V1, and api.co.id V2 with 2-level failover (multi-API key pool rotation + circuit breaker + inter-vendor failover), Kemendagri canonical location resolution, and Turso + Upstash Redis smart caching.",
    },
    servers: [
      {
        url: serverUrl || "/",
        description: "Current Deployment",
      },
    ],
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: "apiKey",
          in: "header",
          name: "x-api-key",
          description: "Client API key generated in the OngkirProxy Admin Console (e.g. ongkir_live_...)",
        },
      },
      schemas: {
        LocationPoint: {
          type: "object",
          properties: {
            district_code: {
              type: "string",
              pattern: "^\\d{6}$",
              example: "317407",
              description: "6-digit Kemendagri district code",
            },
            postal_code: {
              type: "string",
              pattern: "^\\d{5}$",
              example: "12110",
              description: "5-digit Indonesian postal code",
            },
            query: {
              type: "string",
              example: "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas",
              description: "Free-text Indonesian address (dusun/desa/kecamatan, no postal code required)",
            },
            village: {
              type: "string",
              example: "Pasinggangan",
              description: "Desa / Kelurahan name",
            },
            district: {
              type: "string",
              example: "Banyumas",
              description: "Kecamatan name",
            },
            regency: {
              type: "string",
              example: "Banyumas",
              description: "Kota / Kabupaten name",
            },
            province: {
              type: "string",
              example: "Jawa Tengah",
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
            weight_grams: { type: "integer", minimum: 1, maximum: 500000, example: 1200 },
            couriers: {
              type: "array",
              items: { type: "string" },
              example: ["jne", "sicepat", "jnt"],
            },
            service_types: {
              type: "array",
              items: {
                type: "string",
                enum: ["regular", "express", "economy", "cargo", "sameday", "instant", "other"],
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
              description: "Optional explicit vendor override (also accepted via x-provider header)",
            },
            allow_fallback: { type: "boolean", default: false },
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
            service_name: { type: "string", example: "REG" },
            service_type: { type: "string", example: "regular" },
            description: { type: "string", example: "Layanan Reguler" },
            price: { type: "integer", example: 15000 },
            currency: { type: "string", example: "IDR" },
            etd: {
              type: "object",
              properties: {
                min_days: { type: "integer", nullable: true, example: 1 },
                max_days: { type: "integer", nullable: true, example: 2 },
                min_hours: { type: "integer", nullable: true },
                max_hours: { type: "integer", nullable: true },
                unit: { type: "string", enum: ["days", "hours", "unknown"] },
                label: { type: "string", example: "1-2 hari" },
              },
            },
            cod_available: { type: "boolean" },
            insurance_available: { type: "boolean" },
            insurance_fee: { type: "integer", nullable: true },
          },
        },
      },
    },
    paths: {
      "/api/v1/rates": {
        post: {
          summary: "Calculate unified shipping rates",
          description:
            "Queries enabled shipping vendors using 2-level failover (key rotation within vendor + automatic vendor failover) and returns normalized IDR rates.",
          security: [{ ApiKeyAuth: [] }],
          parameters: [
            {
              name: "x-provider",
              in: "header",
              required: false,
              schema: { type: "string", enum: ["openresi", "rajaongkir", "biteship", "apicoid"] },
              description: "Optional vendor override header",
            },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/RateRequest" },
                example: {
                  origin: { district_code: "317405" },
                  destination: { district_code: "327301" },
                  weight_grams: 1000,
                  couriers: ["jne", "sicepat", "jnt"],
                },
              },
            },
          },
          responses: {
            "200": {
              description: "Normalized shipping rates with failover & cache metadata",
            },
            "400": { description: "Invalid payload or unknown location" },
            "401": { description: "Missing or invalid x-api-key" },
            "429": { description: "Client API key per-minute rate limit exceeded" },
            "502": { description: "All upstream providers failed" },
          },
        },
      },
      "/api/v1/locations/search": {
        get: {
          summary: "Search canonical Indonesian districts & postal codes",
          security: [{ ApiKeyAuth: [] }],
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string", minLength: 2 }, example: "kebayoran" },
            { name: "limit", in: "query", required: false, schema: { type: "integer", default: 15, maximum: 50 } },
          ],
          responses: {
            "200": { description: "Matching Kemendagri 6-digit districts with postal codes" },
          },
        },
      },
      "/api/v1/locations/provinces": {
        get: {
          summary: "List Indonesian provinces",
          security: [{ ApiKeyAuth: [] }],
          responses: { "200": { description: "List of provinces" } },
        },
      },
      "/api/v1/locations/regencies": {
        get: {
          summary: "List regencies/cities by province_code",
          security: [{ ApiKeyAuth: [] }],
          parameters: [
            { name: "province_code", in: "query", required: false, schema: { type: "string" }, example: "31" },
          ],
          responses: { "200": { description: "List of regencies/cities" } },
        },
      },
      "/api/v1/locations/districts": {
        get: {
          summary: "List districts by regency_code",
          security: [{ ApiKeyAuth: [] }],
          parameters: [
            { name: "regency_code", in: "query", required: false, schema: { type: "string" }, example: "3174" },
          ],
          responses: { "200": { description: "List of districts" } },
        },
      },
      "/api/v1/couriers": {
        get: {
          summary: "List supported canonical couriers and vendor capability matrix",
          responses: { "200": { description: "Courier catalog" } },
        },
      },
      "/api/v1/health": {
        get: {
          summary: "Gateway health & vendor key pool summary",
          responses: { "200": { description: "Healthy status & backend metadata" } },
        },
      },
    },
  };
}

import { SAMPLE_RATE_RESPONSE } from "./openapi";

export function resolveRequestOrigin(headersList: {
  get(name: string): string | null;
}): string {
  const rawHost =
    headersList.get("x-forwarded-host") ?? headersList.get("host") ?? "";
  const host = rawHost.split(",")[0].trim();
  if (!host) {
    return "https://ongkirproxy.vercel.app";
  }
  const rawProto = headersList.get("x-forwarded-proto")?.split(",")[0].trim();
  const isLocal =
    host.startsWith("localhost") ||
    host.startsWith("127.0.0.1") ||
    host.startsWith("192.168.");
  const proto = rawProto || (isLocal ? "http" : "https");
  return `${proto}://${host}`;
}

export const LOCATION_INPUT_MODES = [
  {
    id: "district_code",
    title: "1. Kemendagri 6-digit District Code",
    badge: "Fastest & Exact",
    whenToUse: "Recommended when you resolved via /api/v1/locations/search or your DB.",
    example: `{ "district_code": "330211" }`,
  },
  {
    id: "query",
    title: "2. Free-Text Address (Dusun / Desa / Kec)",
    badge: "No Postal Code Needed",
    whenToUse:
      "Ideal for AI agents or checkout forms where customers type dusun, RT/RW, desa, and kecamatan.",
    example: `{ "query": "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas" }`,
  },
  {
    id: "structured",
    title: "3. Structured Village & District",
    badge: "No Postal Code Needed",
    whenToUse: "Pass structured Indonesian address fields cleanly.",
    example: `{ "village": "Bangka", "district": "Mampang Prapatan", "regency": "Jakarta Selatan" }`,
  },
  {
    id: "postal_code",
    title: "4. Indonesian 5-digit Postal Code",
    badge: "11,604+ Postal Mappings",
    whenToUse: "Maps automatically to Kemendagri district (plus fallback passthrough).",
    example: `{ "postal_code": "53192" }`,
  },
  {
    id: "coordinates",
    title: "5. Latitude & Longitude",
    badge: "Instant Couriers",
    whenToUse: "Best alongside district_code for GoSend / GrabExpress / Lalamove.",
    example: `{ "district_code": "317407", "latitude": -6.2441, "longitude": 106.7995 }`,
  },
];

export const ERROR_REFERENCE = [
  {
    status: 400,
    code: "LOCATION_NOT_FOUND",
    cause: "Origin or destination could not match any Indonesian district, village, or postal code.",
    agentAction:
      "Call GET /api/v1/locations/search?q=<kecamatan or desa>, pick district_code, then retry POST /api/v1/rates.",
  },
  {
    status: 400,
    code: "VALIDATION_ERROR",
    cause: "Malformed JSON body, missing weight_grams, invalid 6-digit district_code, or invalid 5-digit postal_code.",
    agentAction:
      "Fix request payload schema (ensure weight_grams is integer 1..500000 and origin/destination use valid LocationPoint keys).",
  },
  {
    status: 401,
    code: "UNAUTHORIZED",
    cause: "Missing or revoked x-api-key header.",
    agentAction: "Verify x-api-key header matches an active Client API Key from /admin.",
  },
  {
    status: 429,
    code: "RATE_LIMIT_EXCEEDED",
    cause: "Client API key exceeded per-minute request limit.",
    agentAction:
      "Wait according to Retry-After / X-RateLimit-Reset header (up to 60s), do not burst-retry immediately.",
  },
  {
    status: 502,
    code: "ALL_PROVIDERS_FAILED",
    cause: "All eligible upstream vendors errored, hit quota, or returned 0 matching services.",
    agentAction:
      "Inspect error.fallback_chain to see why each vendor failed; try omitting overly strict couriers/service_types filters or set allow_fallback=true.",
  },
  {
    status: 503,
    code: "NO_ELIGIBLE_PROVIDERS",
    cause: "Requested courier capability (e.g. instant couriers) has no enabled supporting vendor.",
    agentAction:
      "Check GET /api/v1/couriers and GET /api/v1/health; switch to regular couriers or enable Biteship for instant couriers.",
  },
  {
    status: 504,
    code: "ALL_PROVIDERS_FAILED (Timeout)",
    cause: "Upstream vendors exceeded gateway 10,000ms budget.",
    agentAction: "Retry once after brief backoff or omit bypass_cache so L1/L2 cache serves instantly.",
  },
];

export const AI_TOOL_DEFINITIONS = [
  {
    type: "function",
    function: {
      name: "calculate_shipping_rates",
      description:
        "Calculate Indonesian domestic shipping rates across JNE, J&T, SiCepat, AnterAja, ID Express, Lion Parcel, POS, TIKI, Wahana, GoSend, and GrabExpress. Returns prices in IDR sorted cheapest first. Accepts 6-digit district_code, 5-digit postal_code, or natural dusun/desa/kecamatan address strings without needing a postal code.",
      parameters: {
        type: "object",
        required: ["origin", "destination", "weight_grams"],
        properties: {
          origin: {
            type: "object",
            description:
              "Sender location. Provide district_code (6-digit), postal_code (5-digit), query (free-text e.g. 'Desa Pasinggangan, Kec. Banyumas'), or structured village/district.",
            properties: {
              district_code: { type: "string", pattern: "^\\d{6}$" },
              postal_code: { type: "string", pattern: "^\\d{5}$" },
              query: { type: "string" },
              village: { type: "string" },
              district: { type: "string" },
              regency: { type: "string" },
            },
          },
          destination: {
            type: "object",
            description:
              "Receiver location. Provide district_code, postal_code, query, or village/district.",
            properties: {
              district_code: { type: "string", pattern: "^\\d{6}$" },
              postal_code: { type: "string", pattern: "^\\d{5}$" },
              query: { type: "string" },
              village: { type: "string" },
              district: { type: "string" },
              regency: { type: "string" },
            },
          },
          weight_grams: {
            type: "integer",
            minimum: 1,
            maximum: 500000,
            description: "Total package weight in grams (1000 = 1kg).",
          },
          couriers: {
            type: "array",
            items: { type: "string" },
            description:
              "Optional courier filter e.g. ['jne','sicepat','jnt']. Omit to get all available couriers.",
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
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_indonesia_locations",
      description:
        "Search 7,285 Indonesian kecamatan (districts), 83,762 desa/kelurahan (villages), and 11,604 postal codes using full-text search to obtain exact 6-digit Kemendagri district_code values.",
      parameters: {
        type: "object",
        required: ["q"],
        properties: {
          q: {
            type: "string",
            minLength: 2,
            description:
              "Search term: village/desa name, district/kecamatan name, city, or 5-digit postal code.",
          },
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            default: 10,
          },
        },
      },
    },
  },
];

export function buildLlmsTxt(origin: string): string {
  const base = origin.replace(/\/+$/, "");
  return `# OngkirProxy

> Multi-vendor Indonesian shipping rate & location gateway normalizing OpenResi (Priority #1 free tier), RajaOngkir Komerce V2, api.co.id V2, and Biteship V1 into one canonical JSON schema, backed by Turso (Kepmendagri 2025: 38 provinces, 514 regencies, 7,285 districts, 83,762 villages/desa, 11,604 postal codes) and Upstash Redis caching.

## Machine-Readable Documentation
- [Full API & AI Integration Guide (Markdown)](${base}/llms-full.txt): Complete schemas, cURL/TS/Python snippets, error recovery rules, and tool definitions
- [OpenAPI 3.1.0 Specification (JSON)](${base}/api/openapi.json): Full machine-readable REST contract with operationId & examples
- [Human Interactive Reference](${base}/docs): Browser reference page

## Authentication
- Header: \`x-api-key: <your_client_key>\` (or \`Authorization: Bearer <your_client_key>\`)
- Rate limit headers returned on every response: \`X-RateLimit-Limit\`, \`X-RateLimit-Remaining\`, \`X-RateLimit-Reset\`
- Local / Sandbox demo key: \`ongkir_test_demo_key_12345\` (create production keys in \`/admin\`)

## Endpoints
- \`POST ${base}/api/v1/rates\` — Calculate shipping rates (auto failover + Upstash L1 / Turso L2 smart cache)
- \`GET ${base}/api/v1/locations/search?q=<query>&limit=15\` — FTS5 search across 7,285 kecamatan & 83,762 desa/kelurahan
- \`GET ${base}/api/v1/locations/provinces\` — List 38 provinces
- \`GET ${base}/api/v1/locations/regencies?province_code=33\` — List kota/kabupaten
- \`GET ${base}/api/v1/locations/districts?regency_code=3302\` — List kecamatan + postal codes
- \`GET ${base}/api/v1/couriers\` — Public courier & provider capability matrix
- \`GET ${base}/api/v1/health\` — Public health, DB/cache status, & vendor key pool summary

## Flexible Location Input (No Postal Code Required)
1. \`{ "district_code": "330211" }\` — Exact 6-digit Kemendagri code (recommended)
2. \`{ "query": "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas" }\` — Free-text Indonesian address (dusun/RT/RW stripped automatically; desa resolves to kecamatan + postal code)
3. \`{ "village": "Bangka", "district": "Mampang Prapatan" }\` — Structured desa + kecamatan
4. \`{ "postal_code": "53192" }\` — 5-digit Indonesian postal code
5. \`{ "district_code": "317407", "latitude": -6.2441, "longitude": 106.7995 }\` — Coordinates for GoSend/Grab/Lalamove
`;
}

export function buildLlmsFullMarkdown(origin: string): string {
  const base = origin.replace(/\/+$/, "");

  return `# OngkirProxy API — Complete Agent & Developer Reference

**Base URL:** \`${base}\`  
**OpenAPI 3.1.0 Spec:** \`${base}/api/openapi.json\`  
**Compact Index:** \`${base}/llms.txt\`

OngkirProxy is a unified Indonesian domestic shipping cost proxy. A single \`POST /api/v1/rates\` call automatically:
1. Resolves sender and receiver addresses across **7,285 Kepmendagri 2025 kecamatan**, **83,762 desa/kelurahan**, and **11,604 postal code entries** in Turso FTS5 (even if the user only provides a dusun/desa/kecamatan without a postal code).
2. Checks **L1 Upstash Redis** (24h TTL for regular/cargo, 60s for instant) and **L2 Turso Cache** (7d TTL) using **weight bucketing** (\`<=1000g -> 1000g\`, \`>1000g\` rounded up to 1kg) and **unfiltered courier storage** so one upstream call serves all subsequent courier/service filter queries in milliseconds.
3. Calls Priority #1 **OpenResi** (free tier; automatic origin hub mapping e.g. Kab. Banyumas -> Purwokerto; strips hardcoded Ninja estimate; enforces Smart Threshold >= 3 couriers and Circuit Breaker), failing over automatically across **RajaOngkir (Komerce V2)**, **api.co.id V2**, and **Biteship V1** on rate limits, timeouts, or missing couriers.
4. Returns normalized IDR prices sorted cheapest first (\`data.rates[0]\` is always cheapest).

---

## 1. Authentication & Rate Limiting

All \`/api/v1/rates\` and \`/api/v1/locations/*\` requests require a Client API key:

- \`x-api-key: <your_client_key>\` (or \`Authorization: Bearer <your_client_key>\`)
- \`/api/v1/health\` and \`/api/v1/couriers\` are public (no auth header required).
- Demo / starter key: \`ongkir_test_demo_key_12345\` (for production traffic, generate dedicated keys in \`${base}/admin\`).

Rate limit headers on authenticated endpoints:
- \`X-RateLimit-Limit\`: Max requests/minute for this key
- \`X-RateLimit-Remaining\`: Remaining requests in current 60s window
- \`X-RateLimit-Reset\`: Unix epoch timestamp when window resets

---

## 2. Five Ways to Specify \`origin\` and \`destination\`

You do **NOT** need to call \`/locations/search\` first if you pass \`query\`, \`village\`, \`district\`, or \`postal_code\`:

${LOCATION_INPUT_MODES.map(
  (m) => `### ${m.title} (${m.badge})
- **Use when:** ${m.whenToUse}
\`\`\`json
${m.example}
\`\`\``
).join("\n\n")}

**AI Agent Rule of Thumb:**
- If you already know the **6-digit Kemendagri code**, pass \`{ "district_code": "330211" }\`.
- If the user gave free text like *"Kirim dari Dusun Kalisube Desa Pasinggangan Kec Banyumas ke Kemang Jaksel"*, pass \`{ "query": "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas" }\` directly — OngkirProxy automatically strips \`Dusun/RT/RW/Jl\`, resolves \`Desa Pasinggangan\` → \`Kec. Banyumas (330211)\`, and attaches postal \`53192\`.
- If an address is ambiguous or \`LOCATION_NOT_FOUND\` is returned, call \`GET /api/v1/locations/search?q=<name>\` to disambiguate and retry with \`district_code\`.

---

## 3. Core Endpoints

### \`POST ${base}/api/v1/rates\`
Calculate normalized shipping rates sorted ascending by \`price\` (IDR).

**Headers:**
- \`Content-Type: application/json\`
- \`x-api-key: <client_key>\`
- \`x-provider\` *(optional)*: \`"openresi" | "rajaongkir" | "biteship" | "apicoid"\`

**Request Body Schema (TypeScript):**
\`\`\`ts
interface RateRequest {
  origin: LocationPoint;
  destination: LocationPoint;
  weight_grams: number;          // integer 1..500000
  couriers?: string[];           // optional e.g. ["jne","sicepat","jnt"]; omit for all regular+cargo
  service_types?: Array<"regular" | "express" | "economy" | "cargo" | "sameday" | "instant" | "other">;
  item_value?: number;           // default 100000
  dimensions?: { length_cm: number; width_cm: number; height_cm: number };
  insurance?: boolean;           // default false
  provider?: "openresi" | "rajaongkir" | "biteship" | "apicoid";
  allow_fallback?: boolean;      // default false when provider override is set
  bypass_cache?: boolean;        // default false
  include_raw?: boolean;         // default false
}
\`\`\`

\`couriers\` filters the returned courier rates. For JNE only, send \`couriers: ["jne"]\`.
\`provider\` selects one upstream vendor API (\`openresi\`, \`rajaongkir\`, \`biteship\`, or \`apicoid\`).
If \`provider\` is omitted, the proxy selects vendors automatically and can fail over between them.

**Quickstart — cURL (Dusun/Desa without postal code):**
\`\`\`bash
curl -X POST "${base}/api/v1/rates" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ongkir_test_demo_key_12345" \\
  -d '{
    "origin": { "query": "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas" },
    "destination": { "village": "Bangka", "district": "Mampang Prapatan" },
    "weight_grams": 1000
  }'
\`\`\`

**Quickstart — TypeScript:**
\`\`\`ts
const res = await fetch("${base}/api/v1/rates", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": process.env.ONGKIR_PROXY_API_KEY!,
  },
  body: JSON.stringify({
    origin: { district_code: "330211" },
    destination: { district_code: "317407" },
    weight_grams: 1200,
    couriers: ["jne", "sicepat", "jnt"],
  }),
});
const json = await res.json();
// Cheapest rate is always json.data.rates[0]
\`\`\`

**Quickstart — Python:**
\`\`\`python
import os, requests

res = requests.post(
    "${base}/api/v1/rates",
    headers={"x-api-key": os.environ["ONGKIR_PROXY_API_KEY"]},
    json={
        "origin": {"query": "Desa Pasinggangan, Kec. Banyumas"},
        "destination": {"district_code": "317407"},
        "weight_grams": 1000,
    },
    timeout=15,
)
data = res.json()
print(data["data"]["rates"][0])
\`\`\`

**Sample \`200 OK\` Response:**
\`\`\`json
${JSON.stringify(SAMPLE_RATE_RESPONSE, null, 2)}
\`\`\`

---

### \`GET ${base}/api/v1/locations/search?q=<query>&limit=15\`
Full-text search (Turso FTS5) across **7,285 kecamatan**, **83,762 desa/kelurahan**, and **11,604 postal codes**.
- \`q\` (required, min 2 chars): kecamatan name, desa name, 6-digit \`district_code\`, or 5-digit \`postal_code\`.
- \`limit\` (optional, default 15, max 50).

### \`GET ${base}/api/v1/locations/provinces\`
List all 38 Indonesian provinces.

### \`GET ${base}/api/v1/locations/regencies?province_code=33\`
List regencies/cities (\`4-digit code\`), optionally filtered by 2-digit \`province_code\`.

### \`GET ${base}/api/v1/locations/districts?regency_code=3302\`
List districts (\`6-digit code\`) + \`postal_codes[]\`, optionally filtered by 4-digit \`regency_code\`.

### \`GET ${base}/api/v1/couriers\` *(Public)*
Returns canonical courier codes (\`jne\`, \`jnt\`, \`sicepat\`, \`anteraja\`, \`idexpress\`, \`lion\`, \`pos\`, \`tiki\`, \`wahana\`, \`sap\`, \`paxel\`, \`jntcargo\`, \`rex\`, \`gosend\`, \`grab\`, \`lalamove\`, \`ninja\`) and provider support matrix.

### \`GET ${base}/api/v1/health\` *(Public)*
Returns DB backend (\`turso\`), cache backend (\`upstash\`), active vendor mode, and per-provider active/cooldown/invalid key counts.

---

## 4. Error Codes & AI Agent Recovery Matrix

| HTTP | \`error.code\` | Cause | Recommended Agent Recovery |
|---|---|---|---|
${ERROR_REFERENCE.map(
  (e) => `| ${e.status} | \`${e.code}\` | ${e.cause} | ${e.agentAction} |`
).join("\n")}

---

## 5. AI Function Calling / MCP Tool Schemas (JSON)

\`\`\`json
${JSON.stringify(AI_TOOL_DEFINITIONS, null, 2)}
\`\`\`
`;
}

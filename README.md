# OngkirProxy — Multi-Vendor Indonesia Shipping Rate Proxy

A Vercel-ready **Next.js (App Router, TypeScript)** fullstack proxy gateway powered by **Turso (libSQL + FTS5)** and **Upstash Redis (Pipeline)**, unifying Indonesian shipping rate calculations across:

- **RajaOngkir (Komerce V2)** (`rajaongkir.komerce.id/api/v1`)
- **Biteship V1** (`api.biteship.com/v1`)
- **api.co.id V2** (`use.api.co.id/courier/v2/rates`)

## Architecture & Cost-Optimization Highlights

- **Turso (libSQL + SQLite FTS5)**: Zero auto-pause, lightweight serverless HTTP driver, stores encrypted vendor keys, client keys, ~7,200 Kemendagri districts (`districts_fts`), lazy vendor location mappings, request logs, and **L2 Persistent Rate Cache (7 days)**. Locally uses `file:.local-data/ongkir.db` with 100% identical SQL + FTS5 semantics.
- **Upstash Redis Pipeline (L1 Hot Cache)**: Single-round-trip `INCR` + `EXPIRE` + `GET` pipeline for client rate limiting, client auth cache (5 min), **L1 Unfiltered Rate Cache (24h regular / 60s instant)**, key cooldowns, and brute-force login protection.
- **Balanced Smart Cache (80–95% Vendor API Cost Reduction)**:
  1. **Unfiltered Route Cache + Proxy Filter**: Fetches all default couriers once on miss, caches unfiltered rates in L1+L2, and applies `couriers` / `service_types` filters in proxy memory.
  2. **Weight Bucketing**: Normalizes `<= 1000g` to `1kg` and `> 1000g` per `WEIGHT_BUCKET_MODE` (`1kg` | `500g` | `exact`). Ignores `item_value` from cache key unless `insurance: true`.
  3. **In-Flight Request Coalescing (Singleflight)**: Concurrent requests for the same route share 1 upstream call.
  4. **O(1) Cache Epoch Purge**: One-click **Purge Rate Cache** button in `/admin` (`POST /api/admin/cache/purge`).
- **2-Level Failover Engine**: Intra-vendor encrypted (`AES-256-GCM`) key rotation (`round_robin`, `priority`, `least_used`) + automatic inter-vendor priority failover + capability routing for instant couriers (`gosend`, `grab`, `lalamove`) straight to Biteship.
- **Pinned to Singapore (`sin1`)** in [vercel.json](file:///Users/danypratmanto/Documents/PROJEK-VIBE-CODE/API-ONGKIR/vercel.json) so Vercel, Turso, Upstash, and Indonesian shipping APIs share a single Southeast Asia hop.

---

## Quickstart (Local Mode via libSQL File)

```bash
npm install
npm run dev
```

- **Landing**: `http://localhost:3000`
- **API Docs**: `http://localhost:3000/docs`
- **Admin Console**: `http://localhost:3000/admin` (`admin@ongkirproxy.local` / `admin123456`)
- **Demo Client API Key**: `ongkir_test_demo_key_12345`

### Verification Commands

```bash
npx tsc --noEmit     # TypeScript typecheck
npm run lint         # ESLint check
npm test             # Vitest unit & smart-cache suites
npm run build        # Production Next.js build
npm run test:e2e     # Full-stack mock E2E against libSQL file
npm run test:live    # Live vendor + smart cache E2E (uses api.co.id.txt)
```

---

## Production Deploy on Vercel (`sin1`) + Turso + Upstash

1. **Create a Turso Database (Singapore `sin`)**:
   ```bash
   turso db create ongkir-proxy --location sin
   turso db show ongkir-proxy --url
   turso db tokens create ongkir-proxy
   ```
   *(Schema auto-initializes on first request, or apply `db/turso-schema.sql` directly via `turso db shell`.)*
2. **Seed Indonesian Locations into Turso**:
   ```bash
   # Starter (major cities + all 27 Banyumas districts)
   TURSO_DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." npm run seed:locations -- --mode=starter

   # Full Indonesia (~7,200 Kemendagri districts + FTS5 index)
   TURSO_DATABASE_URL="libsql://..." TURSO_AUTH_TOKEN="..." npm run seed:locations -- --mode=full
   ```
3. **Create an Upstash Redis Database (Singapore `ap-southeast-1`)** and copy `UPSTASH_REDIS_REST_URL` & `UPSTASH_REDIS_REST_TOKEN`.
4. **Configure Vercel Environment Variables** (see [.env.example](file:///Users/danypratmanto/Documents/PROJEK-VIBE-CODE/API-ONGKIR/.env.example)):
   - `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`
   - `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
   - `APP_ENCRYPTION_KEY` (64-char hex), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`
   - `VENDOR_MODE=live`, `WEIGHT_BUCKET_MODE=1kg`
5. **Add Vendor Keys** in `/admin` → **Vendor Key Pool** (encrypted with `AES-256-GCM` before storage).

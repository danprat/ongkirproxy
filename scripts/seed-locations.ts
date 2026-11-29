/**
 * Seed Indonesian Kemendagri 6-digit administrative regions into Turso / local libSQL.
 *
 * Usage:
 *   npm run seed:locations -- --mode=starter   (seeds starter dataset including Banyumas)
 *   npm run seed:locations -- --mode=full      (fetches all ~7,200 Kemendagri districts)
 */
import dns from "node:dns";
import {
  SEED_DISTRICTS,
  SEED_PROVINCES,
  SEED_REGENCIES,
} from "../src/data/indonesia-locations-seed";
import { TursoRepository } from "../src/lib/storage";
import type { District, Province, Regency } from "../src/lib/types/domain";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed fetching ${url}: ${res.status} ${res.statusText}`);
  }
  return (await res.json()) as T;
}

async function seedStarter(repo: TursoRepository) {
  const provinceMap = new Map(SEED_PROVINCES.map((p) => [p.code, p.name]));
  const regencyMap = new Map(SEED_REGENCIES.map((r) => [r.code, r.name]));

  const districts: District[] = SEED_DISTRICTS.map((d) => {
    const regencyName = regencyMap.get(d.regency_code) ?? "";
    const provinceName = provinceMap.get(d.province_code) ?? "";
    return {
      code: d.code,
      regency_code: d.regency_code,
      province_code: d.province_code,
      name: d.name,
      regency_name: regencyName,
      province_name: provinceName,
      postal_codes: d.postal_codes,
      latitude: d.latitude,
      longitude: d.longitude,
      search_text: `${d.name} ${regencyName} ${provinceName} ${d.code} ${d.postal_codes.join(" ")}`.toLowerCase(),
    };
  });

  console.log(
    `Upserting ${SEED_PROVINCES.length} provinces, ${SEED_REGENCIES.length} regencies, ${districts.length} districts into Turso...`
  );
  await repo.upsertLocationsBatch({
    provinces: SEED_PROVINCES,
    regencies: SEED_REGENCIES,
    districts,
  });
}

async function seedFull(repo: TursoRepository) {
  const baseUrl = "https://emsifa.github.io/api-wilayah-indonesia/api";
  console.log("Fetching provinces from api-wilayah-indonesia...");
  const rawProvinces = await fetchJson<Array<{ id: string; name: string }>>(
    `${baseUrl}/provinces.json`
  );
  const provinces: Province[] = rawProvinces.map((p) => ({
    code: p.id,
    name: p.name,
  }));
  const provinceMap = new Map(provinces.map((p) => [p.code, p.name]));
  const starterMap = new Map(SEED_DISTRICTS.map((d) => [d.code, d]));

  const regencies: Regency[] = [];
  const districts: District[] = [];

  for (const prov of provinces) {
    const rawRegencies = await fetchJson<
      Array<{ id: string; province_id: string; name: string }>
    >(`${baseUrl}/regencies/${prov.code}.json`);

    for (const r of rawRegencies) {
      regencies.push({
        code: r.id,
        province_code: prov.code,
        name: r.name,
        type: r.name.startsWith("KOTA") ? "kota" : "kabupaten",
      });

      const rawDistricts = await fetchJson<
        Array<{ id: string; regency_id: string; name: string }>
      >(`${baseUrl}/districts/${r.id}.json`);

      for (const d of rawDistricts) {
        // Normalize 7-digit emsifa ID (e.g. 3302110) -> official 6-digit Kemendagri code (330211)
        const code6 = d.id.length === 7 ? d.id.slice(0, 6) : d.id;
        const starter = starterMap.get(code6);
        const postalCodes = starter?.postal_codes ?? [];
        const provName = provinceMap.get(prov.code) ?? prov.name;

        districts.push({
          code: code6,
          regency_code: r.id,
          province_code: prov.code,
          name: starter?.name ?? d.name,
          regency_name: r.name,
          province_name: provName,
          postal_codes: postalCodes,
          latitude: starter?.latitude ?? null,
          longitude: starter?.longitude ?? null,
          search_text: `${starter?.name ?? d.name} ${r.name} ${provName} ${code6} ${postalCodes.join(" ")}`.toLowerCase(),
        });
      }
    }
    console.log(
      `Fetched ${prov.name} (${districts.length} districts accumulated)`
    );
  }

  console.log(
    `Upserting ${provinces.length} provinces, ${regencies.length} regencies, ${districts.length} districts into Turso FTS5...`
  );
  await repo.upsertLocationsBatch({ provinces, regencies, districts });
}

async function main() {
  const modeArg = process.argv.find((arg) => arg.startsWith("--mode="));
  const mode = modeArg ? modeArg.split("=")[1] : "starter";

  const repo = new TursoRepository();
  await repo.ensureInitialized();

  if (mode === "full") {
    await seedFull(repo);
  } else {
    await seedStarter(repo);
  }
  console.log(`Location seed (${repo.backendName}) completed successfully.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

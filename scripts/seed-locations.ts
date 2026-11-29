/**
 * Seed Indonesian Kemendagri administrative regions into Turso / local libSQL.
 *
 * Usage:
 *   npm run seed:locations -- --mode=starter   (seeds starter dataset including Banyumas)
 *   npm run seed:locations -- --mode=full      (fetches official Kepmendagri 2025: 38 prov, 514 reg, 7,285 kec, 83,762 desa/kel + postal codes)
 */
import dns from "node:dns";
import {
  SEED_DISTRICTS,
  SEED_PROVINCES,
  SEED_REGENCIES,
} from "../src/data/indonesia-locations-seed";
import { TursoRepository } from "../src/lib/storage";
import type {
  District,
  Province,
  Regency,
  Village,
} from "../src/lib/types/domain";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore
}

const WILAYAH_SQL_URL =
  "https://raw.githubusercontent.com/cahyadsn/wilayah/master/db/wilayah.sql";
const KODEPOS_SQL_URL =
  "https://raw.githubusercontent.com/cahyadsn/wilayah_kodepos/main/db/wilayah_kodepos.sql";

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed fetching ${url}: ${res.status} ${res.statusText}`);
  }
  return res.text();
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
  console.log(
    "Downloading official Kepmendagri 2025 wilayah.sql & wilayah_kodepos.sql..."
  );
  const [wilayahSql, kodeposSql] = await Promise.all([
    fetchText(WILAYAH_SQL_URL),
    fetchText(KODEPOS_SQL_URL),
  ]);

  // Build village_code_nodot -> postal_code map
  const villagePostalMap = new Map<string, string>();
  const kpRegex = /\('([0-9.]+)',\s*'([0-9]{5})'\)/g;
  for (const m of kodeposSql.matchAll(kpRegex)) {
    villagePostalMap.set(m[1].replace(/\./g, ""), m[2]);
  }
  console.log(`Parsed ${villagePostalMap.size} village postal codes.`);

  const provinces: Province[] = [];
  const regencies: Regency[] = [];
  const districtSeedRows: Array<{
    code: string;
    regency_code: string;
    province_code: string;
    name: string;
  }> = [];
  const villageSeedRows: Array<{
    code: string;
    district_code: string;
    name: string;
    postal_code: string | null;
  }> = [];
  const districtPostalAgg = new Map<string, Set<string>>();

  const wRegex = /\('([0-9.]+)','((?:[^']|'')*)'\)/g;
  for (const m of wilayahSql.matchAll(wRegex)) {
    const dotted = m[1];
    const name = m[2].replace(/''/g, "'").trim();
    const cleanCode = dotted.replace(/\./g, "");

    if (dotted.length === 2) {
      provinces.push({ code: cleanCode, name });
    } else if (dotted.length === 5) {
      const upper = name.toUpperCase();
      regencies.push({
        code: cleanCode,
        province_code: cleanCode.slice(0, 2),
        name,
        type: upper.startsWith("KOTA") ? "kota" : "kabupaten",
      });
    } else if (dotted.length === 8) {
      districtSeedRows.push({
        code: cleanCode,
        regency_code: cleanCode.slice(0, 4),
        province_code: cleanCode.slice(0, 2),
        name,
      });
    } else if (dotted.length === 13) {
      const distCode = cleanCode.slice(0, 6);
      const postal = villagePostalMap.get(cleanCode) ?? null;
      villageSeedRows.push({
        code: cleanCode,
        district_code: distCode,
        name,
        postal_code: postal,
      });
      if (postal) {
        let set = districtPostalAgg.get(distCode);
        if (!set) {
          set = new Set<string>();
          districtPostalAgg.set(distCode, set);
        }
        set.add(postal);
      }
    }
  }

  const provinceMap = new Map(provinces.map((p) => [p.code, p.name]));
  const regencyMap = new Map(regencies.map((r) => [r.code, r.name]));
  const starterMap = new Map(SEED_DISTRICTS.map((d) => [d.code, d]));

  const districts: District[] = districtSeedRows.map((d) => {
    const regName = regencyMap.get(d.regency_code) ?? "";
    const provName = provinceMap.get(d.province_code) ?? "";
    const starter = starterMap.get(d.code);
    const postalSet = new Set<string>(districtPostalAgg.get(d.code) ?? []);
    if (starter && d.name.toLowerCase() === starter.name.toLowerCase()) {
      for (const pc of starter.postal_codes) {
        postalSet.add(pc);
      }
    }
    const postalCodes = Array.from(postalSet);

    return {
      code: d.code,
      regency_code: d.regency_code,
      province_code: d.province_code,
      name: d.name,
      regency_name: regName,
      province_name: provName,
      postal_codes: postalCodes,
      latitude:
        starter && d.name.toLowerCase() === starter.name.toLowerCase()
          ? starter.latitude
          : null,
      longitude:
        starter && d.name.toLowerCase() === starter.name.toLowerCase()
          ? starter.longitude
          : null,
      search_text: `${d.name} ${regName} ${provName} ${d.code} ${postalCodes.join(" ")}`.toLowerCase(),
    };
  });

  const districtMap = new Map(districts.map((d) => [d.code, d]));
  const villages: Village[] = [];
  for (const v of villageSeedRows) {
    const dist = districtMap.get(v.district_code);
    if (!dist) continue;
    villages.push({
      code: v.code,
      district_code: v.district_code,
      name: v.name,
      district_name: dist.name,
      regency_name: dist.regency_name,
      province_name: dist.province_name,
      postal_code: v.postal_code ?? dist.postal_codes[0] ?? null,
    });
  }

  console.log(
    `Parsed official Kepmendagri 2025: ${provinces.length} provinces, ${regencies.length} regencies, ${districts.length} districts, ${villages.length} villages.`
  );
  console.log(`Syncing full dataset to ${repo.backendName} (FTS5 enabled)...`);

  await repo.upsertFullIndonesiaBulk({
    provinces,
    regencies,
    districts,
    villages,
  });

  // Clear potentially misaligned Kebayoran vendor mappings from starter seed
  for (const code of ["317405", "317407"]) {
    for (const p of ["rajaongkir", "biteship", "apicoid", "openresi"] as const) {
      await repo.deleteVendorLocationMapping(code, p).catch(() => undefined);
    }
  }
  await repo.bumpCacheEpoch().catch(() => undefined);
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

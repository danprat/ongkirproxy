/**
 * Refresh bundled Indonesian Kepmendagri 2025 region bundles (Vercel in-process store).
 *
 * Usage:
 *   npm run seed:locations
 */
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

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

async function main() {
  console.log(
    "Downloading official Kepmendagri 2025 wilayah.sql & wilayah_kodepos.sql..."
  );
  const [wilayahSql, kodeposSql] = await Promise.all([
    fetchText(WILAYAH_SQL_URL),
    fetchText(KODEPOS_SQL_URL),
  ]);

  const villagePostalMap = new Map<string, string>();
  const kpRegex = /\('([0-9.]+)',\s*'([0-9]{5})'\)/g;
  for (const m of kodeposSql.matchAll(kpRegex)) {
    villagePostalMap.set(m[1].replace(/\./g, ""), m[2]);
  }
  console.log(`Parsed ${villagePostalMap.size} village postal codes.`);

  const p: Array<[string, string]> = [];
  const r: Array<[string, string, string, 0 | 1]> = [];
  const distRows: Array<{
    code: string;
    regency_code: string;
    province_code: string;
    name: string;
  }> = [];
  const vilRows: Array<{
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
      p.push([cleanCode, name]);
    } else if (dotted.length === 5) {
      const upper = name.toUpperCase();
      r.push([cleanCode, cleanCode.slice(0, 2), name, upper.startsWith("KOTA") ? 1 : 0]);
    } else if (dotted.length === 8) {
      distRows.push({
        code: cleanCode,
        regency_code: cleanCode.slice(0, 4),
        province_code: cleanCode.slice(0, 2),
        name,
      });
    } else if (dotted.length === 13) {
      const distCode = cleanCode.slice(0, 6);
      const postal = villagePostalMap.get(cleanCode) ?? null;
      vilRows.push({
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

  p.sort((a, b) => a[0].localeCompare(b[0]));
  r.sort((a, b) => a[0].localeCompare(b[0]));
  distRows.sort((a, b) => a.code.localeCompare(b.code));
  vilRows.sort((a, b) => a.code.localeCompare(b.code));

  const d = distRows.map((row) => [
    row.code,
    row.regency_code,
    row.province_code,
    row.name,
    Array.from(districtPostalAgg.get(row.code) ?? []).join(","),
    null,
    null,
  ]);

  const jsonStr = JSON.stringify({ p, r, d });
  const distGz = zlib
    .gzipSync(Buffer.from(jsonStr, "utf8"), { level: 9 })
    .toString("base64");
  fs.writeFileSync(
    path.resolve(process.cwd(), "src/data/indonesia-locations-fallback.ts"),
    `// Auto-generated compact Kemendagri 2025 dataset (${p.length} provinces, ${r.length} regencies, ${d.length} districts).\n// Loaded lazily via dynamic import on Vercel with 0 TursoDB / Upstash usage.\nexport const LOCATIONS_FALLBACK_GZIP_B64 = "${distGz}";\n`,
    "utf8"
  );

  const distFallbackPostal = new Map<string, string>();
  for (const row of distRows) {
    const first = Array.from(districtPostalAgg.get(row.code) ?? [])[0];
    if (first) distFallbackPostal.set(row.code, first);
  }

  const tsvLines = vilRows.map((v) => {
    const suffix = v.code.startsWith(v.district_code)
      ? v.code.slice(v.district_code.length)
      : v.code;
    const cleanName = v.name.replace(/[\t\r\n]+/g, " ").trim();
    const postal = v.postal_code ?? distFallbackPostal.get(v.district_code) ?? "";
    return `${v.district_code}\t${suffix}\t${cleanName}\t${postal}`;
  });
  const vilGz = zlib
    .gzipSync(Buffer.from(tsvLines.join("\n"), "utf8"), { level: 9 })
    .toString("base64");
  fs.writeFileSync(
    path.resolve(process.cwd(), "src/data/indonesia-villages-fallback.ts"),
    `// Auto-generated compact Kemendagri 2025 villages dataset (${tsvLines.length} villages).\n// Loaded lazily via dynamic import only when village search runs (0 TursoDB / Upstash usage).\nexport const VILLAGES_FALLBACK_GZIP_B64 = "${vilGz}";\n`,
    "utf8"
  );

  console.log(
    `Updated Vercel location bundles: ${p.length} provinces, ${r.length} regencies, ${d.length} districts, ${tsvLines.length} villages.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

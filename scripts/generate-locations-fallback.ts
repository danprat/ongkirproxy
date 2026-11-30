import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createClient } from "@libsql/client";

function loadEnvLocal(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const out: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return out;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

async function main() {
  const envLocal = loadEnvLocal();
  const url = process.env.TURSO_DATABASE_URL || envLocal.TURSO_DATABASE_URL;
  const authToken =
    process.env.TURSO_AUTH_TOKEN || envLocal.TURSO_AUTH_TOKEN || undefined;

  if (!url) {
    throw new Error("TURSO_DATABASE_URL not found in env or .env.local");
  }

  const client = createClient({ url, ...(authToken ? { authToken } : {}) });
  try {
    const [provRs, regRs, distRs, vilRs] = await Promise.all([
      client.execute("SELECT code, name FROM provinces ORDER BY code ASC"),
      client.execute(
        "SELECT code, province_code, name, type FROM regencies ORDER BY code ASC"
      ),
      client.execute(
        "SELECT code, regency_code, province_code, name, postal_codes_json, latitude, longitude FROM districts ORDER BY code ASC"
      ),
      client.execute(
        "SELECT code, district_code, name, postal_code FROM villages ORDER BY code ASC"
      ),
    ]);

    const p = provRs.rows.map((r) => [String(r.code), String(r.name)]);
    const r = regRs.rows.map((row) => [
      String(row.code),
      String(row.province_code),
      String(row.name),
      String(row.type) === "kota" ? 1 : 0,
    ]);
    const d = distRs.rows.map((row) => {
      let postalJoined = "";
      try {
        const arr = JSON.parse(String(row.postal_codes_json || "[]"));
        if (Array.isArray(arr)) {
          postalJoined = arr.map(String).join(",");
        }
      } catch {
        postalJoined = "";
      }
      const lat =
        row.latitude !== null && row.latitude !== undefined
          ? Number(Number(row.latitude).toFixed(5))
          : null;
      const lng =
        row.longitude !== null && row.longitude !== undefined
          ? Number(Number(row.longitude).toFixed(5))
          : null;
      return [
        String(row.code),
        String(row.regency_code),
        String(row.province_code),
        String(row.name),
        postalJoined,
        lat,
        lng,
      ];
    });

    const jsonStr = JSON.stringify({ p, r, d });
    const gzB64 = zlib
      .gzipSync(Buffer.from(jsonStr, "utf8"), { level: 9 })
      .toString("base64");

    const outDistPath = path.resolve(
      process.cwd(),
      "src/data/indonesia-locations-fallback.ts"
    );
    const tsContent = `// Auto-generated compact Kemendagri 2025 dataset (${p.length} provinces, ${r.length} regencies, ${d.length} districts).
// Loaded lazily via dynamic import on Vercel with 0 TursoDB / Upstash usage.
export const LOCATIONS_FALLBACK_GZIP_B64 = "${gzB64}";
`;
    fs.writeFileSync(outDistPath, tsContent, "utf8");
    const distSizeKb = (Buffer.byteLength(tsContent, "utf8") / 1024).toFixed(1);

    // Compact TSV for all villages: district_code\tsuffix\tname\tpostal_code
    const tsvLines: string[] = [];
    for (const row of vilRs.rows) {
      const code = String(row.code);
      const districtCode = String(row.district_code);
      const suffix = code.startsWith(districtCode)
        ? code.slice(districtCode.length)
        : code;
      const name = String(row.name).replace(/[\t\r\n]+/g, " ").trim();
      const postal = row.postal_code
        ? String(row.postal_code).replace(/[\t\r\n]+/g, "").trim()
        : "";
      tsvLines.push(`${districtCode}\t${suffix}\t${name}\t${postal}`);
    }

    const villagesTsv = tsvLines.join("\n");
    const villagesGzB64 = zlib
      .gzipSync(Buffer.from(villagesTsv, "utf8"), { level: 9 })
      .toString("base64");

    const outVilPath = path.resolve(
      process.cwd(),
      "src/data/indonesia-villages-fallback.ts"
    );
    const vilTsContent = `// Auto-generated compact Kemendagri 2025 villages dataset (${tsvLines.length} villages).
// Loaded lazily via dynamic import only when village search runs (0 TursoDB / Upstash usage).
export const VILLAGES_FALLBACK_GZIP_B64 = "${villagesGzB64}";
`;
    fs.writeFileSync(outVilPath, vilTsContent, "utf8");
    const vilSizeKb = (Buffer.byteLength(vilTsContent, "utf8") / 1024).toFixed(
      1
    );

    console.log(
      `Generated ${outDistPath}: ${p.length} provinces, ${r.length} regencies, ${d.length} districts (${distSizeKb} KB)`
    );
    console.log(
      `Generated ${outVilPath}: ${tsvLines.length} villages (${vilSizeKb} KB)`
    );
  } finally {
    client.close();
  }
}

main().catch((err) => {
  console.error("Failed to generate fallback locations:", err);
  process.exit(1);
});

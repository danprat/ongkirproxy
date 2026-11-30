const FTS_ADMIN_NOISE_TOKENS = new Set([
  "desa",
  "ds",
  "kelurahan",
  "kel",
  "kecamatan",
  "kec",
  "kabupaten",
  "kab",
  "provinsi",
  "prov",
  "dusun",
  "dsn",
  "dukuh",
  "dk",
  "rt",
  "rw",
]);

/**
 * Tokenize Indonesian location search queries while stripping administrative
 * type labels (desa, kecamatan, kabupaten, dusun, rt, rw) unless nothing else remains.
 * Preserves "kota" and "kampung" since they are part of real place names (Kota Baru, Kampung Melayu).
 */
export function tokenizeLocationQuery(raw: string): string[] {
  const tokens = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];
  const filtered = tokens.filter((t) => !FTS_ADMIN_NOISE_TOKENS.has(t));
  return filtered.length > 0 ? filtered : tokens;
}

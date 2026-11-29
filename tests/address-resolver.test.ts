import { describe, expect, it } from "vitest";
import { MemoryCache } from "@/lib/cache";
import {
  parseIndonesianAddressInput,
  resolveCanonicalLocation,
  resolveVendorLocationId,
} from "@/lib/locations/resolver";
import { TursoRepository } from "@/lib/storage";
import { OpenResiAdapter } from "@/lib/vendors/openresi";

describe("Indonesian address (dusun/desa/kecamatan) & postal fallback resolver", () => {
  it("parses dusun noise, desa, kecamatan, and embedded postal codes cleanly", () => {
    const parsed = parseIndonesianAddressInput({
      query: "Dusun Kalisube, RT 02 RW 01, Desa Pasinggangan, Kec. Banyumas, Kab. Banyumas",
    });

    expect(parsed.village).toBe("Pasinggangan");
    expect(parsed.district).toBe("Banyumas");
    expect(parsed.regency).toBe("Banyumas");
    expect(parsed.cleanedSegments).not.toContain("Dusun Kalisube");
  });

  it("resolves structured { village, district } and free-text dusun/desa without postal code", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
    await repo.ensureInitialized();
    const cache = new MemoryCache(true);

    const banyumasDist = await repo.getDistrictByCode("330211");
    expect(banyumasDist).not.toBeNull();

    await repo.upsertFullIndonesiaBulk({
      provinces: [{ code: "33", name: "Jawa Tengah" }],
      regencies: [{ code: "3302", province_code: "33", name: "Kabupaten Banyumas", type: "kabupaten" }],
      districts: [banyumasDist!],
      villages: [
        {
          code: "3302112002",
          district_code: "330211",
          name: "Pasinggangan",
          district_name: banyumasDist!.name,
          regency_name: banyumasDist!.regency_name,
          province_name: banyumasDist!.province_name,
          postal_code: "53192",
        },
        {
          code: "3302112001",
          district_code: "330211",
          name: "Binangun",
          district_name: banyumasDist!.name,
          regency_name: banyumasDist!.regency_name,
          province_name: banyumasDist!.province_name,
          postal_code: "53192",
        },
      ],
    });

    // 1. Structured village + district (no postal code)
    const structured = await resolveCanonicalLocation(
      { village: "Pasinggangan", district: "Banyumas" },
      repo,
      cache
    );
    expect(structured.district.code).toBe("330211");
    expect(structured.postalCode).toBe("53192");
    expect(structured.matchedVillage).toBe("Pasinggangan");

    // 2. Free-text with Dusun + RT/RW + Desa + Kecamatan
    const freeComma = await resolveCanonicalLocation(
      { query: "Dusun Kalisube, RT 03/RW 02, Desa Pasinggangan, Kec. Banyumas" },
      repo,
      cache
    );
    expect(freeComma.district.code).toBe("330211");
    expect(freeComma.postalCode).toBe("53192");
    expect(freeComma.matchedVillage).toBe("Pasinggangan");

    // 3. Comma-less free-text with Dusun + Desa + Kecamatan
    const commaLess = await resolveCanonicalLocation(
      { query: "Dusun Krajan Binangun Banyumas" },
      repo,
      cache
    );
    expect(commaLess.district.code).toBe("330211");
    expect(commaLess.postalCode).toBe("53192");

    // 4. Village search returns district & village postal
    const vSearch = await repo.searchVillages("Pasinggangan", 5);
    expect(vSearch).toHaveLength(1);
    expect(vSearch[0].village.postal_code).toBe("53192");
  });

  it("handles unknown 5-digit postal_code via safe passthrough instead of throwing 400", async () => {
    const repo = new TursoRepository({ url: ":memory:", seedMockKeys: false });
    await repo.ensureInitialized();
    const cache = new MemoryCache(true);

    const resolved = await resolveCanonicalLocation(
      { postal_code: "99998" },
      repo,
      cache
    );
    expect(resolved.district.code).toBe("000000");
    expect(resolved.postalCode).toBe("99998");
    expect(resolved.warning).toContain("99998");

    const openresiLoc = await resolveVendorLocationId({
      provider: "openresi",
      district: resolved.district,
      explicitPostalCode: resolved.postalCode,
      adapter: new OpenResiAdapter(),
      apiKey: "",
      baseUrl: "https://example.test",
      signal: new AbortController().signal,
      cache,
      repo,
    });
    expect(openresiLoc.vendorLocationId).toBe("99998");
    expect(openresiLoc.postalCode).toBe("99998");
  });
});

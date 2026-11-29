import type { District } from "../types/domain";
import { mapCouriersForVendor } from "./couriers";
import { VendorAdapterError, classifyHttpStatusError } from "./errors";
import { normalizeRajaOngkirRates, type RajaOngkirRawRate } from "./normalizer";
import type {
  VendorAdapter,
  VendorFetchContext,
  VendorFetchResult,
  VendorLocationResolution,
} from "./types";

interface RajaOngkirDestinationItem {
  id: number | string;
  label?: string;
  province_name?: string;
  city_name?: string;
  district_name?: string;
  subdistrict_name?: string;
  zip_code?: string;
}

function scoreDestinationMatch(
  item: RajaOngkirDestinationItem,
  district: District
): number {
  let score = 0;
  const distName = district.name.toLowerCase();
  const regName = district.regency_name.toLowerCase();
  const itemDistrict = (item.district_name ?? "").toLowerCase();
  const itemCity = (item.city_name ?? "").toLowerCase();
  const itemZip = (item.zip_code ?? "").trim();

  if (itemDistrict === distName) score += 60;
  else if (itemDistrict.includes(distName) || distName.includes(itemDistrict)) {
    score += 35;
  }

  if (itemCity && regName.includes(itemCity)) score += 25;
  if (itemZip && district.postal_codes.includes(itemZip)) score += 30;
  return score;
}

export class RajaOngkirAdapter implements VendorAdapter {
  readonly provider = "rajaongkir" as const;

  private async searchDestination(
    query: string,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<RajaOngkirDestinationItem[]> {
    const url = new URL(`${baseUrl.replace(/\/$/, "")}/destination/domestic-destination`);
    url.searchParams.set("search", query);
    url.searchParams.set("limit", "10");

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: "GET",
        headers: { key: apiKey, Accept: "application/json" },
        signal,
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        throw new VendorAdapterError("timeout", "RajaOngkir location lookup timed out");
      }
      throw new VendorAdapterError(
        "network",
        `RajaOngkir network error: ${(err as Error).message}`
      );
    }

    const text = await res.text();
    if (!res.ok) {
      throw classifyHttpStatusError(res.status, text);
    }

    let json: { data?: RajaOngkirDestinationItem[] };
    try {
      json = JSON.parse(text) as { data?: RajaOngkirDestinationItem[] };
    } catch {
      throw new VendorAdapterError("upstream_5xx", "Invalid JSON from RajaOngkir destination lookup");
    }

    return json.data ?? [];
  }

  async resolveLocation(
    district: District,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorLocationResolution> {
    const primaryQuery = district.postal_codes[0] ?? district.name;
    let candidates = await this.searchDestination(
      primaryQuery,
      apiKey,
      baseUrl,
      signal
    );

    if (candidates.length === 0 && primaryQuery !== district.name) {
      candidates = await this.searchDestination(
        district.name,
        apiKey,
        baseUrl,
        signal
      );
    }

    if (candidates.length === 0) {
      throw new VendorAdapterError(
        "location_not_found",
        `RajaOngkir could not resolve location for ${district.name} (${district.code})`
      );
    }

    const best = [...candidates].sort(
      (a, b) => scoreDestinationMatch(b, district) - scoreDestinationMatch(a, district)
    )[0];

    return {
      vendorLocationId: String(best.id),
      vendorLabel: best.label ?? `${district.name}, ${district.regency_name}`,
      postalCode: best.zip_code ?? district.postal_codes[0] ?? null,
      confidence: Math.min(1, scoreDestinationMatch(best, district) / 100),
    };
  }

  async fetchRates(
    ctx: VendorFetchContext,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorFetchResult> {
    const couriers = mapCouriersForVendor("rajaongkir", ctx.request.couriers);
    if (couriers.length === 0) {
      throw new VendorAdapterError(
        "empty_rates",
        "Requested couriers are not supported by RajaOngkir"
      );
    }

    const body = new URLSearchParams({
      origin: ctx.originVendorLocationId,
      destination: ctx.destinationVendorLocationId,
      weight: String(ctx.request.weight_grams),
      courier: couriers.join(":"),
      price: "lowest",
    });

    const url = `${baseUrl.replace(/\/$/, "")}/calculate/domestic-cost`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          key: apiKey,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: body.toString(),
        signal,
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        throw new VendorAdapterError("timeout", "RajaOngkir calculate request timed out");
      }
      throw new VendorAdapterError(
        "network",
        `RajaOngkir network error: ${(err as Error).message}`
      );
    }

    const text = await res.text();
    if (!res.ok) {
      throw classifyHttpStatusError(res.status, text);
    }

    let json: { data?: RajaOngkirRawRate[] };
    try {
      json = JSON.parse(text) as { data?: RajaOngkirRawRate[] };
    } catch {
      throw new VendorAdapterError("upstream_5xx", "Invalid JSON from RajaOngkir rates");
    }

    const rates = normalizeRajaOngkirRates(json.data ?? []);
    if (rates.length === 0) {
      throw new VendorAdapterError("empty_rates", "RajaOngkir returned 0 rates");
    }

    return { rates, raw: json };
  }
}

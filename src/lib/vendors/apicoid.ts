import type { District } from "../types/domain";
import { mapCouriersForVendor } from "./couriers";
import { VendorAdapterError, classifyHttpStatusError } from "./errors";
import { normalizeApicoidRates, type ApicoidRawRate } from "./normalizer";
import type {
  VendorAdapter,
  VendorFetchContext,
  VendorFetchResult,
  VendorLocationResolution,
} from "./types";

export function gramsToApicoidKg(weightGrams: number): number {
  return Number(Math.max(0.1, weightGrams / 1000).toFixed(2));
}

export class ApicoidAdapter implements VendorAdapter {
  readonly provider = "apicoid" as const;

  async resolveLocation(district: District): Promise<VendorLocationResolution> {
    // api.co.id V2 natively accepts 6-digit Kemendagri district codes with 0 API lookup cost
    return {
      vendorLocationId: district.code,
      vendorLabel: `${district.name}, ${district.regency_name}`,
      postalCode: district.postal_codes[0] ?? null,
      confidence: 1,
    };
  }

  async fetchRates(
    ctx: VendorFetchContext,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorFetchResult> {
    const supported = mapCouriersForVendor("apicoid", ctx.request.couriers);
    if (ctx.request.couriers && ctx.request.couriers.length > 0 && supported.length === 0) {
      throw new VendorAdapterError(
        "empty_rates",
        "Requested couriers are not supported by api.co.id"
      );
    }

    const url = new URL(`${baseUrl.replace(/\/$/, "")}/courier/v2/rates`);
    url.searchParams.set("origin_district_code", ctx.originVendorLocationId);
    url.searchParams.set("destination_district_code", ctx.destinationVendorLocationId);
    url.searchParams.set("weight", String(gramsToApicoidKg(ctx.request.weight_grams)));

    if (ctx.request.item_value !== undefined) {
      url.searchParams.set("item_value", String(ctx.request.item_value));
    }
    if (ctx.request.insurance !== undefined) {
      url.searchParams.set("insurance", String(ctx.request.insurance));
    }
    if (ctx.request.dimensions) {
      url.searchParams.set("length", String(ctx.request.dimensions.length_cm));
      url.searchParams.set("width", String(ctx.request.dimensions.width_cm));
      url.searchParams.set("height", String(ctx.request.dimensions.height_cm));
    }

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: "GET",
        headers: {
          "x-api-co-id": apiKey,
          Accept: "application/json",
        },
        signal,
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        throw new VendorAdapterError("timeout", "api.co.id rates request timed out");
      }
      throw new VendorAdapterError(
        "network",
        `api.co.id network error: ${(err as Error).message}`
      );
    }

    const text = await res.text();
    if (!res.ok) {
      throw classifyHttpStatusError(res.status, text);
    }

    let json: { is_success?: boolean; message?: string; data?: { rates?: ApicoidRawRate[] } };
    try {
      json = JSON.parse(text) as {
        is_success?: boolean;
        message?: string;
        data?: { rates?: ApicoidRawRate[] };
      };
    } catch {
      throw new VendorAdapterError("upstream_5xx", "Invalid JSON from api.co.id");
    }

    if (json.is_success === false) {
      throw new VendorAdapterError(
        "bad_request",
        json.message ?? "api.co.id returned is_success=false"
      );
    }

    const rates = normalizeApicoidRates(json.data?.rates ?? []);
    if (rates.length === 0) {
      throw new VendorAdapterError("empty_rates", "api.co.id returned 0 rates");
    }

    return { rates, raw: json };
  }
}

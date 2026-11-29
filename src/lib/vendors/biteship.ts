import type { District } from "../types/domain";
import { mapCouriersForVendor } from "./couriers";
import { VendorAdapterError, classifyHttpStatusError } from "./errors";
import { normalizeBiteshipRates, type BiteshipRawRate } from "./normalizer";
import type {
  VendorAdapter,
  VendorFetchContext,
  VendorFetchResult,
  VendorLocationResolution,
} from "./types";

interface BiteshipArea {
  id: string;
  name?: string;
  postal_code?: number | string;
  administrative_division_level_3_name?: string;
}

export class BiteshipAdapter implements VendorAdapter {
  readonly provider = "biteship" as const;

  async resolveLocation(
    district: District,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorLocationResolution> {
    const searchInput = `${district.name} ${district.regency_name}`.trim();
    const url = new URL(`${baseUrl.replace(/\/$/, "")}/maps/areas`);
    url.searchParams.set("countries", "ID");
    url.searchParams.set("input", searchInput);
    url.searchParams.set("type", "single");

    let res: Response;
    try {
      res = await fetch(url.toString(), {
        method: "GET",
        headers: {
          Authorization: apiKey,
          Accept: "application/json",
        },
        signal,
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        throw new VendorAdapterError("timeout", "Biteship location lookup timed out");
      }
      throw new VendorAdapterError(
        "network",
        `Biteship network error: ${(err as Error).message}`
      );
    }

    const text = await res.text();
    if (!res.ok) {
      throw classifyHttpStatusError(res.status, text);
    }

    let json: { areas?: BiteshipArea[] };
    try {
      json = JSON.parse(text) as { areas?: BiteshipArea[] };
    } catch {
      throw new VendorAdapterError("upstream_5xx", "Invalid JSON from Biteship areas");
    }

    const areas = json.areas ?? [];
    if (areas.length === 0) {
      if (district.postal_codes[0]) {
        return {
          vendorLocationId: `postal:${district.postal_codes[0]}`,
          vendorLabel: `${district.name} (${district.postal_codes[0]})`,
          postalCode: district.postal_codes[0],
          confidence: 0.75,
        };
      }
      throw new VendorAdapterError(
        "location_not_found",
        `Biteship could not resolve area for ${district.name}`
      );
    }

    const best = areas[0];
    return {
      vendorLocationId: best.id,
      vendorLabel: best.name ?? `${district.name}, ${district.regency_name}`,
      postalCode: best.postal_code ? String(best.postal_code) : district.postal_codes[0] ?? null,
      confidence: 0.95,
    };
  }

  async fetchRates(
    ctx: VendorFetchContext,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorFetchResult> {
    const couriers = mapCouriersForVendor("biteship", ctx.request.couriers);
    if (couriers.length === 0) {
      throw new VendorAdapterError(
        "empty_rates",
        "Requested couriers are not supported by Biteship"
      );
    }

    const payload: Record<string, unknown> = {
      couriers: couriers.join(","),
      items: [
        {
          name: "Package",
          description: "Shipping rate inquiry",
          value: ctx.request.item_value ?? 100000,
          length: ctx.request.dimensions?.length_cm ?? 20,
          width: ctx.request.dimensions?.width_cm ?? 15,
          height: ctx.request.dimensions?.height_cm ?? 10,
          weight: ctx.request.weight_grams,
          quantity: 1,
        },
      ],
    };

    if (
      ctx.originVendorLocationId &&
      !ctx.originVendorLocationId.startsWith("postal:")
    ) {
      payload.origin_area_id = ctx.originVendorLocationId;
    } else if (ctx.originPostalCode) {
      payload.origin_postal_code = Number.parseInt(ctx.originPostalCode, 10);
    }

    if (
      ctx.destinationVendorLocationId &&
      !ctx.destinationVendorLocationId.startsWith("postal:")
    ) {
      payload.destination_area_id = ctx.destinationVendorLocationId;
    } else if (ctx.destinationPostalCode) {
      payload.destination_postal_code = Number.parseInt(
        ctx.destinationPostalCode,
        10
      );
    }

    if (ctx.originLat !== null && ctx.originLng !== null) {
      payload.origin_latitude = ctx.originLat;
      payload.origin_longitude = ctx.originLng;
    }
    if (ctx.destinationLat !== null && ctx.destinationLng !== null) {
      payload.destination_latitude = ctx.destinationLat;
      payload.destination_longitude = ctx.destinationLng;
    }

    const url = `${baseUrl.replace(/\/$/, "")}/rates/couriers`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: apiKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(payload),
        signal,
      });
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        throw new VendorAdapterError("timeout", "Biteship rates request timed out");
      }
      throw new VendorAdapterError(
        "network",
        `Biteship network error: ${(err as Error).message}`
      );
    }

    const text = await res.text();
    if (!res.ok) {
      throw classifyHttpStatusError(res.status, text);
    }

    let json: { pricing?: BiteshipRawRate[] };
    try {
      json = JSON.parse(text) as { pricing?: BiteshipRawRate[] };
    } catch {
      throw new VendorAdapterError("upstream_5xx", "Invalid JSON from Biteship rates");
    }

    const rates = normalizeBiteshipRates(json.pricing ?? []);
    if (rates.length === 0) {
      throw new VendorAdapterError("empty_rates", "Biteship returned 0 rates");
    }

    return { rates, raw: json };
  }
}

import type { District } from "../types/domain";
import { OPENRESI_SUPPORTED_COURIERS, mapCouriersForVendor } from "./couriers";
import { VendorAdapterError, classifyHttpStatusError } from "./errors";
import {
  normalizeOpenResiRates,
  type OpenResiRawService,
} from "./normalizer";
import type {
  VendorAdapter,
  VendorFetchContext,
  VendorFetchResult,
  VendorLocationResolution,
} from "./types";

interface OpenResiCostResponse {
  success?: boolean;
  services?: OpenResiRawService[];
  error?: string;
  message?: string;
}

/**
 * Format Kemendagri district metadata for OpenResi's smart location parser:
 * "{district}, {regency}, {province} ({postal_code})"
 */
export function formatOpenResiLocation(
  district: District,
  explicitPostalCode?: string | null
): string {
  const postal = explicitPostalCode ?? district.postal_codes[0] ?? null;
  const base = `${district.name}, ${district.regency_name}, ${district.province_name}`;
  return postal ? `${base} (${postal})` : base;
}

export class OpenResiAdapter implements VendorAdapter {
  readonly provider = "openresi" as const;

  async resolveLocation(
    district: District
  ): Promise<VendorLocationResolution> {
    const postalCode = district.postal_codes[0] ?? null;
    const formatted = formatOpenResiLocation(district, postalCode);
    return {
      vendorLocationId: formatted,
      vendorLabel: formatted,
      postalCode,
      confidence: 1,
    };
  }

  async fetchRates(
    ctx: VendorFetchContext,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorFetchResult> {
    const cleanBase = baseUrl.trim().replace(/\/+$/, "");
    if (!cleanBase) {
      throw new VendorAdapterError(
        "bad_request",
        "OpenResi base URL is not configured"
      );
    }

    const mappedCouriers = mapCouriersForVendor(
      "openresi",
      ctx.request.couriers
    ).filter((c) => c !== "ninja");

    const courierParam =
      mappedCouriers.length > 0
        ? mappedCouriers.join(",")
        : OPENRESI_SUPPORTED_COURIERS.join(",");

    const origin = formatOpenResiLocation(
      ctx.originDistrict,
      ctx.originPostalCode
    );
    const destination = formatOpenResiLocation(
      ctx.destinationDistrict,
      ctx.destinationPostalCode
    );
    const weightKg = Math.max(
      1,
      Number((ctx.request.weight_grams / 1000).toFixed(2))
    );

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    const trimmedKey = apiKey.trim();
    if (trimmedKey) {
      headers["x-api-key"] = trimmedKey;
      headers.Authorization = `Bearer ${trimmedKey}`;
    }

    const res = await fetch(`${cleanBase}/api/cost`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        courier: courierParam,
        origin,
        destination,
        weight: weightKg,
      }),
      signal,
    });

    const text = await res.text();
    let json: OpenResiCostResponse = {};
    try {
      json = JSON.parse(text) as OpenResiCostResponse;
    } catch {
      if (!res.ok) {
        throw classifyHttpStatusError(res.status, text);
      }
      throw new VendorAdapterError(
        "upstream_5xx",
        "OpenResi returned invalid JSON response",
        { httpStatus: res.status }
      );
    }

    if (!res.ok) {
      if (
        res.status === 400 &&
        json.success === false &&
        Array.isArray(json.services) &&
        json.services.length === 0
      ) {
        throw new VendorAdapterError(
          "empty_rates",
          json.message || json.error || "OpenResi returned 0 services",
          { httpStatus: 400 }
        );
      }
      throw classifyHttpStatusError(res.status, text);
    }

    const rawServices = Array.isArray(json.services) ? json.services : [];
    const rates = normalizeOpenResiRates(rawServices);

    if (rates.length === 0) {
      throw new VendorAdapterError(
        "empty_rates",
        json.message || json.error || "OpenResi returned 0 valid shipping rates",
        { httpStatus: res.status }
      );
    }

    return {
      rates,
      raw: json,
    };
  }
}

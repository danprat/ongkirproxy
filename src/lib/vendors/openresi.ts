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
 * Regencies whose name is absent from JNE/SiCepat web origin databases
 * because shipments originate from their primary regional courier hub.
 * Applied strictly to origin (never destination, which requires district precision).
 */
export const REGENCY_ORIGIN_HUB_MAP: Record<string, string> = {
  "3302": "Purwokerto", // Kabupaten Banyumas
  "3404": "Yogyakarta", // Kabupaten Sleman
  "3401": "Yogyakarta", // Kabupaten Kulon Progo
  "3403": "Yogyakarta", // Kabupaten Gunungkidul
  "3217": "Bandung", // Kabupaten Bandung Barat
  "1207": "Medan", // Kabupaten Deli Serdang
  "1206": "Medan", // Kabupaten Karo
  "5201": "Mataram", // Kabupaten Lombok Barat
  "7102": "Manado", // Kabupaten Minahasa
};

/**
 * Format Kemendagri district metadata for OpenResi's smart location parser:
 * "{district}, {regency_or_origin_hub}, {province} ({postal_code})"
 */
export function formatOpenResiLocation(
  district: District,
  explicitPostalCode?: string | null,
  role: "origin" | "destination" = "destination"
): string {
  const postal = explicitPostalCode ?? district.postal_codes[0] ?? null;
  const cityPart =
    role === "origin"
      ? REGENCY_ORIGIN_HUB_MAP[district.regency_code] ?? district.regency_name
      : district.regency_name;
  const base = `${district.name}, ${cityPart}, ${district.province_name}`;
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
      ctx.originPostalCode,
      "origin"
    );
    const destination = formatOpenResiLocation(
      ctx.destinationDistrict,
      ctx.destinationPostalCode,
      "destination"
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

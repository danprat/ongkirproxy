import type { District, MockBehavior, ProviderId } from "../types/domain";
import { includesInstantCourier, normalizeCourierCode } from "./couriers";
import { VendorAdapterError } from "./errors";
import {
  normalizeApicoidRates,
  normalizeBiteshipRates,
  normalizeOpenResiRates,
  normalizeRajaOngkirRates,
  type ApicoidRawRate,
  type BiteshipRawRate,
  type OpenResiRawService,
  type RajaOngkirRawRate,
} from "./normalizer";
import { formatOpenResiLocation } from "./openresi";
import type {
  VendorAdapter,
  VendorFetchContext,
  VendorFetchResult,
  VendorLocationResolution,
} from "./types";

function haversineKm(
  lat1: number | null,
  lon1: number | null,
  lat2: number | null,
  lon2: number | null
): number {
  if (lat1 === null || lon1 === null || lat2 === null || lon2 === null) {
    return 120;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(2, Math.round(R * c));
}

function resolveFaultBehavior(
  apiKey: string,
  behavior?: MockBehavior
): MockBehavior {
  if (behavior && behavior !== "default" && behavior !== "success") {
    return behavior;
  }
  if (apiKey.startsWith("mock_429_")) return "rate_limit_429";
  if (apiKey.startsWith("mock_401_")) return "auth_invalid_401";
  if (apiKey.startsWith("mock_500_")) return "upstream_500";
  if (apiKey.startsWith("mock_timeout_")) return "timeout";
  if (apiKey.startsWith("mock_empty_")) return "empty_rates";
  return "success";
}

async function maybeThrowFault(
  provider: ProviderId,
  behavior: MockBehavior,
  signal: AbortSignal
): Promise<void> {
  if (signal.aborted) {
    throw new VendorAdapterError("timeout", `${provider} request aborted`);
  }
  switch (behavior) {
    case "rate_limit_429":
      throw new VendorAdapterError(
        "rate_limit",
        `[${provider}] Mock 429 Too Many Requests / Quota exceeded`,
        { httpStatus: 429, cooldownSec: 900 }
      );
    case "auth_invalid_401":
      throw new VendorAdapterError(
        "auth_invalid",
        `[${provider}] Mock 401 Invalid API key`,
        { httpStatus: 401 }
      );
    case "upstream_500":
      throw new VendorAdapterError(
        "upstream_5xx",
        `[${provider}] Mock 502 Upstream gateway error`,
        { httpStatus: 502, cooldownSec: 60 }
      );
    case "timeout":
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 4000);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            reject(
              new VendorAdapterError("timeout", `[${provider}] Mock timeout`)
            );
          },
          { once: true }
        );
      });
      throw new VendorAdapterError("timeout", `[${provider}] Mock timeout`);
    case "empty_rates":
      throw new VendorAdapterError(
        "empty_rates",
        `[${provider}] Mock returned 0 shipping options`
      );
    default:
      return;
  }
}

export class MockVendorAdapter implements VendorAdapter {
  readonly provider: ProviderId;
  private readonly mockBehavior?: MockBehavior;

  constructor(provider: ProviderId, mockBehavior?: MockBehavior) {
    this.provider = provider;
    this.mockBehavior = mockBehavior;
  }

  async resolveLocation(
    district: District,
    apiKey: string,
    _baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorLocationResolution> {
    const fault = resolveFaultBehavior(apiKey, this.mockBehavior);
    if (fault === "auth_invalid_401" || fault === "rate_limit_429") {
      await maybeThrowFault(this.provider, fault, signal);
    }

    if (this.provider === "rajaongkir") {
      const numericId = String(
        10000 + (Number.parseInt(district.code, 10) % 85000)
      );
      return {
        vendorLocationId: numericId,
        vendorLabel: `${district.name.toUpperCase()}, ${district.regency_name}, ${district.postal_codes[0] ?? ""}`.trim(),
        postalCode: district.postal_codes[0] ?? null,
        confidence: 1,
      };
    }

    if (this.provider === "biteship") {
      return {
        vendorLocationId: `IDNP6IDNC148IDND${district.code}`,
        vendorLabel: `${district.name}, ${district.regency_name}, ${district.province_name}`,
        postalCode: district.postal_codes[0] ?? null,
        confidence: 1,
      };
    }

    if (this.provider === "openresi") {
      const formatted = formatOpenResiLocation(district);
      return {
        vendorLocationId: formatted,
        vendorLabel: formatted,
        postalCode: district.postal_codes[0] ?? null,
        confidence: 1,
      };
    }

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
    _baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorFetchResult> {
    const fault = resolveFaultBehavior(apiKey, this.mockBehavior);
    await maybeThrowFault(this.provider, fault, signal);

    const distanceKm = haversineKm(
      ctx.originLat,
      ctx.originLng,
      ctx.destinationLat,
      ctx.destinationLng
    );
    const kg = Math.max(1, Math.ceil(ctx.request.weight_grams / 1000));
    const distanceFactor = distanceKm <= 40 ? 1 : distanceKm <= 250 ? 1.4 : distanceKm <= 800 ? 2.1 : 3.2;
    const baseReg = Math.round((8000 + distanceKm * 18) * distanceFactor * kg);
    const estRange =
      distanceKm <= 50 ? "1-2" : distanceKm <= 300 ? "2-3" : "3-5";

    if (this.provider === "openresi") {
      const openresiServices: OpenResiRawService[] = [
        {
          courier: "JNE Express",
          courierCode: "jne",
          service: "REG",
          type: "REG",
          name: "JNE REG",
          cost: baseReg,
          etd: `${estRange} Hari`,
          description: "Layanan JNE REG (CTC)",
        },
        {
          courier: "J&T Express",
          courierCode: "jnt",
          service: "EZ",
          type: "EZ",
          name: "J&T Regular (EZ)",
          cost: Math.round(baseReg * 1.01),
          etd: `${estRange} hari`,
          description: "Layanan Pengiriman Reguler J&T Express",
        },
        {
          courier: "SiCepat Ekspres",
          courierCode: "sicepat",
          service: "REG",
          type: "REG",
          name: "SiCepat REG",
          cost: Math.round(baseReg * 0.96),
          etd: `${estRange} hari`,
          description: "Layanan Reguler",
          isCod: true,
        },
        {
          courier: "TIKI",
          courierCode: "tiki",
          service: "ECO",
          type: "ECO",
          name: "ECONOMY SERVICE",
          cost: Math.round(baseReg * 0.88),
          etd: "3 hari",
          description: "ECONOMY SERVICE",
        },
        {
          courier: "Ninja Xpress",
          courierCode: "ninja",
          service: "Ninja Reguler (Standard)",
          type: "REG",
          name: "Ninja Reguler (Standard)",
          cost: Math.round(18000 * kg),
          etd: "2 - 3 hari",
          description: "Hardcoded estimate (filtered out by normalizer)",
        },
      ];
      return {
        rates: normalizeOpenResiRates(openresiServices),
        raw: {
          success: true,
          mock: true,
          services: openresiServices,
        },
      };
    }

    if (this.provider === "rajaongkir") {
      const rawData: RajaOngkirRawRate[] = [
        {
          name: "Jalur Nugraha Ekakurir (JNE)",
          code: "jne",
          service: "OKE",
          description: "Ongkos Kirim Ekonomis",
          cost: Math.round(baseReg * 0.85),
          etd: `${estRange} hari`,
        },
        {
          name: "Jalur Nugraha Ekakurir (JNE)",
          code: "jne",
          service: "REG",
          description: "Layanan Reguler",
          cost: baseReg,
          etd: `${estRange} hari`,
        },
        {
          name: "Jalur Nugraha Ekakurir (JNE)",
          code: "jne",
          service: "YES",
          description: "Yakin Esok Sampai",
          cost: Math.round(baseReg * 1.75),
          etd: "1-1 hari",
        },
        {
          name: "SiCepat Ekspres",
          code: "sicepat",
          service: "REG",
          description: "Layanan Reguler",
          cost: Math.round(baseReg * 0.95),
          etd: `${estRange} hari`,
        },
        {
          name: "SiCepat Ekspres",
          code: "sicepat",
          service: "BEST",
          description: "Besok Sampai Tujuan",
          cost: Math.round(baseReg * 1.65),
          etd: "1-1 hari",
        },
        {
          name: "J&T Express",
          code: "jnt",
          service: "EZ",
          description: "Reguler EZ",
          cost: Math.round(baseReg * 1.02),
          etd: `${estRange} hari`,
        },
        {
          name: "AnterAja",
          code: "anteraja",
          service: "REG",
          description: "Regular",
          cost: Math.round(baseReg * 0.92),
          etd: `${estRange} hari`,
        },
        {
          name: "POS Indonesia",
          code: "pos",
          service: "Pos Reguler",
          description: "Pos Reguler Nasional",
          cost: Math.round(baseReg * 0.88),
          etd: "2-4 hari",
        },
      ];

      return {
        rates: normalizeRajaOngkirRates(rawData),
        raw: {
          meta: {
            code: 200,
            status: true,
            message: "Success Calculate Domestic Shipping Cost (Mock)",
          },
          data: rawData,
        },
      };
    }

    if (this.provider === "biteship") {
      const wantInstant =
        includesInstantCourier(ctx.request.couriers) ||
        (ctx.request.origin.latitude !== undefined &&
          ctx.request.destination.latitude !== undefined &&
          distanceKm <= 45);

      const pricing: BiteshipRawRate[] = [
        {
          courier_name: "JNE",
          courier_code: "jne",
          courier_service_name: "REG",
          courier_service_code: "reg",
          description: "Regular Service",
          duration: `${estRange} days`,
          service_type: "standard",
          shipping_type: "reguler",
          available_for_cash_on_delivery: true,
          available_for_insurance: true,
          insurance_fee: 2500,
          price: Math.round(baseReg * 1.01),
        },
        {
          courier_name: "SiCepat",
          courier_code: "sicepat",
          courier_service_name: "REG",
          courier_service_code: "reg",
          description: "Regular Service",
          duration: `${estRange} days`,
          service_type: "standard",
          shipping_type: "reguler",
          available_for_cash_on_delivery: true,
          available_for_insurance: true,
          insurance_fee: 2000,
          price: Math.round(baseReg * 0.96),
        },
        {
          courier_name: "J&T",
          courier_code: "jnt",
          courier_service_name: "EZ",
          courier_service_code: "ez",
          description: "J&T Reguler",
          duration: `${estRange} days`,
          service_type: "standard",
          shipping_type: "reguler",
          available_for_cash_on_delivery: true,
          available_for_insurance: true,
          insurance_fee: 2000,
          price: Math.round(baseReg * 1.03),
        },
        {
          courier_name: "J&T Cargo",
          courier_code: "jntcargo",
          courier_service_name: "Standar",
          courier_service_code: "ft",
          description: "Layanan Cargo Darat",
          duration: "2 - 5 days",
          service_type: "standard",
          shipping_type: "freight",
          available_for_cash_on_delivery: false,
          available_for_insurance: true,
          insurance_fee: 5000,
          price: Math.max(35000, Math.round(baseReg * 2.1)),
        },
        {
          courier_name: "Paxel",
          courier_code: "paxel",
          courier_service_name: "Sameday",
          courier_service_code: "sameday",
          description: "Cold Chain & Same Day",
          duration: "Same Day",
          service_type: "same_day",
          shipping_type: "parcel",
          available_for_cash_on_delivery: false,
          available_for_insurance: true,
          insurance_fee: 3000,
          price: Math.round(baseReg * 1.85),
        },
      ];

      if (wantInstant) {
        const instantBase = Math.max(18000, Math.round(distanceKm * 2800));
        pricing.unshift(
          {
            courier_name: "GoSend",
            courier_code: "gojek",
            courier_service_name: "Instant",
            courier_service_code: "instant",
            description: "Pengiriman cepat 1-3 jam",
            duration: "1 - 3 Hours",
            service_type: "instant",
            shipping_type: "instant",
            available_for_cash_on_delivery: false,
            available_for_insurance: true,
            insurance_fee: 1500,
            price: instantBase,
          },
          {
            courier_name: "GoSend",
            courier_code: "gojek",
            courier_service_name: "Same Day",
            courier_service_code: "same_day",
            description: "Same day delivery 6-8 jam",
            duration: "6 - 8 Hours",
            service_type: "same_day",
            shipping_type: "instant",
            available_for_cash_on_delivery: false,
            available_for_insurance: true,
            insurance_fee: 1500,
            price: Math.round(instantBase * 0.65),
          },
          {
            courier_name: "GrabExpress",
            courier_code: "grab",
            courier_service_name: "Instant",
            courier_service_code: "instant",
            description: "Grab Instant Bike",
            duration: "1 - 2 Hours",
            service_type: "instant",
            shipping_type: "instant",
            available_for_cash_on_delivery: false,
            available_for_insurance: true,
            insurance_fee: 2000,
            price: Math.round(instantBase * 1.05),
          }
        );
      }

      // Filter if specific couriers requested
      const requested = ctx.request.couriers?.map(normalizeCourierCode);
      const filteredPricing =
        requested && requested.length > 0
          ? pricing.filter((p) =>
              requested.includes(normalizeCourierCode(p.courier_code ?? ""))
            )
          : pricing;

      const rates = normalizeBiteshipRates(filteredPricing);
      if (rates.length === 0) {
        throw new VendorAdapterError(
          "empty_rates",
          "Biteship mock returned 0 rates for requested couriers"
        );
      }

      return {
        rates,
        raw: {
          success: true,
          object: "courier_pricing",
          message: "Success to retrieve courier pricing (Mock)",
          pricing: filteredPricing,
        },
      };
    }

    // api.co.id V2 (matches live https://use.api.co.id/courier/v2/rates schema)
    const apicoidRates: ApicoidRawRate[] = [
      {
        courier_code: "jne",
        courier_name: "JNE Express",
        service_code: "REG23",
        service_name: "REG",
        service_type: "Standard",
        etd: estRange,
        is_cod: true,
        price: Math.round(baseReg * 1.03),
        handling_fee: 0,
      },
      {
        courier_code: "jne",
        courier_name: "JNE Express",
        service_code: "YES23",
        service_name: "YES",
        service_type: "Nextday",
        etd: "1",
        is_cod: true,
        price: Math.round(baseReg * 1.78),
        handling_fee: 0,
      },
      {
        courier_code: "jnt",
        courier_name: "JNT Express",
        service_code: "EZ",
        service_name: "EZ",
        service_type: "Standard",
        etd: estRange,
        is_cod: true,
        price: Math.round(baseReg * 0.99),
        handling_fee: 0,
      },
      {
        courier_code: "sicepat",
        courier_name: "SiCepat",
        service_code: "REG",
        service_name: "Regular",
        service_type: "Standard",
        etd: estRange,
        is_cod: true,
        price: Math.round(baseReg * 0.97),
        handling_fee: 0,
      },
      {
        courier_code: "idx",
        courier_name: "IDExpress",
        service_code: "iDSTD",
        service_name: "Standard",
        service_type: "Standard",
        etd: estRange,
        is_cod: true,
        price: Math.round(baseReg * 0.91),
        handling_fee: 0,
      },
      {
        courier_code: "ninja",
        courier_name: "Ninja",
        service_code: "Standard",
        service_name: "Ninja Standard",
        service_type: "Standard",
        etd: estRange,
        is_cod: false,
        price: Math.round(baseReg * 0.94),
        handling_fee: 0,
      },
      {
        courier_code: "jnt_cargo",
        courier_name: "JNT Cargo",
        service_code: "Standard",
        service_name: "Standard",
        service_type: "Cargo",
        etd: "2-4",
        is_cod: false,
        price: Math.max(32000, Math.round(baseReg * 2.0)),
        handling_fee: 0,
      },
    ];

    const rates = normalizeApicoidRates(apicoidRates);
    return {
      rates,
      raw: {
        is_success: true,
        message: "success (Mock)",
        data: {
          quote_id: `q_mock_${Date.now()}`,
          origin_district_code: ctx.originDistrict.code,
          destination_district_code: ctx.destinationDistrict.code,
          weight: Number(Math.max(0.1, ctx.request.weight_grams / 1000).toFixed(2)),
          rates: apicoidRates,
        },
      },
    };
  }
}

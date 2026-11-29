import type {
  NormalizedEtd,
  NormalizedRate,
  ServiceType,
} from "../types/domain";
import { getCourierName, normalizeCourierCode } from "./couriers";

export function parseEtd(rawEtd: string | null | undefined): NormalizedEtd {
  const label = (rawEtd ?? "").trim();
  if (!label) {
    return {
      min_days: null,
      max_days: null,
      min_hours: null,
      max_hours: null,
      unit: "unknown",
      label: "-",
    };
  }

  const lower = label.toLowerCase();

  if (lower.includes("same day") || lower.includes("sameday")) {
    return {
      min_days: 0,
      max_days: 1,
      min_hours: 4,
      max_hours: 8,
      unit: "hours",
      label,
    };
  }

  if (lower.includes("instant")) {
    return {
      min_days: 0,
      max_days: 0,
      min_hours: 1,
      max_hours: 3,
      unit: "hours",
      label,
    };
  }

  const isHours =
    lower.includes("hour") ||
    lower.includes("jam") ||
    lower.includes("hr");

  const rangeMatch = lower.match(/(\d+)\s*[-–to]+\s*(\d+)/);
  if (rangeMatch) {
    const min = Number.parseInt(rangeMatch[1], 10);
    const max = Number.parseInt(rangeMatch[2], 10);
    if (isHours) {
      return {
        min_days: 0,
        max_days: 0,
        min_hours: min,
        max_hours: max,
        unit: "hours",
        label,
      };
    }
    return {
      min_days: min,
      max_days: max,
      min_hours: null,
      max_hours: null,
      unit: "days",
      label,
    };
  }

  const singleMatch = lower.match(/(\d+)/);
  if (singleMatch) {
    const val = Number.parseInt(singleMatch[1], 10);
    if (isHours) {
      return {
        min_days: 0,
        max_days: 0,
        min_hours: val,
        max_hours: val,
        unit: "hours",
        label,
      };
    }
    return {
      min_days: val,
      max_days: val,
      min_hours: null,
      max_hours: null,
      unit: "days",
      label,
    };
  }

  return {
    min_days: null,
    max_days: null,
    min_hours: null,
    max_hours: null,
    unit: "unknown",
    label,
  };
}

export function classifyServiceType(
  courierCode: string,
  serviceCode: string,
  serviceName = "",
  vendorShippingType = ""
): ServiceType {
  const serviceText = `${serviceCode} ${serviceName} ${vendorShippingType}`.toLowerCase();

  if (
    serviceText.includes("instant") ||
    courierCode === "gosend" ||
    courierCode === "grab" ||
    courierCode === "lalamove"
  ) {
    if (serviceText.includes("same day") || serviceText.includes("sameday")) {
      return "sameday";
    }
    return "instant";
  }
  if (
    serviceText.includes("sameday") ||
    serviceText.includes("same_day") ||
    /\bsds\b/.test(serviceText)
  ) {
    return "sameday";
  }
  if (
    serviceText.includes("cargo") ||
    serviceText.includes("freight") ||
    serviceText.includes("jtr") ||
    serviceText.includes("gokil") ||
    serviceText.includes("kargo") ||
    serviceText.includes("bigpack") ||
    serviceText.includes("idtruck") ||
    serviceText.includes("darat") ||
    courierCode === "jntcargo" ||
    courierCode === "rex"
  ) {
    return "cargo";
  }
  if (
    /\byes\b/.test(serviceText) ||
    serviceText.includes("yes23") ||
    /\bons\b/.test(serviceText) ||
    serviceText.includes("udrons") ||
    /\bbest\b/.test(serviceText) ||
    serviceText.includes("nextday") ||
    serviceText.includes("next day") ||
    serviceText.includes("next_day") ||
    serviceText.includes("overnight") ||
    serviceText.includes("express")
  ) {
    return "express";
  }
  if (
    /\boke\b/.test(serviceText) ||
    /\beco\b/.test(serviceText) ||
    /\bhalu\b/.test(serviceText) ||
    serviceText.includes("ekonomi") ||
    serviceText.includes("economy") ||
    serviceText.includes("hemat")
  ) {
    return "economy";
  }
  if (
    /\breg\b/.test(serviceText) ||
    serviceText.includes("reg23") ||
    serviceText.includes("regpack") ||
    serviceText.includes("udrreg") ||
    serviceText.includes("idstd") ||
    /\bez\b/.test(serviceText) ||
    /\bctc\b/.test(serviceText) ||
    serviceText.includes("regular") ||
    serviceText.includes("reguler") ||
    serviceText.includes("standard")
  ) {
    return "regular";
  }
  return "other";
}

export interface RajaOngkirRawRate {
  name?: string;
  code?: string;
  service?: string;
  description?: string;
  cost?: number;
  etd?: string;
}

export function normalizeRajaOngkirRates(
  items: RajaOngkirRawRate[]
): NormalizedRate[] {
  return items
    .filter((item) => typeof item.cost === "number" && item.cost > 0)
    .map((item) => {
      const courierCode = normalizeCourierCode(item.code ?? item.name ?? "unknown");
      const serviceCode = (item.service ?? "REG").trim().toUpperCase();
      const serviceName = (item.service ?? item.description ?? serviceCode).trim();
      return {
        courier_code: courierCode,
        courier_name: getCourierName(courierCode, item.name),
        service_code: serviceCode,
        service_name: serviceName,
        service_type: classifyServiceType(
          courierCode,
          serviceCode,
          item.description ?? ""
        ),
        description: (item.description ?? serviceName).trim(),
        price: Math.round(item.cost ?? 0),
        currency: "IDR" as const,
        etd: parseEtd(item.etd),
        cod_available: false,
        insurance_available: false,
        insurance_fee: null,
      };
    });
}

export interface BiteshipRawRate {
  courier_name?: string;
  courier_code?: string;
  courier_service_name?: string;
  courier_service_code?: string;
  description?: string;
  duration?: string;
  shipment_duration_range?: string;
  shipment_duration_unit?: string;
  service_type?: string;
  shipping_type?: string;
  available_for_cash_on_delivery?: boolean;
  available_for_insurance?: boolean;
  insurance_fee?: number | null;
  price?: number;
}

export function normalizeBiteshipRates(
  items: BiteshipRawRate[]
): NormalizedRate[] {
  return items
    .filter((item) => typeof item.price === "number" && item.price > 0)
    .map((item) => {
      const courierCode = normalizeCourierCode(
        item.courier_code ?? item.courier_name ?? "unknown"
      );
      const serviceCode = (item.courier_service_code ?? "reg")
        .trim()
        .toUpperCase();
      const serviceName = (
        item.courier_service_name ??
        item.courier_service_code ??
        serviceCode
      ).trim();

      const durationText =
        item.duration ??
        (item.shipment_duration_range
          ? `${item.shipment_duration_range} ${item.shipment_duration_unit ?? "days"}`
          : "");

      return {
        courier_code: courierCode,
        courier_name: getCourierName(courierCode, item.courier_name),
        service_code: serviceCode,
        service_name: serviceName,
        service_type: classifyServiceType(
          courierCode,
          serviceCode,
          serviceName,
          `${item.service_type ?? ""} ${item.shipping_type ?? ""}`
        ),
        description: (item.description ?? serviceName).trim(),
        price: Math.round(item.price ?? 0),
        currency: "IDR" as const,
        etd: parseEtd(durationText),
        cod_available: Boolean(item.available_for_cash_on_delivery),
        insurance_available: Boolean(item.available_for_insurance),
        insurance_fee:
          typeof item.insurance_fee === "number" ? Math.round(item.insurance_fee) : null,
      };
    });
}

export interface ApicoidRawRate {
  courier_code?: string;
  courier_name?: string;
  service_code?: string;
  service_name?: string;
  service_type?: string;
  etd?: string | null;
  est?: number | null;
  is_cod?: boolean;
  price?: number;
  handling_fee?: number | null;
  total_price?: number;
  insurance_fee?: number | null;
  // Backward-compatible doc aliases
  courier?: string;
  service?: string;
  description?: string;
  estimated_days?: string;
}

export function normalizeApicoidRates(
  items: ApicoidRawRate[]
): NormalizedRate[] {
  return items
    .map((item) => {
      const basePrice = typeof item.price === "number" ? item.price : 0;
      const handlingFee =
        typeof item.handling_fee === "number" ? item.handling_fee : 0;
      const computedPrice =
        typeof item.total_price === "number"
          ? item.total_price
          : basePrice + handlingFee;

      if (computedPrice <= 0) return null;

      const rawCourier = item.courier_code ?? item.courier ?? item.courier_name ?? "unknown";
      const courierCode = normalizeCourierCode(rawCourier);
      const serviceCode = (item.service_code ?? item.service ?? "REG")
        .trim()
        .toUpperCase();
      const serviceName = (
        item.service_name ??
        item.description ??
        item.service ??
        serviceCode
      ).trim();

      const rawEtd =
        item.etd ??
        item.estimated_days ??
        (typeof item.est === "number" && item.est > 0
          ? `${item.est} days`
          : null);

      return {
        courier_code: courierCode,
        courier_name: getCourierName(
          courierCode,
          item.courier_name ?? item.courier
        ),
        service_code: serviceCode,
        service_name: serviceName,
        service_type: classifyServiceType(
          courierCode,
          serviceCode,
          `${serviceName} ${item.description ?? ""}`,
          item.service_type ?? ""
        ),
        description: (
          item.description ??
          `${serviceName}${item.service_type ? ` (${item.service_type})` : ""}`
        ).trim(),
        price: Math.round(computedPrice),
        currency: "IDR" as const,
        etd: parseEtd(rawEtd),
        cod_available: Boolean(item.is_cod),
        insurance_available: typeof item.insurance_fee === "number",
        insurance_fee:
          typeof item.insurance_fee === "number"
            ? Math.round(item.insurance_fee)
            : null,
      };
    })
    .filter((r): r is NormalizedRate => r !== null);
}

export interface OpenResiRawService {
  courier?: string;
  courierCode?: string;
  service?: string;
  type?: string;
  name?: string;
  cost?: number;
  tariff?: number;
  formattedCost?: string;
  etd?: string;
  description?: string;
  isCod?: boolean;
  is_cod?: boolean;
}

/**
 * Normalize OpenResi service cost items and strip hardcoded estimate couriers (ninja).
 */
export function normalizeOpenResiRates(
  items: OpenResiRawService[]
): NormalizedRate[] {
  return items
    .map((item) => {
      const cost = Number(item.cost ?? item.tariff ?? 0);
      if (!Number.isFinite(cost) || cost <= 0) return null;

      const courierCode = normalizeCourierCode(
        item.courierCode ?? item.courier ?? "unknown"
      );
      if (courierCode === "ninja") {
        return null;
      }

      const rawType = (item.type ?? "").trim();
      const serviceCode = (
        rawType && !/^\d+$/.test(rawType)
          ? rawType
          : (item.service ?? item.name ?? "REG").trim()
      ).toUpperCase();

      const serviceName = (item.name ?? item.service ?? serviceCode).trim();
      const description = (item.description ?? serviceName).trim();

      return {
        courier_code: courierCode,
        courier_name: getCourierName(courierCode, item.courier),
        service_code: serviceCode,
        service_name: serviceName,
        service_type: classifyServiceType(
          courierCode,
          serviceCode,
          `${item.service ?? ""} ${item.name ?? ""} ${item.description ?? ""}`
        ),
        description,
        price: Math.round(cost),
        currency: "IDR" as const,
        etd: parseEtd(item.etd),
        cod_available: Boolean(item.isCod ?? item.is_cod),
        insurance_available: false,
        insurance_fee: null as number | null,
      };
    })
    .filter((r): r is NormalizedRate => r !== null);
}

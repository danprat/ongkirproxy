import type { ProviderId } from "../types/domain";

export type CourierCategory = "regular" | "cargo" | "instant";

export const OPENRESI_SUPPORTED_COURIERS = [
  "jne",
  "jnt",
  "sicepat",
  "anteraja",
  "pos",
  "tiki",
  "idexpress",
  "lion",
] as const;

export const OPENRESI_SUPPORTED_SET = new Set<string>(OPENRESI_SUPPORTED_COURIERS);

export interface CourierDefinition {
  code: string;
  name: string;
  category: CourierCategory;
  supports: {
    openresi: string | null;
    rajaongkir: string | null;
    biteship: string | null;
    apicoid: string | null;
  };
}

export const COURIER_CATALOG: CourierDefinition[] = [
  {
    code: "jne",
    name: "JNE Express",
    category: "regular",
    supports: { openresi: "jne", rajaongkir: "jne", biteship: "jne", apicoid: "jne" },
  },
  {
    code: "jnt",
    name: "J&T Express",
    category: "regular",
    supports: { openresi: "jnt", rajaongkir: "jnt", biteship: "jnt", apicoid: "jnt" },
  },
  {
    code: "sicepat",
    name: "SiCepat Ekspres",
    category: "regular",
    supports: { openresi: "sicepat", rajaongkir: "sicepat", biteship: "sicepat", apicoid: "sicepat" },
  },
  {
    code: "anteraja",
    name: "AnterAja",
    category: "regular",
    supports: { openresi: "anteraja", rajaongkir: "anteraja", biteship: "anteraja", apicoid: "anteraja" },
  },
  {
    code: "idexpress",
    name: "ID Express",
    category: "regular",
    supports: { openresi: "idexpress", rajaongkir: "ide", biteship: "idexpress", apicoid: "idx" },
  },
  {
    code: "ninja",
    name: "Ninja Xpress",
    category: "regular",
    supports: { openresi: null, rajaongkir: "ninja", biteship: "ninja", apicoid: "ninja" },
  },
  {
    code: "lion",
    name: "Lion Parcel",
    category: "regular",
    supports: { openresi: "lion", rajaongkir: "lion", biteship: "lion", apicoid: "lion" },
  },
  {
    code: "pos",
    name: "POS Indonesia",
    category: "regular",
    supports: { openresi: "pos", rajaongkir: "pos", biteship: "pos", apicoid: "pos" },
  },
  {
    code: "tiki",
    name: "TIKI",
    category: "regular",
    supports: { openresi: "tiki", rajaongkir: "tiki", biteship: "tiki", apicoid: "tiki" },
  },
  {
    code: "wahana",
    name: "Wahana Express",
    category: "regular",
    supports: { openresi: null, rajaongkir: "wahana", biteship: "wahana", apicoid: null },
  },
  {
    code: "sap",
    name: "SAP Express",
    category: "regular",
    supports: { openresi: null, rajaongkir: "sap", biteship: "sap", apicoid: "sap" },
  },
  {
    code: "paxel",
    name: "Paxel",
    category: "regular",
    supports: { openresi: null, rajaongkir: null, biteship: "paxel", apicoid: "paxel" },
  },
  {
    code: "jntcargo",
    name: "J&T Cargo",
    category: "cargo",
    supports: { openresi: null, rajaongkir: null, biteship: "jntcargo", apicoid: "jnt_cargo" },
  },
  {
    code: "rex",
    name: "REX Kiriman Express",
    category: "cargo",
    supports: { openresi: null, rajaongkir: "rex", biteship: "rex", apicoid: null },
  },
  {
    code: "gosend",
    name: "GoSend",
    category: "instant",
    supports: { openresi: null, rajaongkir: null, biteship: "gojek", apicoid: null },
  },
  {
    code: "grab",
    name: "GrabExpress",
    category: "instant",
    supports: { openresi: null, rajaongkir: null, biteship: "grab", apicoid: null },
  },
  {
    code: "lalamove",
    name: "Lalamove",
    category: "instant",
    supports: { openresi: null, rajaongkir: null, biteship: "lalamove", apicoid: null },
  },
];

const ALIAS_TO_CANONICAL: Record<string, string> = {
  jne: "jne",
  "jne express": "jne",
  "jalur nugraha ekakurir": "jne",
  jnt: "jnt",
  "j&t": "jnt",
  "j&t express": "jnt",
  "jnt express": "jnt",
  jntexpress: "jnt",
  jntcargo: "jntcargo",
  "j&t cargo": "jntcargo",
  "jnt cargo": "jntcargo",
  jnt_cargo: "jntcargo",
  sicepat: "sicepat",
  "sicepat ekspres": "sicepat",
  anteraja: "anteraja",
  "anter aja": "anteraja",
  idexpress: "idexpress",
  "id express": "idexpress",
  ide: "idexpress",
  idx: "idexpress",
  ninja: "ninja",
  "ninja xpress": "ninja",
  ninjaxpress: "ninja",
  lion: "lion",
  "lion parcel": "lion",
  pos: "pos",
  "pos indonesia": "pos",
  tiki: "tiki",
  wahana: "wahana",
  "wahana express": "wahana",
  sap: "sap",
  "sap express": "sap",
  paxel: "paxel",
  rex: "rex",
  gosend: "gosend",
  gojek: "gosend",
  "go-send": "gosend",
  grab: "grab",
  grabexpress: "grab",
  "grab express": "grab",
  lalamove: "lalamove",
};

export const INSTANT_COURIER_CODES = new Set(["gosend", "grab", "lalamove"]);

export function normalizeCourierCode(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (ALIAS_TO_CANONICAL[cleaned]) {
    return ALIAS_TO_CANONICAL[cleaned];
  }
  const compact = cleaned.replace(/[^a-z0-9]/g, "");
  return ALIAS_TO_CANONICAL[compact] ?? compact;
}

export function getCourierName(canonicalCode: string, fallback?: string): string {
  const found = COURIER_CATALOG.find((c) => c.code === canonicalCode);
  return found?.name ?? fallback ?? canonicalCode.toUpperCase();
}

export function mapCouriersForVendor(
  provider: ProviderId,
  requestedCouriers?: string[]
): string[] {
  if (!requestedCouriers || requestedCouriers.length === 0) {
    // Default regular + cargo couriers supported by the vendor
    return COURIER_CATALOG.filter(
      (c) => c.category !== "instant" && c.supports[provider] !== null
    )
      .map((c) => c.supports[provider]!)
      .filter((v, idx, arr) => arr.indexOf(v) === idx);
  }

  const mapped: string[] = [];
  for (const raw of requestedCouriers) {
    const canonical = normalizeCourierCode(raw);
    const def = COURIER_CATALOG.find((c) => c.code === canonical);
    const vendorCode = def?.supports[provider];
    if (vendorCode && !mapped.includes(vendorCode)) {
      mapped.push(vendorCode);
    }
  }
  return mapped;
}

export function isInstantOnlyRequest(requestedCouriers?: string[]): boolean {
  if (!requestedCouriers || requestedCouriers.length === 0) return false;
  const normalized = requestedCouriers.map(normalizeCourierCode);
  return normalized.every((c) => INSTANT_COURIER_CODES.has(c));
}

export function includesInstantCourier(requestedCouriers?: string[]): boolean {
  if (!requestedCouriers || requestedCouriers.length === 0) return false;
  return requestedCouriers.some((c) =>
    INSTANT_COURIER_CODES.has(normalizeCourierCode(c))
  );
}

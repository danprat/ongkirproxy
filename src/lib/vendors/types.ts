import type {
  District,
  NormalizedRate,
  ProviderId,
  RateRequestInput,
} from "../types/domain";

export interface VendorLocationResolution {
  vendorLocationId: string;
  vendorLabel: string;
  postalCode?: string | null;
  confidence: number;
}

export interface VendorFetchContext {
  request: RateRequestInput;
  originDistrict: District;
  destinationDistrict: District;
  originVendorLocationId: string;
  destinationVendorLocationId: string;
  originPostalCode: string | null;
  destinationPostalCode: string | null;
  originLat: number | null;
  originLng: number | null;
  destinationLat: number | null;
  destinationLng: number | null;
}

export interface VendorFetchResult {
  rates: NormalizedRate[];
  raw: unknown;
}

export interface VendorAdapter {
  readonly provider: ProviderId;
  resolveLocation(
    district: District,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorLocationResolution>;
  fetchRates(
    ctx: VendorFetchContext,
    apiKey: string,
    baseUrl: string,
    signal: AbortSignal
  ): Promise<VendorFetchResult>;
}

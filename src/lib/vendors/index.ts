import dns from "node:dns";
import { getRuntimeConfig } from "../config";
import type { MockBehavior, ProviderId } from "../types/domain";
import { ApicoidAdapter } from "./apicoid";
import { BiteshipAdapter } from "./biteship";
import { MockVendorAdapter } from "./mock-adapter";
import { OpenResiAdapter } from "./openresi";
import { RajaOngkirAdapter } from "./rajaongkir";
import type { VendorAdapter } from "./types";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore on runtimes without setDefaultResultOrder
}

export function getVendorAdapter(
  provider: ProviderId,
  options?: { mockBehavior?: MockBehavior }
): VendorAdapter {
  const cfg = getRuntimeConfig();
  const forceMock =
    cfg.vendorMode === "mock" ||
    (options?.mockBehavior !== undefined && options.mockBehavior !== "default");

  if (forceMock) {
    return new MockVendorAdapter(provider, options?.mockBehavior);
  }

  switch (provider) {
    case "openresi":
      return new OpenResiAdapter();
    case "rajaongkir":
      return new RajaOngkirAdapter();
    case "biteship":
      return new BiteshipAdapter();
    case "apicoid":
      return new ApicoidAdapter();
  }
}

export * from "./couriers";
export * from "./errors";
export * from "./normalizer";
export * from "./types";

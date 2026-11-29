import { describe, expect, it } from "vitest";
import { gramsToApicoidKg } from "@/lib/vendors/apicoid";
import { normalizeCourierCode } from "@/lib/vendors/couriers";
import {
  classifyServiceType,
  normalizeApicoidRates,
  normalizeBiteshipRates,
  normalizeRajaOngkirRates,
  parseEtd,
} from "@/lib/vendors/normalizer";

describe("normalizer & courier adapters", () => {
  it("parses Indonesian and English ETD labels", () => {
    expect(parseEtd("1-2 hari")).toMatchObject({
      min_days: 1,
      max_days: 2,
      unit: "days",
    });
    expect(parseEtd("2 - 5 days")).toMatchObject({
      min_days: 2,
      max_days: 5,
      unit: "days",
    });
    expect(parseEtd("1 - 3 Hours")).toMatchObject({
      min_hours: 1,
      max_hours: 3,
      unit: "hours",
    });
    expect(parseEtd("Same Day")).toMatchObject({
      min_days: 0,
      max_days: 1,
      unit: "hours",
    });
  });

  it("normalizes courier aliases across all 3 vendors", () => {
    expect(normalizeCourierCode("J&T")).toBe("jnt");
    expect(normalizeCourierCode("J&T Cargo")).toBe("jntcargo");
    expect(normalizeCourierCode("gojek")).toBe("gosend");
    expect(normalizeCourierCode("IDExpress")).toBe("idexpress");
    expect(normalizeCourierCode("SiCepat")).toBe("sicepat");
  });

  it("classifies service types accurately", () => {
    expect(classifyServiceType("jne", "REG", "Layanan Reguler")).toBe("regular");
    expect(classifyServiceType("jne", "YES", "Yakin Esok Sampai")).toBe("express");
    expect(classifyServiceType("jne", "OKE", "Ongkos Kirim Ekonomis")).toBe("economy");
    expect(classifyServiceType("jntcargo", "FT", "Cargo")).toBe("cargo");
    expect(classifyServiceType("gosend", "INSTANT", "Instant")).toBe("instant");
  });

  it("normalizes RajaOngkir Komerce V2 response fixture", () => {
    const rates = normalizeRajaOngkirRates([
      {
        name: "Jalur Nugraha Ekakurir (JNE)",
        code: "jne",
        service: "REG",
        description: "Layanan Reguler",
        cost: 17000,
        etd: "1-2 hari",
      },
    ]);
    expect(rates).toHaveLength(1);
    expect(rates[0]).toMatchObject({
      courier_code: "jne",
      service_code: "REG",
      service_type: "regular",
      price: 17000,
      currency: "IDR",
    });
  });

  it("normalizes Biteship V1 response fixture", () => {
    const rates = normalizeBiteshipRates([
      {
        courier_name: "GoSend",
        courier_code: "gojek",
        courier_service_name: "Instant",
        courier_service_code: "instant",
        duration: "1 - 3 Hours",
        service_type: "instant",
        shipping_type: "instant",
        available_for_cash_on_delivery: false,
        available_for_insurance: true,
        insurance_fee: 1500,
        price: 28000,
      },
    ]);
    expect(rates[0]).toMatchObject({
      courier_code: "gosend",
      service_type: "instant",
      price: 28000,
      insurance_available: true,
      insurance_fee: 1500,
    });
  });

  it("normalizes api.co.id V2 live & legacy response fixtures and converts grams to kg", () => {
    expect(gramsToApicoidKg(1500)).toBe(1.5);
    expect(gramsToApicoidKg(50)).toBe(0.1);

    const rates = normalizeApicoidRates([
      {
        courier_code: "idx",
        courier_name: "IDExpress",
        service_code: "iDSTD",
        service_name: "Standard",
        service_type: "Standard",
        etd: "1-3",
        est: 3,
        is_cod: true,
        price: 8900,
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
        price: 20200,
        handling_fee: 500,
      },
      {
        courier_code: "jnt_cargo",
        courier_name: "JNT Cargo",
        service_code: "Standard",
        service_name: "Standard",
        service_type: "Cargo",
        etd: "1-3",
        is_cod: false,
        price: 30300,
        handling_fee: 0,
      },
      {
        courier_code: "paxel",
        courier_name: "Paxel",
        service_code: "PSD",
        service_name: "Paxel Sameday",
        service_type: "Sameday",
        etd: null,
        is_cod: false,
        price: 20500,
        handling_fee: 500,
        total_price: 21000,
      },
      {
        courier: "J&T",
        service: "EZ",
        description: "Reguler",
        price: 12000,
        estimated_days: "2-3 days",
      },
    ]);

    expect(rates).toHaveLength(5);
    expect(rates[0]).toMatchObject({
      courier_code: "idexpress",
      service_code: "IDSTD",
      service_type: "regular",
      price: 8900,
      cod_available: true,
      etd: { min_days: 1, max_days: 3, unit: "days" },
    });
    expect(rates[1]).toMatchObject({
      courier_code: "jne",
      service_code: "YES23",
      service_type: "express",
      price: 20700,
    });
    expect(rates[2]).toMatchObject({
      courier_code: "jntcargo",
      service_type: "cargo",
      price: 30300,
    });
    expect(rates[3]).toMatchObject({
      courier_code: "paxel",
      service_type: "sameday",
      price: 21000,
    });
    expect(rates[4]).toMatchObject({
      courier_code: "jnt",
      service_code: "EZ",
      service_type: "regular",
      price: 12000,
    });
  });
});

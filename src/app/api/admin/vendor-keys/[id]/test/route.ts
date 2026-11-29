import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { getCacheClient } from "@/lib/cache";
import { decryptSecret } from "@/lib/crypto";
import { resolveVendorLocationId } from "@/lib/locations/resolver";
import { getRepository } from "@/lib/storage";
import { VendorAdapterError, getVendorAdapter } from "@/lib/vendors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const repo = getRepository();
  const cache = getCacheClient();

  const key = await repo.getVendorKeyById(id);
  if (!key) {
    return NextResponse.json(
      { success: false, error: { code: "NOT_FOUND", message: "Vendor key not found" } },
      { status: 404 }
    );
  }

  const providerCfg = await repo.getProviderConfig(key.provider);
  if (!providerCfg) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "NOT_FOUND", message: `Provider config not found for ${key.provider}` },
      },
      { status: 404 }
    );
  }

  const [originDistrict, destinationDistrict] = await Promise.all([
    repo.getDistrictByCode("317404"),
    repo.getDistrictByCode("327301"),
  ]);

  if (!originDistrict || !destinationDistrict) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "LOCATION_NOT_FOUND", message: "Seeded test districts 317404 / 327301 not found" },
      },
      { status: 500 }
    );
  }

  const timeoutMs = Math.max(providerCfg.timeout_ms, 5000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const plaintextKey = decryptSecret(key.encrypted_key);
    const adapter = getVendorAdapter(key.provider, {
      mockBehavior: key.metadata?.mock_behavior,
    });

    const [originLoc, destLoc] = await Promise.all([
      resolveVendorLocationId({
        provider: key.provider,
        district: originDistrict,
        explicitPostalCode: "12510",
        adapter,
        apiKey: plaintextKey,
        baseUrl: providerCfg.base_url,
        signal: controller.signal,
        cache,
        repo,
      }),
      resolveVendorLocationId({
        provider: key.provider,
        district: destinationDistrict,
        explicitPostalCode: "40151",
        adapter,
        apiKey: plaintextKey,
        baseUrl: providerCfg.base_url,
        signal: controller.signal,
        cache,
        repo,
      }),
    ]);

    const result = await adapter.fetchRates(
      {
        request: {
          origin: { district_code: "317404", postal_code: "12510" },
          destination: { district_code: "327301", postal_code: "40151" },
          weight_grams: 1000,
          item_value: 100000,
          insurance: false,
        },
        originDistrict,
        destinationDistrict,
        originVendorLocationId: originLoc.vendorLocationId,
        destinationVendorLocationId: destLoc.vendorLocationId,
        originPostalCode: originLoc.postalCode,
        destinationPostalCode: destLoc.postalCode,
        originLat: originDistrict.latitude,
        originLng: originDistrict.longitude,
        destinationLat: destinationDistrict.latitude,
        destinationLng: destinationDistrict.longitude,
      },
      plaintextKey,
      providerCfg.base_url,
      controller.signal
    );

    const sorted = [...result.rates].sort((a, b) => a.price - b.price);
    const cheapest = sorted[0];

    return NextResponse.json({
      success: true,
      ok: true,
      provider: key.provider,
      key_id: key.id,
      key_label: key.label,
      key_masked: key.key_masked,
      http_status: 200,
      latency_ms: Date.now() - startedAt,
      rates_count: sorted.length,
      cheapest_rate: cheapest
        ? {
            courier_code: cheapest.courier_code,
            service_code: cheapest.service_code,
            price: cheapest.price,
            etd_label: cheapest.etd.label,
          }
        : null,
    });
  } catch (rawErr) {
    const err =
      rawErr instanceof VendorAdapterError
        ? rawErr
        : (rawErr as Error)?.name === "AbortError"
        ? new VendorAdapterError("timeout", `Request timed out after ${timeoutMs}ms`)
        : new VendorAdapterError("network", (rawErr as Error)?.message ?? "Unknown error");

    return NextResponse.json({
      success: true,
      ok: false,
      provider: key.provider,
      key_id: key.id,
      key_label: key.label,
      key_masked: key.key_masked,
      http_status: err.httpStatus ?? null,
      error_code: err.kind,
      error_message: err.message,
      latency_ms: Date.now() - startedAt,
    });
  } finally {
    clearTimeout(timer);
  }
}

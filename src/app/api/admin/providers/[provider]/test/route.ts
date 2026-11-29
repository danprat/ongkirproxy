import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { getCacheClient } from "@/lib/cache";
import { getRuntimeConfig } from "@/lib/config";
import { decryptSecret } from "@/lib/crypto";
import { resolveVendorLocationId } from "@/lib/locations/resolver";
import { getRepository } from "@/lib/storage";
import { PROVIDERS, type ProviderId } from "@/lib/types/domain";
import { VendorAdapterError, getVendorAdapter } from "@/lib/vendors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  context: { params: Promise<{ provider: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { provider: rawProvider } = await context.params;
  if (!PROVIDERS.includes(rawProvider as ProviderId)) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "INVALID_PROVIDER", message: `Unknown provider: ${rawProvider}` },
      },
      { status: 400 }
    );
  }

  const provider = rawProvider as ProviderId;
  const repo = getRepository();
  const cache = getCacheClient();
  const cfg = getRuntimeConfig();

  const providerCfg = await repo.getProviderConfig(provider);
  if (!providerCfg) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "NOT_FOUND", message: `Provider config not found: ${provider}` },
      },
      { status: 404 }
    );
  }

  if (provider === "openresi" && !providerCfg.base_url.trim()) {
    return NextResponse.json({
      success: true,
      ok: false,
      health_ok: false,
      http_status: null,
      latency_ms: 0,
      error_code: "NO_BASE_URL",
      error_message: "OpenResi Base URL is empty",
    });
  }

  const [originDistrict, destinationDistrict, vendorKeys] = await Promise.all([
    repo.getDistrictByCode("317404"),
    repo.getDistrictByCode("327301"),
    repo.listVendorKeys(provider),
  ]);

  if (!originDistrict || !destinationDistrict) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "LOCATION_NOT_FOUND",
          message: "Seeded test districts 317404 / 327301 not found",
        },
      },
      { status: 500 }
    );
  }

  const activeDbKey = vendorKeys.find((k) => k.status === "active");
  let plaintextKey = "";
  if (activeDbKey) {
    plaintextKey = decryptSecret(activeDbKey.encrypted_key);
  } else if (provider === "openresi") {
    plaintextKey = cfg.openresiApiKey ?? "";
  } else {
    return NextResponse.json({
      success: true,
      ok: false,
      health_ok: false,
      http_status: null,
      latency_ms: 0,
      error_code: "NO_ACTIVE_KEYS",
      error_message: `No active API keys configured for ${provider}`,
    });
  }

  const timeoutMs = Math.max(providerCfg.timeout_ms, 5000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  let healthOk = false;

  try {
    if (provider === "openresi") {
      const cleanBase = providerCfg.base_url.trim().replace(/\/+$/, "");
      try {
        const hRes = await fetch(`${cleanBase}/api/health`, {
          signal: controller.signal,
        });
        healthOk = hRes.ok;
      } catch {
        healthOk = false;
      }
    }

    const adapter = getVendorAdapter(provider, {
      mockBehavior: activeDbKey?.metadata?.mock_behavior,
    });

    const [originLoc, destLoc] = await Promise.all([
      resolveVendorLocationId({
        provider,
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
        provider,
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
    const couriers = Array.from(new Set(sorted.map((r) => r.courier_code)));
    const cheapest = sorted[0];

    return NextResponse.json({
      success: true,
      ok: true,
      provider,
      health_ok: provider === "openresi" ? healthOk : undefined,
      http_status: 200,
      latency_ms: Date.now() - startedAt,
      rates_count: sorted.length,
      couriers_count: couriers.length,
      couriers,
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
        ? new VendorAdapterError(
            "timeout",
            `Request timed out after ${timeoutMs}ms`
          )
        : new VendorAdapterError(
            "network",
            (rawErr as Error)?.message ?? "Unknown error"
          );

    return NextResponse.json({
      success: true,
      ok: false,
      provider,
      health_ok: provider === "openresi" ? healthOk : undefined,
      http_status: err.httpStatus ?? null,
      latency_ms: Date.now() - startedAt,
      error_code: err.kind.toUpperCase(),
      error_message: err.message,
    });
  } finally {
    clearTimeout(timer);
  }
}

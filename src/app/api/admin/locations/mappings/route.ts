import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { getRepository } from "@/lib/storage";
import { PROVIDERS } from "@/lib/types/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UpsertMappingSchema = z.object({
  district_code: z.string().regex(/^\d{6}$/),
  provider: z.enum(PROVIDERS),
  vendor_location_id: z.string().trim().min(1).max(120),
  vendor_label: z.string().trim().max(200).nullable().optional(),
  postal_code: z.string().trim().max(10).nullable().optional(),
  verified: z.boolean().optional(),
});

const DeleteMappingSchema = z.object({
  district_code: z.string().regex(/^\d{6}$/),
  provider: z.enum(PROVIDERS),
});

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const q = url.searchParams.get("q")?.trim() || undefined;
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(limitRaw, 1), 200)
    : 100;

  const repo = getRepository();
  const mappings = await repo.listVendorLocationMappings(q, limit);
  return NextResponse.json({
    success: true,
    count: mappings.length,
    data: mappings,
  });
}

export async function POST(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: { code: "INVALID_JSON", message: "Invalid JSON" } },
      { status: 400 }
    );
  }

  const parsed = UpsertMappingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid location mapping payload",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const saved = await repo.upsertVendorLocationMapping({
    district_code: parsed.data.district_code,
    provider: parsed.data.provider,
    vendor_location_id: parsed.data.vendor_location_id,
    vendor_label: parsed.data.vendor_label ?? null,
    postal_code: parsed.data.postal_code ?? null,
    confidence: 1,
    verified: parsed.data.verified ?? true,
  });

  await getCacheClient().del(
    cacheKeys.locationMapping(parsed.data.provider, parsed.data.district_code)
  );

  return NextResponse.json({ success: true, data: saved });
}

export async function DELETE(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: { code: "INVALID_JSON", message: "Invalid JSON" } },
      { status: 400 }
    );
  }

  const parsed = DeleteMappingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "VALIDATION_ERROR", message: "Invalid delete payload" },
      },
      { status: 400 }
    );
  }

  const repo = getRepository();
  await repo.deleteVendorLocationMapping(
    parsed.data.district_code,
    parsed.data.provider
  );
  await getCacheClient().del(
    cacheKeys.locationMapping(parsed.data.provider, parsed.data.district_code)
  );

  return NextResponse.json({ success: true });
}

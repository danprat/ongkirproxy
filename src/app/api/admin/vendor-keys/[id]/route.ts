import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { encryptSecret, maskSecret } from "@/lib/crypto";
import { getRepository } from "@/lib/storage";
import {
  KEY_STATUSES,
  MOCK_BEHAVIORS,
  type PublicVendorApiKey,
  type VendorApiKey,
} from "@/lib/types/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toPublicVendorKey(key: VendorApiKey): PublicVendorApiKey {
  const { encrypted_key: _omit, ...rest } = key;
  void _omit;
  return rest;
}

const PatchVendorKeySchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  api_key: z.string().trim().min(4).max(512).optional(),
  status: z.enum(KEY_STATUSES).optional(),
  priority: z.number().int().min(1).max(1000).optional(),
  daily_limit: z.number().int().positive().nullable().optional(),
  monthly_limit: z.number().int().positive().nullable().optional(),
  mock_behavior: z.enum(MOCK_BEHAVIORS).optional(),
  reset_cooldown: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: { code: "INVALID_JSON", message: "Invalid JSON" } },
      { status: 400 }
    );
  }

  const parsed = PatchVendorKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid update payload",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const existing = await repo.getVendorKeyById(id);
  if (!existing) {
    return NextResponse.json(
      { success: false, error: { code: "NOT_FOUND", message: "Vendor key not found" } },
      { status: 404 }
    );
  }

  const d = parsed.data;
  const cache = getCacheClient();
  if (d.reset_cooldown) {
    await cache.del(cacheKeys.keyCooldown(existing.provider, existing.id));
  }

  const updated = await repo.updateVendorKey(id, {
    ...(d.label !== undefined ? { label: d.label } : {}),
    ...(d.api_key !== undefined
      ? {
          encrypted_key: encryptSecret(d.api_key),
          key_masked: maskSecret(d.api_key),
        }
      : {}),
    ...(d.status !== undefined ? { status: d.status } : {}),
    ...(d.reset_cooldown
      ? {
          status: d.status ?? "active",
          cooldown_until: null,
          last_error: null,
          last_error_at: null,
        }
      : {}),
    ...(d.priority !== undefined ? { priority: d.priority } : {}),
    ...(d.daily_limit !== undefined ? { daily_limit: d.daily_limit } : {}),
    ...(d.monthly_limit !== undefined ? { monthly_limit: d.monthly_limit } : {}),
    ...(d.mock_behavior !== undefined
      ? { metadata: { ...existing.metadata, mock_behavior: d.mock_behavior } }
      : {}),
  });

  if (!updated) {
    return NextResponse.json(
      { success: false, error: { code: "NOT_FOUND", message: "Vendor key not found" } },
      { status: 404 }
    );
  }

  return NextResponse.json({ success: true, data: toPublicVendorKey(updated) });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const repo = getRepository();
  const existing = await repo.getVendorKeyById(id);
  if (!existing) {
    return NextResponse.json(
      { success: false, error: { code: "NOT_FOUND", message: "Vendor key not found" } },
      { status: 404 }
    );
  }

  await getCacheClient().del(cacheKeys.keyCooldown(existing.provider, existing.id));
  await repo.deleteVendorKey(id);
  return NextResponse.json({ success: true });
}

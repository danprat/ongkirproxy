import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { getRepository } from "@/lib/storage";
import {
  PROVIDERS,
  type ClientApiKey,
  type PublicClientApiKey,
} from "@/lib/types/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toPublicClientKey(key: ClientApiKey): PublicClientApiKey {
  const { key_hash: _omit, ...rest } = key;
  void _omit;
  return rest;
}

const PatchClientKeySchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  status: z.enum(["active", "revoked"]).optional(),
  rate_limit_per_min: z.number().int().min(1).max(10000).optional(),
  allowed_providers: z.array(z.enum(PROVIDERS)).nullable().optional(),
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

  const parsed = PatchClientKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid client key update payload",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const updated = await repo.updateClientKey(id, parsed.data);
  if (!updated) {
    return NextResponse.json(
      { success: false, error: { code: "NOT_FOUND", message: "Client key not found" } },
      { status: 404 }
    );
  }

  await getCacheClient().del(cacheKeys.clientKeyAuth(updated.key_hash));

  return NextResponse.json({
    success: true,
    data: toPublicClientKey(updated),
  });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const repo = getRepository();
  const all = await repo.listClientKeys();
  const existing = all.find((k) => k.id === id);

  const deleted = await repo.deleteClientKey(id);
  if (!deleted) {
    return NextResponse.json(
      { success: false, error: { code: "NOT_FOUND", message: "Client key not found" } },
      { status: 404 }
    );
  }

  if (existing) {
    await getCacheClient().del(cacheKeys.clientKeyAuth(existing.key_hash));
  }

  return NextResponse.json({ success: true });
}

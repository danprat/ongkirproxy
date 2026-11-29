import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { generateClientApiKey } from "@/lib/crypto";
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

const CreateClientKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
  rate_limit_per_min: z.number().int().min(1).max(10000).optional(),
  allowed_providers: z.array(z.enum(PROVIDERS)).nullable().optional(),
});

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const repo = getRepository();
  const keys = await repo.listClientKeys();
  return NextResponse.json({
    success: true,
    data: keys.map(toPublicClientKey),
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

  const parsed = CreateClientKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid client key payload",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 }
    );
  }

  const generated = generateClientApiKey();
  const repo = getRepository();
  const created = await repo.createClientKey({
    name: parsed.data.name,
    key_prefix: generated.prefix,
    key_hash: generated.hash,
    rate_limit_per_min: parsed.data.rate_limit_per_min ?? 60,
    allowed_providers: parsed.data.allowed_providers ?? null,
    created_by: auth.session.userId,
  });

  return NextResponse.json(
    {
      success: true,
      data: toPublicClientKey(created),
      plaintext_key: generated.plaintext,
    },
    { status: 201 }
  );
}

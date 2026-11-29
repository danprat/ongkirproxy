import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { encryptSecret, maskSecret } from "@/lib/crypto";
import { getRepository } from "@/lib/storage";
import {
  MOCK_BEHAVIORS,
  PROVIDERS,
  type ProviderId,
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

const CreateVendorKeySchema = z.object({
  provider: z.enum(PROVIDERS),
  label: z.string().trim().min(1).max(80),
  api_key: z.string().trim().min(4).max(512),
  priority: z.number().int().min(1).max(1000).optional(),
  daily_limit: z.number().int().positive().nullable().optional(),
  monthly_limit: z.number().int().positive().nullable().optional(),
  mock_behavior: z.enum(MOCK_BEHAVIORS).optional(),
});

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const providerParam = url.searchParams.get("provider")?.trim() as
    | ProviderId
    | undefined;
  if (providerParam && !PROVIDERS.includes(providerParam)) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "INVALID_PROVIDER", message: "Invalid provider filter" },
      },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const cache = getCacheClient();
  const keys = await repo.listVendorKeys(providerParam);

  const enriched = await Promise.all(
    keys.map(async (k) => {
      const pub = toPublicVendorKey(k);
      const cdTtl = await cache.ttl(cacheKeys.keyCooldown(k.provider, k.id));
      const dayUsage = await cache.get<number>(cacheKeys.dailyQuota(k.id));
      return {
        ...pub,
        redis_cooldown_ttl_sec: cdTtl > 0 ? cdTtl : 0,
        live_usage_today: dayUsage ?? k.usage_today,
      };
    })
  );

  return NextResponse.json({ success: true, data: enriched });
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

  const parsed = CreateVendorKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid vendor API key payload",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const created = await repo.createVendorKey({
    provider: parsed.data.provider,
    label: parsed.data.label,
    encrypted_key: encryptSecret(parsed.data.api_key),
    key_masked: maskSecret(parsed.data.api_key),
    priority: parsed.data.priority ?? 100,
    daily_limit: parsed.data.daily_limit ?? null,
    monthly_limit: parsed.data.monthly_limit ?? null,
    metadata: {
      mock_behavior: parsed.data.mock_behavior ?? "default",
    },
  });

  return NextResponse.json(
    { success: true, data: toPublicVendorKey(created) },
    { status: 201 }
  );
}

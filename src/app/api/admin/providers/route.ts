import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { getCacheClient } from "@/lib/cache";
import { getRuntimeConfig } from "@/lib/config";
import { getProviderCircuitState } from "@/lib/engine/circuit-breaker";
import { getRepository } from "@/lib/storage";
import { PROVIDERS, ROTATION_STRATEGIES } from "@/lib/types/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UpdateProviderSchema = z.object({
  provider: z.enum(PROVIDERS).optional(),
  enabled: z.boolean().optional(),
  rotation_strategy: z.enum(ROTATION_STRATEGIES).optional(),
  timeout_ms: z.number().int().min(500).max(15000).optional(),
  base_url: z
    .string()
    .trim()
    .max(300)
    .refine(
      (v) => v === "" || /^https?:\/\/.+/.test(v),
      "base_url must be empty or start with http:// or https://"
    )
    .optional(),
  ordered_providers: z.array(z.enum(PROVIDERS)).length(PROVIDERS.length).optional(),
});

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const repo = getRepository();
  const cache = getCacheClient();
  const cfg = getRuntimeConfig();
  const providers = await repo.listProviderConfigs();

  const enriched = await Promise.all(
    providers.map(async (p) => ({
      ...p,
      circuit_breaker:
        p.provider === "openresi"
          ? await getProviderCircuitState(p.provider, cache)
          : undefined,
      has_env_key:
        p.provider === "openresi" ? Boolean(cfg.openresiApiKey) : undefined,
    }))
  );

  return NextResponse.json({ success: true, data: enriched });
}

export async function PATCH(request: Request) {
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

  const parsed = UpdateProviderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid provider update payload",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 }
    );
  }

  const repo = getRepository();
  const {
    ordered_providers,
    provider,
    enabled,
    rotation_strategy,
    timeout_ms,
    base_url,
  } = parsed.data;

  if (ordered_providers) {
    const unique = new Set(ordered_providers);
    if (unique.size !== PROVIDERS.length) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "ordered_providers must contain each provider once",
          },
        },
        { status: 400 }
      );
    }
    const reordered = await repo.reorderProviders(ordered_providers);
    return NextResponse.json({ success: true, data: reordered });
  }

  if (!provider) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Specify provider or ordered_providers",
        },
      },
      { status: 400 }
    );
  }

  const updated = await repo.updateProviderConfig(provider, {
    ...(enabled !== undefined ? { enabled } : {}),
    ...(rotation_strategy !== undefined ? { rotation_strategy } : {}),
    ...(timeout_ms !== undefined ? { timeout_ms } : {}),
    ...(base_url !== undefined
      ? { base_url: base_url.replace(/\/+$/, "") }
      : {}),
  });

  return NextResponse.json({ success: true, data: updated });
}

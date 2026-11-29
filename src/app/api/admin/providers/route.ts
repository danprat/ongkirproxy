import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { getRepository } from "@/lib/storage";
import { PROVIDERS, ROTATION_STRATEGIES } from "@/lib/types/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UpdateProviderSchema = z.object({
  provider: z.enum(PROVIDERS).optional(),
  enabled: z.boolean().optional(),
  rotation_strategy: z.enum(ROTATION_STRATEGIES).optional(),
  timeout_ms: z.number().int().min(500).max(15000).optional(),
  ordered_providers: z.array(z.enum(PROVIDERS)).length(3).optional(),
});

export async function GET() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const repo = getRepository();
  const providers = await repo.listProviderConfigs();
  return NextResponse.json({ success: true, data: providers });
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
  const { ordered_providers, provider, enabled, rotation_strategy, timeout_ms } =
    parsed.data;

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
  });

  return NextResponse.json({ success: true, data: updated });
}

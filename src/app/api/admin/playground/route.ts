import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-auth";
import {
  OrchestratorError,
  calculateUnifiedRates,
} from "@/lib/engine/failover-orchestrator";
import { RateRequestSchema } from "@/lib/types/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const parsed = RateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid playground request payload",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 }
    );
  }

  try {
    const result = await calculateUnifiedRates(parsed.data, {
      endpoint: "/api/admin/playground",
    });
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof OrchestratorError) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: err.code,
            message: err.message,
            fallback_chain: err.fallbackChain,
          },
        },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: (err as Error)?.message ?? "Unexpected error",
        },
      },
      { status: 500 }
    );
  }
}

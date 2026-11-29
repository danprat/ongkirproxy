import { NextResponse } from "next/server";
import { authenticateClientRequest } from "@/lib/auth/client-auth";
import {
  OrchestratorError,
  calculateUnifiedRates,
} from "@/lib/engine/failover-orchestrator";
import { PROVIDERS, RateRequestSchema, type ProviderId } from "@/lib/types/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await authenticateClientRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "INVALID_JSON",
          message: "Request body must be valid JSON",
        },
      },
      { status: 400, headers: auth.rateLimitHeaders }
    );
  }

  const parsed = RateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid shipping rate request payload",
          details: parsed.error.flatten(),
        },
      },
      { status: 400, headers: auth.rateLimitHeaders }
    );
  }

  const headerProvider = request.headers.get("x-provider")?.trim();
  const payload = { ...parsed.data };
  if (headerProvider && !payload.provider) {
    if (!PROVIDERS.includes(headerProvider as ProviderId)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "INVALID_PROVIDER",
            message: `Invalid x-provider header '${headerProvider}'. Allowed: ${PROVIDERS.join(", ")}`,
          },
        },
        { status: 400, headers: auth.rateLimitHeaders }
      );
    }
    payload.provider = headerProvider as ProviderId;
  }

  try {
    const result = await calculateUnifiedRates(payload, {
      clientKeyId: auth.clientKey.id,
      allowedProviders: auth.clientKey.allowed_providers,
      endpoint: "/api/v1/rates",
    });

    return NextResponse.json(result, {
      status: 200,
      headers: auth.rateLimitHeaders,
    });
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
        { status: err.statusCode, headers: auth.rateLimitHeaders }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: (err as Error)?.message ?? "Unexpected proxy error",
        },
      },
      { status: 500, headers: auth.rateLimitHeaders }
    );
  }
}

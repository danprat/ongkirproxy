import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { getCacheClient } from "@/lib/cache";
import {
  getProviderCircuitState,
  resetProviderCircuit,
} from "@/lib/engine/circuit-breaker";
import { PROVIDERS, type ProviderId } from "@/lib/types/domain";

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
  const cache = getCacheClient();
  await resetProviderCircuit(provider, cache);
  const circuit_breaker = await getProviderCircuitState(provider, cache);

  return NextResponse.json({
    success: true,
    provider,
    circuit_breaker,
  });
}

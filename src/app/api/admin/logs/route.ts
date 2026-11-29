import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { getRepository } from "@/lib/storage";
import { PROVIDERS, type ProviderId } from "@/lib/types/domain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);
  const providerParam = url.searchParams.get("provider")?.trim() as
    | ProviderId
    | undefined;
  const cachedParam = url.searchParams.get("cached");
  const statusParam = url.searchParams.get("status") as
    | "success"
    | "error"
    | null;
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
  const offsetRaw = Number.parseInt(url.searchParams.get("offset") ?? "0", 10);

  const repo = getRepository();
  const logs = await repo.listRequestLogs({
    provider:
      providerParam && PROVIDERS.includes(providerParam)
        ? providerParam
        : undefined,
    cached:
      cachedParam === "true" ? true : cachedParam === "false" ? false : undefined,
    status:
      statusParam === "success" || statusParam === "error"
        ? statusParam
        : undefined,
    limit: Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 200) : 50,
    offset: Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0,
  });

  return NextResponse.json({
    success: true,
    count: logs.length,
    data: logs,
  });
}

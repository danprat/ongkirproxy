import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/admin-auth";
import {
  authenticateClientRequest,
  extractClientApiKey,
} from "@/lib/auth/client-auth";
import { cacheKeys, getCacheClient, getCachedLocationData } from "@/lib/cache";
import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  let headers: Record<string, string> = {};
  if (extractClientApiKey(request)) {
    const auth = await authenticateClientRequest(request);
    if (!auth.ok) return auth.response;
    headers = auth.rateLimitHeaders;
  } else {
    const admin = await getAdminSession();
    if (!admin) {
      return NextResponse.json(
        {
          success: false,
          error: { code: "UNAUTHORIZED", message: "Missing x-api-key header" },
        },
        { status: 401 }
      );
    }
  }

  const url = new URL(request.url);
  const provinceCode = url.searchParams.get("province_code")?.trim() || undefined;
  const repo = getRepository();
  const cache = getCacheClient();
  const regencies = await getCachedLocationData(
    cacheKeys.locationsRegencies(provinceCode),
    cache,
    () => repo.listRegencies(provinceCode)
  );

  return NextResponse.json(
    { success: true, count: regencies.length, data: regencies },
    {
      status: 200,
      headers: {
        ...headers,
        "Cache-Control": "private, max-age=300",
      },
    }
  );
}

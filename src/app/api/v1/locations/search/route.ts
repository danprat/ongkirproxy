import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/admin-auth";
import {
  authenticateClientRequest,
  extractClientApiKey,
} from "@/lib/auth/client-auth";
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
  const q = (url.searchParams.get("q") ?? "").trim();
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? "15", 10);
  const limit = Number.isFinite(limitRaw)
    ? Math.min(Math.max(limitRaw, 1), 50)
    : 15;

  if (q.length < 2) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Query parameter 'q' must be at least 2 characters",
        },
      },
      { status: 400, headers }
    );
  }

  const repo = getRepository();
  const items = await repo.searchLocations(q, limit);

  return NextResponse.json(
    {
      success: true,
      count: items.length,
      data: items.map((d) => ({
        district_code: d.code,
        district_name: d.name,
        regency_code: d.regency_code,
        regency_name: d.regency_name,
        province_code: d.province_code,
        province_name: d.province_name,
        postal_codes: d.postal_codes,
        latitude: d.latitude,
        longitude: d.longitude,
        label: `${d.name}, ${d.regency_name}, ${d.province_name}`,
      })),
    },
    { status: 200, headers }
  );
}

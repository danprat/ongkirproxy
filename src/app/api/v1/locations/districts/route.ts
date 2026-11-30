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
  const regencyCode = url.searchParams.get("regency_code")?.trim() || undefined;
  const limitRaw = url.searchParams.get("limit");
  const offsetRaw = Number.parseInt(url.searchParams.get("offset") ?? "0", 10);
  const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;

  const parsedLimit =
    limitRaw !== null ? Number.parseInt(limitRaw, 10) : Number.NaN;
  const explicitLimit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), 500)
    : undefined;
  const boundedLimit = explicitLimit ?? 100;

  const repo = getRepository();
  const cache = getCacheClient();

  const districts = regencyCode
    ? explicitLimit === undefined && offset === 0
      ? await getCachedLocationData(
          cacheKeys.locationsDistricts(regencyCode),
          cache,
          () => repo.listDistricts(regencyCode)
        )
      : await repo.listDistricts(regencyCode, {
          limit: boundedLimit,
          offset,
        })
    : await getCachedLocationData(
        cacheKeys.locationsDistrictsPage(boundedLimit, offset),
        cache,
        () => repo.listDistricts(undefined, { limit: boundedLimit, offset })
      );

  return NextResponse.json(
    {
      success: true,
      count: districts.length,
      ...(regencyCode
        ? {}
        : { pagination: { limit: boundedLimit, offset } }),
      data: districts.map((d) => ({
        district_code: d.code,
        district_name: d.name,
        regency_code: d.regency_code,
        regency_name: d.regency_name,
        province_code: d.province_code,
        province_name: d.province_name,
        postal_codes: d.postal_codes,
        latitude: d.latitude,
        longitude: d.longitude,
      })),
    },
    {
      status: 200,
      headers: {
        ...headers,
        "Cache-Control": "private, max-age=300",
      },
    }
  );
}

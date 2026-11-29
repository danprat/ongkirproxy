import { NextResponse } from "next/server";
import { buildOpenApiSpec } from "@/lib/openapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin = `${url.protocol}//${url.host}`;
  return NextResponse.json(buildOpenApiSpec(origin), {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}

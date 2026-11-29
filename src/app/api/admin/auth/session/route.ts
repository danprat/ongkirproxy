import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/admin-auth";
import { getRuntimeConfig } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getRuntimeConfig();
  const session = await getAdminSession();

  return NextResponse.json({
    authenticated: Boolean(session),
    session,
    vendorMode: cfg.vendorMode,
  });
}

import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/auth/admin-auth";
import { getRuntimeConfig } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const cfg = getRuntimeConfig();
  const session = await getAdminSession();
  const isDefaultLocalCreds =
    cfg.adminEmail === "admin@ongkirproxy.local" &&
    cfg.adminPassword === "admin123456";

  return NextResponse.json({
    authenticated: Boolean(session),
    session,
    vendorMode: cfg.vendorMode,
    showDefaultHint: isDefaultLocalCreds,
  });
}

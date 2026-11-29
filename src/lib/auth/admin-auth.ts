import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getRuntimeConfig } from "../config";
import { signSessionToken, verifySessionToken } from "../crypto";

export const ADMIN_SESSION_COOKIE = "ongkir_admin_session";

export interface AdminSession {
  email: string;
  userId: string;
}

export async function getAdminSession(): Promise<AdminSession | null> {
  const cfg = getRuntimeConfig();
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_SESSION_COOKIE)?.value;
  if (!token) return null;

  const verified = verifySessionToken<{
    email: string;
    userId: string;
    role: string;
  }>(token, cfg.adminSessionSecret);
  if (!verified || verified.role !== "admin") return null;

  return {
    email: verified.email,
    userId: verified.userId,
  };
}

export async function requireAdmin(): Promise<
  { ok: true; session: AdminSession } | { ok: false; response: NextResponse }
> {
  const session = await getAdminSession();
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: {
            code: "ADMIN_UNAUTHORIZED",
            message: "Admin authentication required",
          },
        },
        { status: 401 }
      ),
    };
  }
  return { ok: true, session };
}

export function createAdminSessionToken(email: string): string {
  const cfg = getRuntimeConfig();
  return signSessionToken(
    {
      email,
      userId: "admin",
      role: "admin",
    },
    cfg.adminSessionSecret,
    60 * 60 * 24
  );
}

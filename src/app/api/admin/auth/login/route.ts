import { NextResponse } from "next/server";
import { z } from "zod";
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
} from "@/lib/auth/admin-auth";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { getRuntimeConfig } from "@/lib/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function extractClientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) {
    return fwd.split(",")[0].trim() || "unknown";
  }
  return request.headers.get("x-real-ip")?.trim() || "local";
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: { code: "INVALID_JSON", message: "Invalid JSON" } },
      { status: 400 }
    );
  }

  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Valid email and password required",
        },
      },
      { status: 400 }
    );
  }

  const cache = getCacheClient();
  const ip = extractClientIp(request);
  const rlKey = cacheKeys.loginRateLimit(ip);
  const attempts = (await cache.get<number>(rlKey)) ?? 0;

  if (attempts >= 10) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "TOO_MANY_ATTEMPTS",
          message: "Too many failed login attempts. Try again in 15 minutes.",
        },
      },
      {
        status: 429,
        headers: { "Retry-After": "900" },
      }
    );
  }

  const cfg = getRuntimeConfig();
  if (
    parsed.data.email.toLowerCase() !== cfg.adminEmail.toLowerCase() ||
    parsed.data.password !== cfg.adminPassword
  ) {
    await cache.incrWithTtl(rlKey, 900);
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password",
        },
      },
      { status: 401 }
    );
  }

  await cache.del(rlKey);

  const token = createAdminSessionToken(cfg.adminEmail);
  const res = NextResponse.json({
    success: true,
    user: {
      email: cfg.adminEmail,
      userId: "admin",
    },
  });

  const isHttps =
    request.url.startsWith("https://") ||
    request.headers.get("x-forwarded-proto") === "https";

  res.cookies.set(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttps,
    maxAge: 60 * 60 * 24,
  });

  return res;
}

import { NextResponse } from "next/server";
import { cacheKeys, getCacheClient, type CacheClient } from "../cache";
import { hashApiKey } from "../crypto";
import { getRepository, type Repository } from "../storage";
import type { ClientApiKey } from "../types/domain";

export interface ClientAuthSuccess {
  ok: true;
  clientKey: ClientApiKey;
  rateLimitHeaders: Record<string, string>;
}

export interface ClientAuthFailure {
  ok: false;
  response: NextResponse;
}

export type ClientAuthResult = ClientAuthSuccess | ClientAuthFailure;

export function extractClientApiKey(request: Request): string | null {
  const xApiKey = request.headers.get("x-api-key")?.trim();
  if (xApiKey) return xApiKey;

  const authHeader = request.headers.get("authorization")?.trim();
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  return null;
}

export async function authenticateClientRequest(
  request: Request,
  deps?: { repo?: Repository; cache?: CacheClient }
): Promise<ClientAuthResult> {
  const rawKey = extractClientApiKey(request);
  if (!rawKey) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: {
            code: "UNAUTHORIZED",
            message: "Missing x-api-key header",
          },
        },
        { status: 401 }
      ),
    };
  }

  const repo = deps?.repo ?? getRepository();
  const cache = deps?.cache ?? getCacheClient();
  const keyHash = hashApiKey(rawKey);
  const authCacheKey = cacheKeys.clientKeyAuth(keyHash);

  let clientKey = await cache.get<ClientApiKey>(authCacheKey);
  if (!clientKey) {
    clientKey = await repo.findClientKeyByHash(keyHash);
    if (clientKey) {
      await cache.set(authCacheKey, clientKey, 300);
    }
  }

  if (!clientKey || clientKey.status !== "active") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: {
            code: "INVALID_API_KEY",
            message: "Client API key is invalid or revoked",
          },
        },
        { status: 401 }
      ),
    };
  }

  const nowMs = Date.now();
  const rateKey = cacheKeys.clientRateLimit(clientKey.id, nowMs);
  const count = await cache.incrWithTtl(rateKey, 65);
  const limit = clientKey.rate_limit_per_min;
  const remaining = Math.max(0, limit - count);
  const resetAt = Math.ceil((Math.floor(nowMs / 60_000) + 1) * 60);

  const rateLimitHeaders: Record<string, string> = {
    "X-RateLimit-Limit": String(limit),
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Reset": String(resetAt),
  };

  if (count > limit) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: `Rate limit of ${limit} requests/minute exceeded`,
          },
        },
        {
          status: 429,
          headers: {
            ...rateLimitHeaders,
            "Retry-After": "60",
          },
        }
      ),
    };
  }

  void repo.touchClientKeyUsage(clientKey.id).catch(() => undefined);

  return {
    ok: true,
    clientKey,
    rateLimitHeaders,
  };
}

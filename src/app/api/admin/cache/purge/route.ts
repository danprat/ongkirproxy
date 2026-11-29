import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin-auth";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const repo = getRepository();
  const cache = getCacheClient();

  const [newEpoch, purgedL2] = await Promise.all([
    repo.bumpCacheEpoch(),
    repo.purgeL2RateCache(),
  ]);

  await cache.set(cacheKeys.cacheEpoch(), newEpoch, 300);

  return NextResponse.json({
    success: true,
    new_epoch: newEpoch,
    purged_l2_entries: purgedL2,
  });
}

import { TursoRepository } from "./turso-repository";
import type { Repository } from "./types";

const GLOBAL_REPO_KEY = "__ongkirProxyTursoRepository";

export function getRepository(): Repository {
  const g = globalThis as unknown as Record<string, Repository | undefined>;
  if (g[GLOBAL_REPO_KEY]) {
    return g[GLOBAL_REPO_KEY]!;
  }

  const repo = new TursoRepository();
  g[GLOBAL_REPO_KEY] = repo;
  return repo;
}

export type {
  CachedRoutePayload,
  L2RateCacheEntry,
  OverviewStats,
  Repository,
} from "./types";
export { DEMO_CLIENT_API_KEY, TursoRepository } from "./turso-repository";

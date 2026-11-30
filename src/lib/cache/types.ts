export interface PipelineReadAndRateLimitResult {
  rateCount: number;
  values: Array<unknown | null>;
}

export interface CacheClient {
  readonly backendName: "memory" | "upstash";
  get<T>(key: string): Promise<T | null>;
  set<T>(key: string, value: T, ttlSec: number): Promise<void>;
  del(key: string): Promise<void>;
  incr(key: string): Promise<number>;
  incrWithTtl(key: string, ttlSec: number): Promise<number>;
  ttl(key: string): Promise<number>;
  mget<T>(keys: string[]): Promise<Array<T | null>>;
  pipelineIncrAndGet(
    rateKey: string,
    rateTtlSec: number,
    getKeys: string[]
  ): Promise<PipelineReadAndRateLimitResult>;
  ping(): Promise<boolean>;
  isDegraded?: () => boolean;
}

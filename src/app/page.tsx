import Link from "next/link";
import {
  Activity,
  ArrowRight,
  BookOpen,
  Cpu,
  Database,
  Layers,
  ShieldCheck,
  Terminal,
  Zap,
} from "lucide-react";
import { cacheKeys, getCacheClient } from "@/lib/cache";
import { getRuntimeConfig } from "@/lib/config";
import { getRepository } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const cfg = getRuntimeConfig();
  const repo = getRepository();
  const cache = getCacheClient();

  const [providers, keys] = await Promise.all([
    repo.listProviderConfigs(),
    repo.listVendorKeys(),
  ]);

  const providerCards = await Promise.all(
    providers.map(async (p) => {
      const pKeys = keys.filter((k) => k.provider === p.provider);
      let activeCount = 0;
      let cooldownCount = 0;
      for (const k of pKeys) {
        const cd = await cache.get<string>(
          cacheKeys.keyCooldown(p.provider, k.id)
        );
        if (k.status === "active" && !cd) activeCount += 1;
        else if (cd || k.status === "cooldown") cooldownCount += 1;
      }
      return {
        ...p,
        totalKeys: pKeys.length,
        activeCount,
        cooldownCount,
      };
    })
  );

  const curlSnippet = `curl -X POST http://localhost:3000/api/v1/rates \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ongkir_test_demo_key_12345" \\
  -d '{
    "origin": { "district_code": "317405" },
    "destination": { "district_code": "327301" },
    "weight_grams": 1000,
    "couriers": ["jne", "sicepat", "jnt"]
  }'`;

  return (
    <div className="min-h-screen bg-[#020617] text-[#F8FAFC]">
      <header className="border-b border-[#334155]/70 bg-[#020617]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <span className="font-mono text-base font-semibold tracking-tight text-white">
                OngkirProxy
              </span>
              <span className="ml-2 rounded border border-[#334155] bg-[#1A1E2F] px-2 py-0.5 font-mono text-[11px] text-slate-300">
                v1.0
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-3">
            <Link
              href="/docs"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0E1223] px-3 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <BookOpen className="h-4 w-4 text-slate-400" />
              API Docs
            </Link>
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#22C55E] px-3.5 py-2 text-sm font-semibold text-[#020617] transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              Ops Console
              <ArrowRight className="h-4 w-4" />
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        {/* Hero */}
        <section className="grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-7">
            <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300">
              <Activity className="h-3.5 w-3.5" />
              <span>
                Runtime: {repo.backendName.toUpperCase()} +{" "}
                {cache.backendName.toUpperCase()} •{" "}
                {cfg.vendorMode.toUpperCase()} MODE
              </span>
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-white sm:text-4xl lg:text-5xl">
              Unified Indonesia Shipping Rate Proxy
            </h1>
            <p className="mt-4 max-w-2xl text-base text-[#94A3B8] sm:text-lg">
              One normalized REST API across{" "}
              <span className="text-slate-200">RajaOngkir Komerce V2</span>,{" "}
              <span className="text-slate-200">Biteship V1</span>, and{" "}
              <span className="text-slate-200">api.co.id V2</span> — featuring
              encrypted multi-API key rotation, automatic inter-vendor failover,
              Kemendagri canonical locations, and Redis rate caching.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link
                href="/admin"
                className="inline-flex items-center gap-2 rounded-lg bg-[#22C55E] px-5 py-2.5 text-sm font-semibold text-[#020617] transition hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400"
              >
                Open Admin & Playground
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/docs"
                className="inline-flex items-center gap-2 rounded-lg border border-[#334155] bg-[#0E1223] px-5 py-2.5 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-slate-400"
              >
                <BookOpen className="h-4 w-4 text-emerald-400" />
                Explore OpenAPI Reference
              </Link>
              <Link
                href="/api/v1/health"
                className="inline-flex items-center gap-2 rounded-lg border border-[#334155] bg-[#0E1223] px-4 py-2.5 font-mono text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
              >
                GET /api/v1/health
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
              <div className="flex items-center justify-between border-b border-[#334155] bg-[#1A1E2F] px-4 py-2.5">
                <div className="flex items-center gap-2 font-mono text-xs text-slate-300">
                  <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Quickstart Request</span>
                </div>
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                  POST /api/v1/rates
                </span>
              </div>
              <pre className="overflow-x-auto p-4 font-mono text-xs leading-relaxed text-slate-200">
                <code>{curlSnippet}</code>
              </pre>
            </div>
          </div>
        </section>

        {/* Vendor Pool Live Status */}
        <section className="mt-12">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-white">
              Live Vendor Failover Chain
            </h2>
            <span className="font-mono text-xs text-[#94A3B8]">
              Budget: {cfg.totalTimeoutBudgetMs}ms max •{" "}
              {cfg.defaultVendorTimeoutMs}ms/attempt
            </span>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {providerCards.map((p) => (
              <div
                key={p.provider}
                className="rounded-xl border border-[#334155] bg-[#0E1223] p-5 transition hover:border-slate-500"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <span className="font-mono text-xs text-[#94A3B8]">
                      PRIORITY #{p.priority}
                    </span>
                    <h3 className="mt-1 text-base font-semibold text-white">
                      {p.display_name}
                    </h3>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-medium ${
                      p.enabled
                        ? "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : "border border-slate-600 bg-slate-800 text-slate-400"
                    }`}
                  >
                    {p.enabled ? "ENABLED" : "DISABLED"}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-[#334155]/70 bg-[#1A1E2F] p-3 text-center">
                  <div>
                    <div className="font-mono text-lg font-semibold text-emerald-400">
                      {p.activeCount}
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">Active Keys</div>
                  </div>
                  <div>
                    <div className="font-mono text-lg font-semibold text-amber-400">
                      {p.cooldownCount}
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">Cooldown</div>
                  </div>
                  <div>
                    <div className="font-mono text-lg font-semibold text-slate-200">
                      {p.totalKeys}
                    </div>
                    <div className="text-[11px] text-[#94A3B8]">Total Pool</div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap gap-2 font-mono text-[11px] text-slate-300">
                  <span className="rounded bg-[#1A1E2F] px-2 py-0.5">
                    strategy: {p.rotation_strategy}
                  </span>
                  {p.supports_instant && (
                    <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-sky-300">
                      instant-capable
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Architecture highlights */}
        <section className="mt-12 grid gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-5">
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
            <h3 className="mt-3 text-sm font-semibold text-white">
              2-Level Failover & AES-256-GCM Vault
            </h3>
            <p className="mt-1.5 text-sm text-[#94A3B8]">
              Rotates through active encrypted keys inside each vendor on 429
              cooldowns, then automatically fails over to the next vendor in
              priority order.
            </p>
          </div>
          <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-5">
            <Database className="h-5 w-5 text-emerald-400" />
            <h3 className="mt-3 text-sm font-semibold text-white">
              Canonical Kemendagri + Lazy Mapping
            </h3>
            <p className="mt-1.5 text-sm text-[#94A3B8]">
              Accepts 6-digit district codes or 5-digit postal codes and lazily
              resolves + caches RajaOngkir &amp; Biteship area IDs in Postgres
              and Redis.
            </p>
          </div>
          <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-5">
            <Zap className="h-5 w-5 text-emerald-400" />
            <h3 className="mt-3 text-sm font-semibold text-white">
              Capability Routing &amp; Hot Cache
            </h3>
            <p className="mt-1.5 text-sm text-[#94A3B8]">
              Routes GoSend/Grab instant deliveries directly to Biteship, caches
              regular rates for 6 hours (60s instant), and runs cleanly on
              Vercel.
            </p>
          </div>
        </section>

        <footer className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-[#334155]/70 pt-6 text-xs text-[#94A3B8]">
          <div className="flex items-center gap-2 font-mono">
            <Cpu className="h-3.5 w-3.5" />
            <span>OngkirProxy • Next.js App Router + Supabase + Upstash Redis</span>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/docs" className="hover:text-white">
              OpenAPI Reference
            </Link>
            <Link href="/api/openapi.json" className="hover:text-white">
              openapi.json
            </Link>
            <Link href="/admin" className="hover:text-white">
              Admin Console
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}

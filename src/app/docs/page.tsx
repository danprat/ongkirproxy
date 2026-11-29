import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  Bot,
  Database,
  FileJson,
  FileText,
  KeyRound,
  Layers,
  MapPin,
  ShieldAlert,
  Zap,
} from "lucide-react";
import {
  CopySnippetButton,
  QuickstartCodeTabs,
  RateRequestExamplesTabs,
} from "@/components/docs/DocsInteractive";
import {
  AI_TOOL_DEFINITIONS,
  ERROR_REFERENCE,
  LOCATION_INPUT_MODES,
  buildLlmsFullMarkdown,
  resolveRequestOrigin,
} from "@/lib/docs-content";
import { SAMPLE_RATE_RESPONSE, buildOpenApiSpec } from "@/lib/openapi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "API Reference & AI Agent Guide — OngkirProxy",
  description:
    "SSR API Documentation & AI Agent integration guide for OngkirProxy (OpenAPI 3.1.0, /llms.txt, /llms-full.txt, 7,285 Kemendagri districts + 83,762 villages).",
  alternates: {
    types: {
      "text/plain": "/llms.txt",
      "text/markdown": "/llms-full.txt",
    },
  },
};

interface OpenApiParam {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  example?: unknown;
  schema?: { type?: string; enum?: string[] };
}

interface OpenApiOp {
  operationId?: string;
  summary?: string;
  description?: string;
  security?: Array<Record<string, unknown>>;
  parameters?: OpenApiParam[];
  requestBody?: {
    content?: {
      "application/json"?: {
        example?: unknown;
        examples?: Record<string, { summary?: string; value?: unknown }>;
      };
    };
  };
  responses?: Record<string, { description?: string }>;
}

const TOC_ITEMS = [
  { id: "ai-kit", label: "AI Agent & LLM Kit" },
  { id: "auth", label: "Authentication & Limits" },
  { id: "quickstart", label: "Quickstart Snippets" },
  { id: "locations", label: "5 Location Modes" },
  { id: "failover", label: "Failover & Smart Cache" },
  { id: "endpoints", label: "API Endpoints" },
  { id: "errors", label: "Error Recovery Matrix" },
  { id: "tool-schemas", label: "AI Function Schemas" },
];

export default async function DocsPage() {
  const hdrs = await headers();
  const origin = resolveRequestOrigin(hdrs);
  const spec = buildOpenApiSpec(origin);
  const fullLlmsDoc = buildLlmsFullMarkdown(origin);
  const toolSchemaJson = JSON.stringify(AI_TOOL_DEFINITIONS, null, 2);

  const webApiJsonLd = {
    "@context": "https://schema.org",
    "@type": "WebAPI",
    name: spec.info.title,
    description: spec.info.description,
    url: `${origin}/docs`,
    documentation: `${origin}/llms-full.txt`,
    termsOfService: `${origin}/api/openapi.json`,
  };

  const rateBodyContent =
    spec.paths["/api/v1/rates"].post.requestBody?.content?.["application/json"];
  const rateExamplesObj = rateBodyContent?.examples ?? {};
  const rateExampleTabs = [
    {
      id: "by_dusun_desa_no_postal",
      label: "Dusun / Desa (No Postal)",
      summary: rateExamplesObj.by_dusun_desa_no_postal?.summary ?? "",
      payload: rateExamplesObj.by_dusun_desa_no_postal?.value,
    },
    {
      id: "by_district_code",
      label: "District Code (6-digit)",
      summary: rateExamplesObj.by_district_code?.summary ?? "",
      payload: rateExamplesObj.by_district_code?.value,
    },
    {
      id: "by_postal_code",
      label: "Postal Code (5-digit)",
      summary: rateExamplesObj.by_postal_code?.summary ?? "",
      payload: rateExamplesObj.by_postal_code?.value,
    },
    {
      id: "instant_courier",
      label: "Instant (GoSend/Grab)",
      summary: rateExamplesObj.instant_courier?.summary ?? "",
      payload: rateExamplesObj.instant_courier?.value,
    },
  ];

  const pathEntries = Object.entries(spec.paths) as Array<
    [string, Record<string, OpenApiOp>]
  >;

  return (
    <div className="min-h-screen bg-[#020617] text-[#F8FAFC]">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(webApiJsonLd) }}
      />

      <header className="sticky top-0 z-20 border-b border-[#334155]/70 bg-[#020617]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0E1223] px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Home
            </Link>
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-emerald-400" />
              <span className="font-mono text-sm font-semibold text-white">
                API Reference &amp; AI Docs
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href="/llms.txt"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0E1223] px-3 py-1.5 font-mono text-xs text-slate-200 hover:border-emerald-500/50"
            >
              <Bot className="h-3.5 w-3.5 text-emerald-400" />
              /llms.txt
            </a>
            <a
              href="/llms-full.txt"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0E1223] px-3 py-1.5 font-mono text-xs text-slate-200 hover:border-emerald-500/50"
            >
              <FileText className="h-3.5 w-3.5 text-sky-400" />
              /llms-full.txt
            </a>
            <a
              href="/api/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0E1223] px-3 py-1.5 font-mono text-xs text-slate-200 hover:border-slate-500"
            >
              <FileJson className="h-3.5 w-3.5 text-amber-400" />
              openapi.json
            </a>
            <Link
              href="/admin"
              className="rounded-lg bg-[#22C55E] px-3.5 py-1.5 text-xs font-semibold text-[#020617] hover:bg-emerald-400"
            >
              Ops Console
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl gap-8 px-4 py-8 sm:px-6">
        {/* Sticky Desktop Sidebar Navigation */}
        <aside className="hidden w-56 shrink-0 lg:block">
          <nav className="sticky top-20 space-y-1 rounded-xl border border-[#334155] bg-[#0E1223] p-3">
            <div className="px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              On This Page
            </div>
            {TOC_ITEMS.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className="block rounded-lg px-2.5 py-1.5 text-xs text-slate-300 transition hover:bg-[#1A1E2F] hover:text-emerald-300"
              >
                {item.label}
              </a>
            ))}
          </nav>
        </aside>

        {/* Main SSR Documentation Content */}
        <main className="min-w-0 flex-1 space-y-8">
          {/* Header & AI Agent Kit Banner */}
          <section
            id="ai-kit"
            className="rounded-xl border border-[#334155] bg-[#0E1223] p-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                    OpenAPI {spec.openapi} • v{spec.info.version}
                  </span>
                  <span className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 font-mono text-[11px] text-sky-300">
                    AI-Agent Ready (/llms.txt)
                  </span>
                </div>
                <h1 className="mt-3 text-2xl font-bold text-white sm:text-3xl">
                  {spec.info.title}
                </h1>
                <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#94A3B8]">
                  Satu endpoint JSON terstandarisasi untuk cek ongkir seluruh ekspedisi Indonesia
                  dengan auto-failover (<strong>OpenResi → RajaOngkir → api.co.id → Biteship</strong>),
                  smart cache <strong>Upstash + Turso</strong>, dan resolusi alamat lengkap{" "}
                  <strong>Kepmendagri 2025</strong> (7.285 kecamatan + 83.762 desa/kelurahan).
                </p>
              </div>
              <CopySnippetButton
                text={fullLlmsDoc}
                label="Copy Full Docs for AI"
                variant="accent"
              />
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <a
                href="/llms.txt"
                target="_blank"
                rel="noreferrer"
                className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-3 transition hover:border-emerald-500/40"
              >
                <div className="flex items-center gap-2 font-mono text-xs font-semibold text-emerald-300">
                  <Bot className="h-3.5 w-3.5" />
                  /llms.txt
                </div>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Index ringkas sesuai standar llmstxt.org untuk AI crawler &amp; coding agent.
                </p>
              </a>
              <a
                href="/llms-full.txt"
                target="_blank"
                rel="noreferrer"
                className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-3 transition hover:border-sky-500/40"
              >
                <div className="flex items-center gap-2 font-mono text-xs font-semibold text-sky-300">
                  <FileText className="h-3.5 w-3.5" />
                  /llms-full.txt
                </div>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Dokumentasi Markdown lengkap (schemas, error recovery, tool definitions).
                </p>
              </a>
              <a
                href="/api/openapi.json"
                target="_blank"
                rel="noreferrer"
                className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-3 transition hover:border-amber-500/40"
              >
                <div className="flex items-center gap-2 font-mono text-xs font-semibold text-amber-300">
                  <FileJson className="h-3.5 w-3.5" />
                  /api/openapi.json
                </div>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Kontrak OpenAPI 3.1.0 lengkap dengan operationId untuk GPT Actions / SDK generator.
                </p>
              </a>
            </div>
          </section>

          {/* Authentication & Rate Limits */}
          <section
            id="auth"
            className="rounded-xl border border-[#334155] bg-[#0E1223] p-6"
          >
            <div className="flex items-center gap-2 text-base font-semibold text-white">
              <KeyRound className="h-4 w-4 text-emerald-400" />
              <h2>Authentication &amp; Rate Limiting</h2>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-4 text-xs text-slate-300">
                <div className="font-mono font-semibold text-emerald-300">
                  Base URL &amp; Required Header
                </div>
                <div className="mt-2 space-y-1.5">
                  <div>
                    Base URL:{" "}
                    <code className="rounded bg-[#020617] px-1.5 py-0.5 font-mono text-white">
                      {origin}
                    </code>
                  </div>
                  <div>
                    Header:{" "}
                    <code className="rounded bg-[#020617] px-1.5 py-0.5 font-mono text-emerald-300">
                      x-api-key: ongkir_live_...
                    </code>{" "}
                    (atau{" "}
                    <code className="rounded bg-[#020617] px-1.5 py-0.5 font-mono text-slate-200">
                      Authorization: Bearer ...
                    </code>
                    )
                  </div>
                  <div>
                    Starter / sandbox key:{" "}
                    <code className="rounded bg-[#020617] px-1.5 py-0.5 font-mono text-amber-300">
                      ongkir_test_demo_key_12345
                    </code>
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-4 text-xs text-slate-300">
                <div className="font-mono font-semibold text-sky-300">
                  Rate Limit &amp; Public Routes
                </div>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-[#94A3B8]">
                  <li>
                    Setiap response terautentikasi mengembalikan header{" "}
                    <code className="font-mono text-slate-200">X-RateLimit-Limit</code>,{" "}
                    <code className="font-mono text-slate-200">X-RateLimit-Remaining</code>,{" "}
                    <code className="font-mono text-slate-200">X-RateLimit-Reset</code>.
                  </li>
                  <li>
                    <code className="font-mono text-slate-200">GET /api/v1/health</code> &amp;{" "}
                    <code className="font-mono text-slate-200">GET /api/v1/couriers</code> bersifat publik.
                  </li>
                  <li>
                    Buat/kelola Client API Key produksi di{" "}
                    <Link href="/admin" className="text-emerald-300 underline">
                      Ops Console
                    </Link>
                    .
                  </li>
                </ul>
              </div>
            </div>
          </section>

          {/* Quickstart */}
          <section id="quickstart" className="space-y-3">
            <h2 className="text-lg font-semibold text-white">Quickstart Code Examples</h2>
            <QuickstartCodeTabs origin={origin} toolSchemaJson={toolSchemaJson} />
          </section>

          {/* 5 Flexible Location Input Modes */}
          <section
            id="locations"
            className="rounded-xl border border-[#334155] bg-[#0E1223] p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-base font-semibold text-white">
                <MapPin className="h-4 w-4 text-emerald-400" />
                <h2>5 Cara Input Lokasi (Tanpa Wajib Kode Pos)</h2>
              </div>
              <span className="font-mono text-xs text-[#94A3B8]">
                38 Prov • 514 Kab/Kota • 7.285 Kec • 83.762 Desa/Kel • 11.604 Kode Pos
              </span>
            </div>
            <p className="mt-2 text-xs text-[#94A3B8]">
              Agent AI maupun form checkout tidak harus tahu kode Kemendagri atau kode pos.
              Prefix <code>Dusun</code>, <code>RT/RW</code>, <code>Jl.</code> otomatis disaring dan
              nama <code>Desa/Kelurahan</code> dipetakan ke kecamatan + kode pos resminya via Turso FTS5.
            </p>

            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {LOCATION_INPUT_MODES.map((m) => (
                <div
                  key={m.id}
                  className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-white">{m.title}</div>
                    <span className="rounded bg-[#020617] px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                      {m.badge}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#94A3B8]">{m.whenToUse}</p>
                  <pre className="mt-2 overflow-x-auto rounded bg-[#020617] p-2.5 font-mono text-[11px] text-slate-200">
                    <code>{m.example}</code>
                  </pre>
                </div>
              ))}
            </div>
          </section>

          {/* Failover & Smart Cache */}
          <section
            id="failover"
            className="rounded-xl border border-[#334155] bg-[#0E1223] p-6"
          >
            <div className="flex items-center gap-2 text-base font-semibold text-white">
              <Layers className="h-4 w-4 text-emerald-400" />
              <h2>Failover Engine, Origin Hub Mapping &amp; Smart Cache</h2>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-3">
              <div className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-4 text-xs">
                <div className="flex items-center gap-1.5 font-mono font-semibold text-emerald-300">
                  <Zap className="h-3.5 w-3.5" />
                  1. Priority &amp; Auto-Failover
                </div>
                <p className="mt-2 leading-relaxed text-[#94A3B8]">
                  Default urutan: <strong>1. OpenResi (gratis)</strong> →{" "}
                  <strong>2. RajaOngkir V2</strong> → <strong>3. api.co.id V2</strong> →{" "}
                  <strong>4. Biteship V1</strong>. Kurir instan (<code>gosend</code>,{" "}
                  <code>grab</code>, <code>lalamove</code>) otomatis langsung ke Biteship.
                </p>
              </div>

              <div className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-4 text-xs">
                <div className="flex items-center gap-1.5 font-mono font-semibold text-sky-300">
                  <Database className="h-3.5 w-3.5" />
                  2. Smart Cache &amp; Weight Bucket
                </div>
                <p className="mt-2 leading-relaxed text-[#94A3B8]">
                  Cache L1 Upstash (24 jam) + L2 Turso (7 hari) menyimpan tarif semua kurir di
                  bucket berat 1kg (<code>&lt;=1000g → 1000g</code>), sehingga filter kurir apa pun
                  pada rute sama langsung HIT dalam ~5ms.
                </p>
              </div>

              <div className="rounded-lg border border-[#334155] bg-[#1A1E2F] p-4 text-xs">
                <div className="flex items-center gap-1.5 font-mono font-semibold text-amber-300">
                  <Bot className="h-3.5 w-3.5" />
                  3. OpenResi Guardrails
                </div>
                <p className="mt-2 leading-relaxed text-[#94A3B8]">
                  Membuang tarif estimasi flat (<code>ninja</code>), memetakan hub kabupaten origin
                  (mis. <code>Banyumas → Purwokerto</code>), dan mewajibkan Smart Threshold sebelum
                  masuk cache agar akurasi checkout tetap terjaga.
                </p>
              </div>
            </div>
          </section>

          {/* Endpoint Reference */}
          <section id="endpoints" className="space-y-4">
            <h2 className="text-lg font-semibold text-white">Endpoints Reference</h2>

            {pathEntries.map(([path, methods]) =>
              Object.entries(methods).map(([method, op]) => {
                const isPost = method.toUpperCase() === "POST";
                const requiresAuth = Boolean(op.security && op.security.length > 0);
                return (
                  <article
                    key={`${method}-${path}`}
                    className="rounded-xl border border-[#334155] bg-[#0E1223] p-5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`rounded px-2.5 py-1 font-mono text-xs font-bold uppercase ${
                            isPost
                              ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                              : "border border-sky-500/40 bg-sky-500/15 text-sky-300"
                          }`}
                        >
                          {method}
                        </span>
                        <code className="font-mono text-sm font-semibold text-white">
                          {path}
                        </code>
                        {op.operationId && (
                          <span className="rounded bg-[#1A1E2F] px-2 py-0.5 font-mono text-[10px] text-slate-400">
                            {op.operationId}
                          </span>
                        )}
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] ${
                          requiresAuth
                            ? "border border-amber-500/30 bg-amber-500/10 text-amber-300"
                            : "border border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        }`}
                      >
                        {requiresAuth ? "Auth: x-api-key" : "Public"}
                      </span>
                    </div>

                    {op.summary && (
                      <div className="mt-2 text-sm font-medium text-slate-200">
                        {op.summary}
                      </div>
                    )}
                    {op.description && (
                      <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                        {op.description}
                      </p>
                    )}

                    {op.parameters && op.parameters.length > 0 && (
                      <div className="mt-4">
                        <div className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-slate-400">
                          Parameters
                        </div>
                        <div className="divide-y divide-[#334155]/60 rounded-lg border border-[#334155] bg-[#1A1E2F]">
                          {op.parameters.map((param) => (
                            <div
                              key={`${param.in}-${param.name}`}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                            >
                              <div className="flex items-center gap-2">
                                <code className="font-mono font-semibold text-slate-200">
                                  {param.name}
                                </code>
                                <span className="rounded bg-[#020617] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                                  {param.in}
                                </span>
                                {param.schema?.type && (
                                  <span className="font-mono text-[10px] text-sky-300">
                                    {param.schema.type}
                                  </span>
                                )}
                                {param.required && (
                                  <span className="font-mono text-[10px] text-amber-400">
                                    required
                                  </span>
                                )}
                              </div>
                              <span className="text-[#94A3B8]">
                                {param.description ??
                                  (param.example ? `e.g. ${String(param.example)}` : "")}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {path === "/api/v1/rates" ? (
                      <>
                        <RateRequestExamplesTabs examples={rateExampleTabs} />
                        <div className="mt-4">
                          <div className="mb-1.5 flex items-center justify-between font-mono text-xs font-semibold uppercase tracking-wider text-slate-400">
                            <span>200 OK Normalized Response Sample</span>
                            <CopySnippetButton
                              text={JSON.stringify(SAMPLE_RATE_RESPONSE, null, 2)}
                            />
                          </div>
                          <pre className="max-h-96 overflow-auto rounded-lg border border-[#334155] bg-[#020617] p-3 font-mono text-xs text-slate-200">
                            <code>{JSON.stringify(SAMPLE_RATE_RESPONSE, null, 2)}</code>
                          </pre>
                        </div>
                      </>
                    ) : (
                      op.requestBody?.content?.["application/json"]?.example !==
                        undefined && (
                        <div className="mt-4">
                          <div className="mb-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-slate-400">
                            Request Body Example
                          </div>
                          <pre className="overflow-x-auto rounded-lg border border-[#334155] bg-[#020617] p-3 font-mono text-xs text-slate-200">
                            {JSON.stringify(
                              op.requestBody.content["application/json"].example,
                              null,
                              2
                            )}
                          </pre>
                        </div>
                      )
                    )}
                  </article>
                );
              })
            )}
          </section>

          {/* Error Recovery Matrix */}
          <section
            id="errors"
            className="rounded-xl border border-[#334155] bg-[#0E1223] p-6"
          >
            <div className="flex items-center gap-2 text-base font-semibold text-white">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              <h2>Error Codes &amp; AI Agent Recovery Matrix</h2>
            </div>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Gunakan tabel ini sebagai aturan fallback otomatis di LLM agent atau client SDK Anda.
            </p>

            <div className="mt-4 overflow-x-auto rounded-lg border border-[#334155]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#334155] bg-[#1A1E2F] font-mono text-[11px] uppercase text-[#94A3B8]">
                  <tr>
                    <th className="px-3 py-2.5">HTTP</th>
                    <th className="px-3 py-2.5">error.code</th>
                    <th className="px-3 py-2.5">Cause</th>
                    <th className="px-3 py-2.5">Recommended Agent Recovery</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#334155]/60">
                  {ERROR_REFERENCE.map((err) => (
                    <tr key={err.code} className="bg-[#0E1223]">
                      <td className="px-3 py-2.5 font-mono text-amber-300">
                        {err.status}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-white">
                        {err.code}
                      </td>
                      <td className="px-3 py-2.5 text-[#94A3B8]">{err.cause}</td>
                      <td className="px-3 py-2.5 text-emerald-300">
                        {err.agentAction}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* AI Tool Schemas */}
          <section
            id="tool-schemas"
            className="rounded-xl border border-[#334155] bg-[#0E1223] p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-base font-semibold text-white">
                <Bot className="h-4 w-4 text-emerald-400" />
                <h2>AI Function Calling / Tool JSON Schemas</h2>
              </div>
              <CopySnippetButton text={toolSchemaJson} label="Copy Tool Schemas" />
            </div>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Langsung pakai untuk OpenAI Tool Calling, Anthropic Tools, Gemini Function
              Declarations, atau MCP Server wrapper.
            </p>
            <pre className="mt-4 max-h-96 overflow-auto rounded-lg border border-[#334155] bg-[#020617] p-4 font-mono text-xs text-slate-200">
              <code>{toolSchemaJson}</code>
            </pre>
          </section>
        </main>
      </div>
    </div>
  );
}

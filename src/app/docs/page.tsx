"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  FileJson,
  KeyRound,
  Terminal,
} from "lucide-react";

interface OpenApiOperation {
  summary?: string;
  description?: string;
  parameters?: Array<{
    name: string;
    in: string;
    required?: boolean;
    description?: string;
    example?: unknown;
  }>;
  requestBody?: {
    content?: {
      "application/json"?: {
        example?: unknown;
      };
    };
  };
  responses?: Record<string, { description?: string }>;
}

interface OpenApiSpec {
  info: { title: string; version: string; description: string };
  paths: Record<string, Record<string, OpenApiOperation>>;
}

export default function DocsPage() {
  const [spec, setSpec] = useState<OpenApiSpec | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/openapi.json")
      .then((r) => r.json())
      .then((d: OpenApiSpec) => setSpec(d))
      .catch(() => undefined);
  }, []);

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const rateExampleCurl = `curl -X POST http://localhost:3000/api/v1/rates \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ongkir_test_demo_key_12345" \\
  -d '{
    "origin": { "district_code": "317405" },
    "destination": { "district_code": "327301" },
    "weight_grams": 1200,
    "couriers": ["jne", "sicepat", "jnt"],
    "include_raw": false
  }'`;

  const tsSnippet = `const res = await fetch("https://your-domain.vercel.app/api/v1/rates", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": process.env.ONGKIR_PROXY_API_KEY!,
  },
  body: JSON.stringify({
    origin: { postal_code: "12110" },
    destination: { district_code: "327301" },
    weight_grams: 1000,
    couriers: ["jne", "sicepat"],
  }),
});
const payload = await res.json();`;

  return (
    <div className="min-h-screen bg-[#020617] text-[#F8FAFC]">
      <header className="border-b border-[#334155]/70 bg-[#020617]/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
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
                API Reference
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="/api/openapi.json"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#334155] bg-[#0E1223] px-3 py-1.5 font-mono text-xs text-slate-200 hover:border-slate-500"
            >
              <FileJson className="h-3.5 w-3.5 text-emerald-400" />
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

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="rounded-xl border border-[#334155] bg-[#0E1223] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold text-white">
                {spec?.info.title ?? "OngkirProxy REST API"}
              </h1>
              <p className="mt-2 max-w-3xl text-sm text-[#94A3B8]">
                {spec?.info.description ??
                  "Loading OpenAPI 3.1.0 specification..."}
              </p>
            </div>
            <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 font-mono text-xs text-emerald-300">
              OpenAPI 3.1.0 • v{spec?.info.version ?? "1.0.0"}
            </span>
          </div>

          <div className="mt-5 flex items-center gap-3 rounded-lg border border-[#334155] bg-[#1A1E2F] px-4 py-3 text-sm">
            <KeyRound className="h-4 w-4 shrink-0 text-emerald-400" />
            <div className="text-slate-300">
              Authenticate requests with header{" "}
              <code className="rounded bg-[#020617] px-1.5 py-0.5 font-mono text-xs text-emerald-300">
                x-api-key
              </code>
              . Local demo key:{" "}
              <code className="rounded bg-[#020617] px-1.5 py-0.5 font-mono text-xs text-amber-300">
                ongkir_test_demo_key_12345
              </code>
            </div>
          </div>
        </div>

        {/* Code examples */}
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
            <div className="flex items-center justify-between border-b border-[#334155] bg-[#1A1E2F] px-4 py-2.5">
              <div className="flex items-center gap-2 font-mono text-xs text-slate-300">
                <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                <span>cURL Example</span>
              </div>
              <button
                type="button"
                onClick={() => copyText("curl", rateExampleCurl)}
                className="inline-flex items-center gap-1 rounded border border-[#334155] px-2 py-1 font-mono text-[11px] text-slate-300 hover:text-white"
              >
                {copiedId === "curl" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs text-slate-200">
              <code>{rateExampleCurl}</code>
            </pre>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
            <div className="flex items-center justify-between border-b border-[#334155] bg-[#1A1E2F] px-4 py-2.5">
              <div className="flex items-center gap-2 font-mono text-xs text-slate-300">
                <Terminal className="h-3.5 w-3.5 text-sky-400" />
                <span>TypeScript Fetch</span>
              </div>
              <button
                type="button"
                onClick={() => copyText("ts", tsSnippet)}
                className="inline-flex items-center gap-1 rounded border border-[#334155] px-2 py-1 font-mono text-[11px] text-slate-300 hover:text-white"
              >
                {copiedId === "ts" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto p-4 font-mono text-xs text-slate-200">
              <code>{tsSnippet}</code>
            </pre>
          </div>
        </div>

        {/* Endpoint cards */}
        <div className="mt-8 space-y-4">
          <h2 className="text-lg font-semibold text-white">Endpoints</h2>
          {spec &&
            Object.entries(spec.paths).map(([path, methods]) =>
              Object.entries(methods).map(([method, op]) => {
                const isPost = method.toUpperCase() === "POST";
                return (
                  <div
                    key={`${method}-${path}`}
                    className="rounded-xl border border-[#334155] bg-[#0E1223] p-5"
                  >
                    <div className="flex flex-wrap items-center gap-3">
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
                      <span className="text-sm text-[#94A3B8]">
                        {op.summary}
                      </span>
                    </div>

                    {op.description && (
                      <p className="mt-2 text-sm text-[#94A3B8]">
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
                                {param.required && (
                                  <span className="font-mono text-[10px] text-amber-400">
                                    required
                                  </span>
                                )}
                              </div>
                              <span className="text-[#94A3B8]">
                                {param.description ??
                                  (param.example
                                    ? `e.g. ${String(param.example)}`
                                    : "")}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {op.requestBody?.content?.["application/json"]?.example !==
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
                    )}
                  </div>
                );
              })
            )}
        </div>
      </main>
    </div>
  );
}

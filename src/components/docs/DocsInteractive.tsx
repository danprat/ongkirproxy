"use client";

import { useState } from "react";
import { Check, Copy, Sparkles, Terminal } from "lucide-react";

export function CopySnippetButton({
  text,
  label = "Copy",
  variant = "default",
}: {
  text: string;
  label?: string;
  variant?: "default" | "accent";
}) {
  const [copied, setCopied] = useState(false);

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <button
      type="button"
      onClick={onCopy}
      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-mono text-xs font-medium transition ${
        variant === "accent"
          ? "border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
          : "border border-[#334155] bg-[#020617] text-slate-300 hover:border-slate-500 hover:text-white"
      }`}
    >
      {copied ? (
        <>
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          <span>Copied</span>
        </>
      ) : (
        <>
          {variant === "accent" ? (
            <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

export function QuickstartCodeTabs({
  origin,
  toolSchemaJson,
}: {
  origin: string;
  toolSchemaJson: string;
}) {
  const [tab, setTab] = useState<"curl" | "ts" | "python" | "ai">("curl");

  const snippets: Record<typeof tab, { title: string; code: string }> = {
    curl: {
      title: "cURL (Dusun / Desa tanpa kode pos)",
      code: `curl -X POST "${origin}/api/v1/rates" \\
  -H "Content-Type: application/json" \\
  -H "x-api-key: ongkir_test_demo_key_12345" \\
  -d '{
    "origin": { "query": "Dusun Kalisube, Desa Pasinggangan, Kec. Banyumas" },
    "destination": { "village": "Bangka", "district": "Mampang Prapatan" },
    "weight_grams": 1000
  }'`,
    },
    ts: {
      title: "TypeScript / Next.js Fetch",
      code: `const res = await fetch("${origin}/api/v1/rates", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": process.env.ONGKIR_PROXY_API_KEY!,
  },
  body: JSON.stringify({
    origin: { district_code: "330211" },
    destination: { district_code: "317407" },
    weight_grams: 1200,
    couriers: ["jne", "sicepat", "jnt"],
  }),
});

const payload = await res.json();
// Cheapest rate is always sorted first: payload.data.rates[0]
console.log(payload.data.rates[0]);`,
    },
    python: {
      title: "Python (requests)",
      code: `import os
import requests

res = requests.post(
    "${origin}/api/v1/rates",
    headers={"x-api-key": os.environ["ONGKIR_PROXY_API_KEY"]},
    json={
        "origin": {"query": "Desa Pasinggangan, Kec. Banyumas"},
        "destination": {"district_code": "317407"},
        "weight_grams": 1000,
    },
    timeout=15,
)
res.raise_for_status()
rates = res.json()["data"]["rates"]
print("Cheapest:", rates[0])`,
    },
    ai: {
      title: "OpenAI / Anthropic / Gemini Tool Definition",
      code: toolSchemaJson,
    },
  };

  const tabs: Array<{ id: typeof tab; label: string }> = [
    { id: "curl", label: "cURL" },
    { id: "ts", label: "TypeScript" },
    { id: "python", label: "Python" },
    { id: "ai", label: "AI Tool Schema" },
  ];

  const active = snippets[tab];

  return (
    <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0E1223]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#334155] bg-[#1A1E2F] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Terminal className="mr-1 h-4 w-4 text-emerald-400" />
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-md px-2.5 py-1 font-mono text-xs transition ${
                tab === t.id
                  ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40"
                  : "text-slate-400 hover:bg-[#0E1223] hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden font-mono text-[11px] text-[#94A3B8] sm:inline">
            {active.title}
          </span>
          <CopySnippetButton text={active.code} />
        </div>
      </div>
      <pre className="max-h-[420px] overflow-auto p-4 font-mono text-xs leading-relaxed text-slate-200">
        <code>{active.code}</code>
      </pre>
    </div>
  );
}

export function RateRequestExamplesTabs({
  examples,
}: {
  examples: Array<{ id: string; label: string; summary: string; payload: unknown }>;
}) {
  const [selectedId, setSelectedId] = useState(examples[0]?.id ?? "");
  const current = examples.find((e) => e.id === selectedId) ?? examples[0];
  if (!current) return null;
  const formatted = JSON.stringify(current.payload, null, 2);

  return (
    <div className="mt-4 overflow-hidden rounded-lg border border-[#334155] bg-[#020617]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#334155] bg-[#1A1E2F] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {examples.map((ex) => (
            <button
              key={ex.id}
              type="button"
              onClick={() => setSelectedId(ex.id)}
              className={`rounded px-2 py-1 font-mono text-[11px] transition ${
                ex.id === current.id
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              {ex.label}
            </button>
          ))}
        </div>
        <CopySnippetButton text={formatted} />
      </div>
      <div className="border-b border-[#334155]/60 px-3 py-1.5 font-mono text-[11px] text-[#94A3B8]">
        {current.summary}
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs text-slate-200">
        <code>{formatted}</code>
      </pre>
    </div>
  );
}

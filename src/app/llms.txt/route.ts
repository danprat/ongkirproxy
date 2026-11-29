import { buildLlmsTxt, resolveRequestOrigin } from "@/lib/docs-content";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const origin =
    resolveRequestOrigin(request.headers) || `${url.protocol}//${url.host}`;

  return new Response(buildLlmsTxt(origin), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}

import { NextResponse } from "next/server";
import { COURIER_CATALOG } from "@/lib/vendors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    success: true,
    count: COURIER_CATALOG.length,
    data: COURIER_CATALOG.map((c) => ({
      code: c.code,
      name: c.name,
      category: c.category,
      providers: {
        openresi: Boolean(c.supports.openresi),
        rajaongkir: Boolean(c.supports.rajaongkir),
        biteship: Boolean(c.supports.biteship),
        apicoid: Boolean(c.supports.apicoid),
      },
    })),
  });
}

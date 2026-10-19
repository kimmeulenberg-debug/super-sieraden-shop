import { NextResponse } from "next/server";
import { getOrdersForReport, OrderServiceError } from "@/lib/orders";
import { buildOrdersCsv } from "@/lib/report";

/** Download van alle bestellingen als CSV. Alleen na inloggen (src/proxy.ts). */
export async function GET() {
  try {
    const { orders, itemsByOrder } = await getOrdersForReport();
    const day = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
    return new NextResponse(buildOrdersCsv(orders, itemsByOrder), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="bestellingen-${day}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof OrderServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api/reports/orders-csv] Onverwachte fout:", error);
    return NextResponse.json({ error: "Export is mislukt." }, { status: 500 });
  }
}

import { NextResponse } from "next/server";
import { OrderServiceError } from "@/lib/orders";
import { sendWeeklyReport } from "@/lib/report";
import { getSiteUrl } from "@/lib/site-url";

/** Het weekoverzicht nu direct mailen (knop in /admin/orders). Alleen na inloggen (src/proxy.ts). */
export async function POST(request: Request) {
  try {
    const result = await sendWeeklyReport(getSiteUrl(request));
    if (!result.sent) {
      return NextResponse.json(
        { error: "De mail kon niet worden verzonden. Is RESEND_API_KEY ingesteld in Vercel en is er opnieuw gedeployed?" },
        { status: 502 }
      );
    }
    return NextResponse.json({ success: true, ...result.counts });
  } catch (error) {
    if (error instanceof OrderServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[api/reports/weekly] Onverwachte fout:", error);
    return NextResponse.json({ error: "Weekoverzicht versturen is mislukt." }, { status: 500 });
  }
}

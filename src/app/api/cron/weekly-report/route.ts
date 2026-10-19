import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { OrderServiceError } from "@/lib/orders";
import { sendWeeklyReport } from "@/lib/report";
import { getSiteUrl } from "@/lib/site-url";

/**
 * Wekelijkse trigger (zie vercel.json). Vercel stuurt automatisch
 * "Authorization: Bearer <CRON_SECRET>" mee als CRON_SECRET in het project staat.
 */
function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const supplied = Buffer.from(header);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is niet ingesteld." }, { status: 503 });
  }
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "Niet toegestaan." }, { status: 401 });
  }

  try {
    const result = await sendWeeklyReport(getSiteUrl(request));
    if (!result.sent) console.error("[cron/weekly-report] Mail niet verzonden (RESEND_API_KEY ontbreekt of Resend gaf een fout).");
    return NextResponse.json({ success: result.sent, ...result.counts });
  } catch (error) {
    if (error instanceof OrderServiceError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[cron/weekly-report] Onverwachte fout:", error);
    return NextResponse.json({ error: "Weekoverzicht versturen is mislukt." }, { status: 500 });
  }
}

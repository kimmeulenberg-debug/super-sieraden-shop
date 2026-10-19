import { escapeHtml, sendEmail } from "@/lib/email";
import { formatPrice } from "@/lib/checkout";
import { getOrdersForReport, type PublicOrderRecord } from "@/lib/orders";
import { adminEmail } from "@/lib/tikkie-email";

/**
 * Weekoverzicht van bestellingen: samenvatting, wat actie vraagt (nog te betalen /
 * nog te verzenden), de bestellingen van de afgelopen 7 dagen, en een CSV met alle bestellingen.
 */

const TIME_ZONE = "Europe/Amsterdam";
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const PAYMENT_LABELS: Record<string, string> = {
  paid: "Betaald",
  pending: "Wacht op betaling",
  failed: "Betaling mislukt",
  refunded: "Terugbetaald",
};
const SHIPPING_LABELS: Record<string, string> = {
  pending: "Nog te verzenden",
  shipped: "Verzonden",
  delivered: "Bezorgd",
  cancelled: "Geannuleerd",
};
const PROVIDER_LABELS: Record<string, string> = { tikkie: "Tikkie", stripe: "Creditcard/iDEAL", mollie: "Mollie" };

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric", timeZone: TIME_ZONE });

const sum = (orders: PublicOrderRecord[]) => orders.reduce((total, order) => total + order.total, 0);

export interface WeeklyReport {
  subject: string;
  html: string;
  csv: string;
  counts: { week: number; awaitingPayment: number; toShip: number; total: number };
}

function csvCell(value: unknown): string {
  let text = String(value ?? "");
  // Voorkomt dat klantgegevens in Excel als formule worden uitgevoerd.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[;"\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const money = (value: number) => value.toFixed(2).replace(".", ",");

export function buildOrdersCsv(orders: PublicOrderRecord[], itemsByOrder: Map<string, string>): string {
  const header = [
    "Ordernummer", "Datum", "Klant", "E-mail", "Telefoon", "Adres", "Postcode", "Plaats", "Land",
    "Producten", "Totaal incl. btw", "Waarvan btw", "Verzendkosten", "Verzendmethode",
    "Betaalmethode", "Betaalstatus", "Verzendstatus",
  ];
  const rows = orders.map((order) => [
    order.order_number,
    formatDate(order.created_at),
    order.customer_name,
    order.customer_email,
    order.customer_phone ?? "",
    order.customer_address ?? "",
    order.customer_postcode ?? "",
    order.customer_city ?? "",
    order.customer_country,
    itemsByOrder.get(order.id) ?? "",
    money(order.total),
    money(order.tax),
    money(order.shipping_cost),
    order.shipping_method,
    PROVIDER_LABELS[order.payment_provider] ?? order.payment_provider,
    PAYMENT_LABELS[order.payment_status] ?? order.payment_status,
    SHIPPING_LABELS[order.status] ?? order.status,
  ]);
  // BOM + puntkomma: opent correct in Nederlandse Excel.
  return "﻿" + [header, ...rows].map((row) => row.map(csvCell).join(";")).join("\r\n");
}

function badge(label: string, tone: "green" | "yellow" | "blue" | "red" | "gray"): string {
  const colors = {
    green: ["#e6f4ea", "#1e7e34"], yellow: ["#fff4d6", "#8a6100"], blue: ["#e3f0fd", "#0b5cad"],
    red: ["#fde8e8", "#b42318"], gray: ["#eeeeee", "#555555"],
  }[tone];
  return `<span style="background:${colors[0]};color:${colors[1]};padding:2px 8px;border-radius:10px;font-size:12px;white-space:nowrap;">${escapeHtml(label)}</span>`;
}

const paymentBadge = (order: PublicOrderRecord) =>
  badge(PAYMENT_LABELS[order.payment_status] ?? order.payment_status,
    order.payment_status === "paid" ? "green" : order.payment_status === "pending" ? "yellow" : "red");
const shippingBadge = (order: PublicOrderRecord) =>
  badge(SHIPPING_LABELS[order.status] ?? order.status,
    order.status === "delivered" ? "green" : order.status === "shipped" ? "blue" : order.status === "cancelled" ? "gray" : "yellow");

function table(rows: PublicOrderRecord[], itemsByOrder: Map<string, string>, siteUrl: string, now: number, extra?: "wait"): string {
  if (rows.length === 0) return `<p style="color:#888;">Geen.</p>`;
  const cell = "padding:8px;border-bottom:1px solid #eee;vertical-align:top;font-size:13px;";
  const head = (text: string, align = "left") => `<th style="text-align:${align};padding:8px;background:#f5f5f0;font-size:12px;">${text}</th>`;
  const body = rows
    .map((order) => {
      const days = Math.max(0, Math.floor((now - new Date(order.created_at).getTime()) / DAY_MS));
      const waitText = days === 0 ? "vandaag besteld" : days === 1 ? "1 dag geleden besteld" : `${days} dagen geleden besteld`;
      const wait = extra === "wait" ? `<br><span style="color:#b42318;font-size:12px;">${waitText}</span>` : "";
      return `<tr>
<td style="${cell}"><a href="${escapeHtml(`${siteUrl}/admin/orders/${order.id}`)}" style="color:#8a6f2f;font-weight:600;">${escapeHtml(order.order_number)}</a><br><span style="color:#888;font-size:12px;">${formatDate(order.created_at)}</span>${wait}</td>
<td style="${cell}">${escapeHtml(order.customer_name)}<br><span style="color:#888;font-size:12px;">${escapeHtml(itemsByOrder.get(order.id) ?? "")}</span></td>
<td style="${cell}text-align:right;white-space:nowrap;">${formatPrice(order.total)}</td>
<td style="${cell}">${paymentBadge(order)}<br><span style="color:#888;font-size:12px;">${escapeHtml(PROVIDER_LABELS[order.payment_provider] ?? "")}</span></td>
<td style="${cell}">${shippingBadge(order)}</td></tr>`;
    })
    .join("");
  return `<table style="width:100%;border-collapse:collapse;margin:8px 0 24px;"><thead><tr>${head("Bestelling")}${head("Klant en producten")}${head("Bedrag", "right")}${head("Betaling")}${head("Verzending")}</tr></thead><tbody>${body}</tbody></table>`;
}

export function buildWeeklyReport(
  orders: PublicOrderRecord[],
  itemsByOrder: Map<string, string>,
  siteUrl: string,
  now: number = Date.now()
): WeeklyReport {
  const active = orders.filter((order) => order.status !== "cancelled");
  const weekOrders = orders.filter((order) => now - new Date(order.created_at).getTime() <= WEEK_MS);
  const weekActive = weekOrders.filter((order) => order.status !== "cancelled");
  const awaitingPayment = active.filter((order) => order.payment_status === "pending").reverse(); // oudste eerst
  const toShip = active.filter((order) => order.payment_status === "paid" && order.status === "pending").reverse();
  const onTheWay = active.filter((order) => order.status === "shipped");

  const stat = (label: string, value: string, note = "") =>
    `<td style="padding:12px;background:#f9f9f9;border-radius:6px;text-align:center;width:25%;"><div style="font-size:22px;font-weight:700;">${value}</div><div style="font-size:12px;color:#666;">${label}</div>${note ? `<div style="font-size:11px;color:#999;">${note}</div>` : ""}</td>`;

  const dateLabel = new Date(now).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: TIME_ZONE });
  const h2 = (text: string) => `<h2 style="font-size:16px;border-bottom:2px solid #C9A961;padding-bottom:6px;margin:28px 0 8px;">${text}</h2>`;

  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;line-height:1.5;color:#333;max-width:720px;margin:0 auto;padding:20px;">
<div style="background:#f5f5f0;padding:20px;text-align:center;border-radius:8px;margin-bottom:20px;">
<div style="font-size:20px;font-weight:600;color:#C9A961;">Super Sieraden Shop</div>
<div style="font-size:18px;font-weight:600;margin-top:4px;">Weekoverzicht bestellingen</div>
<div style="color:#888;font-size:13px;">${escapeHtml(dateLabel)}</div></div>
<table style="width:100%;border-collapse:separate;border-spacing:8px;"><tr>
${stat("nieuwe bestellingen (7 dagen)", String(weekActive.length), formatPrice(sum(weekActive)))}
${stat("wachten op betaling", String(awaitingPayment.length), formatPrice(sum(awaitingPayment)))}
${stat("betaald, nog te verzenden", String(toShip.length))}
${stat("onderweg (verzonden)", String(onTheWay.length))}
</tr></table>
${h2(`Wacht op betaling (${awaitingPayment.length})`)}
${table(awaitingPayment, itemsByOrder, siteUrl, now, "wait")}
${h2(`Betaald, nog te verzenden (${toShip.length})`)}
${table(toShip, itemsByOrder, siteUrl, now)}
${h2(`Bestellingen van de afgelopen 7 dagen (${weekOrders.length})`)}
${table(weekOrders, itemsByOrder, siteUrl, now)}
<p style="color:#888;font-size:12px;border-top:1px solid #eee;padding-top:12px;">In totaal ${orders.length} bestellingen. Alle bestellingen met status staan in de bijlage (CSV, te openen in Excel). Alle bedragen zijn inclusief btw.
<a href="${escapeHtml(`${siteUrl}/admin/orders`)}" style="color:#8a6f2f;">Naar het beheer</a></p>
</body></html>`;

  return {
    subject: `Weekoverzicht bestellingen: ${weekActive.length} nieuw, ${awaitingPayment.length} wachten op betaling, ${toShip.length} te verzenden`,
    html,
    csv: buildOrdersCsv(orders, itemsByOrder),
    counts: { week: weekOrders.length, awaitingPayment: awaitingPayment.length, toShip: toShip.length, total: orders.length },
  };
}

/** Haalt de bestellingen op en mailt het weekoverzicht (met CSV-bijlage) naar de eigenaar. */
export async function sendWeeklyReport(siteUrl: string): Promise<{ sent: boolean; counts: WeeklyReport["counts"] }> {
  const { orders, itemsByOrder } = await getOrdersForReport();
  const report = buildWeeklyReport(orders, itemsByOrder, siteUrl);
  const day = new Date().toLocaleDateString("sv-SE", { timeZone: TIME_ZONE });

  const sent = await sendEmail({
    to: adminEmail(),
    subject: report.subject,
    html: report.html,
    attachments: [{ filename: `bestellingen-${day}.csv`, content: Buffer.from(report.csv, "utf-8").toString("base64") }],
  });
  return { sent, counts: report.counts };
}

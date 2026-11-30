import { NextResponse } from "next/server";
import { z } from "zod";
import { adminDb } from "@/lib/firebase-admin";
import { requirePermission } from "@/lib/auth-server";
import { nairobiRangeUtc } from "@/lib/nairobi-range";
import { activeOrders } from "@/lib/order-archive";
import { buildSalesReport, previousPeriod, type ReportOrder, type SalesReport } from "@/lib/sales-report";

const ROW_LIMIT = 5000;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optional = z.string().trim().max(80).optional().transform((value) => value || undefined);
const querySchema = z.object({
  start: day,
  end: day,
  format: z.enum(["json", "csv", "xlsx"]).default("json"),
  compare: z.enum(["0", "1"]).default("1"),
  paymentStatus: optional,
  paymentMethod: optional,
  status: optional,
  county: optional,
});

function csvCell(value: unknown) {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Excel-safe text: stop spreadsheet formula injection from customer-entered values. */
function safeText(value: unknown) {
  const text = String(value ?? "");
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

async function loadOrders(startDay: string, endDay: string) {
  const { start, endExclusive } = nairobiRangeUtc(startDay, endDay);
  const snapshot = await adminDb.collection("orders").where("date", ">=", start.toISOString()).where("date", "<", endExclusive.toISOString()).orderBy("date", "desc").limit(ROW_LIMIT + 1).get();
  return {
    truncated: snapshot.size > ROW_LIMIT,
    orders: activeOrders(snapshot.docs.slice(0, ROW_LIMIT).map((document) => ({ id: document.id, ...document.data() })) as ReportOrder[]),
  };
}

function toCsv(report: SalesReport) {
  const header = ["Order ID", "Date", "Customer", "Contact", "County", "Payment method", "Payment status", "Order status", "Items", "Order total", "Refund", "Payment reference"];
  const rows = report.transactions.map((t) => [t.id, t.date, t.customer, t.contact, t.county, t.paymentMethod, t.paymentStatus, t.status, t.items, t.total, t.refund, t.reference]);
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}

async function toXlsx(report: SalesReport) {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Mel-Agri";
  workbook.created = new Date();
  const green = "FF166534";
  const money = '#,##0" KES"';

  const sheet = (name: string, columns: Array<{ header: string; key: string; width: number; money?: boolean }>, rows: Array<Record<string, unknown>>) => {
    const ws = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.money ? { numFmt: money } : {} }));
    ws.addRows(rows.map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === "string" ? safeText(v) : v]))));
    const head = ws.getRow(1);
    head.font = { bold: true, color: { argb: "FFFFFFFF" } };
    head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: green } };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
    return ws;
  };

  const s = report.summary;
  const p = report.previous;
  sheet("Summary", [
    { header: "Measure", key: "label", width: 28 },
    { header: "This period", key: "value", width: 18 },
    { header: "Previous period", key: "previous", width: 18 },
  ], [
    { label: "Period", value: `${report.period.start} to ${report.period.end}`, previous: "" },
    { label: "Gross sales (KES)", value: s.grossSales, previous: p?.grossSales ?? "" },
    { label: "Refunds (KES)", value: s.refunds, previous: p?.refunds ?? "" },
    { label: "Net sales (KES)", value: s.netSales, previous: p?.netSales ?? "" },
    { label: "Orders placed", value: s.orders, previous: p?.orders ?? "" },
    { label: "Paid orders", value: s.paidOrders, previous: p?.paidOrders ?? "" },
    { label: "Average order value (KES)", value: Math.round(s.averageOrderValue), previous: p ? Math.round(p.averageOrderValue) : "" },
    { label: "Unpaid orders", value: s.unpaidOrders, previous: p?.unpaidOrders ?? "" },
    { label: "Unpaid value (KES)", value: s.unpaidValue, previous: p?.unpaidValue ?? "" },
    { label: "Cancelled orders", value: s.cancelledOrders, previous: p?.cancelledOrders ?? "" },
    { label: "Items sold", value: s.itemsSold, previous: p?.itemsSold ?? "" },
    { label: "Customers who paid", value: s.uniqueCustomers, previous: p?.uniqueCustomers ?? "" },
    ...Object.entries(report.definitions).map(([key, text]) => ({ label: `Definition: ${key}`, value: text, previous: "" })),
  ]);
  sheet("Daily", [
    { header: "Date", key: "date", width: 14 },
    { header: "Orders", key: "orders", width: 10 },
    { header: "Paid orders", key: "paidOrders", width: 12 },
    { header: "Net sales", key: "netSales", width: 16, money: true },
  ], report.daily as unknown as Array<Record<string, unknown>>);
  sheet("Products", [
    { header: "Product", key: "name", width: 44 },
    { header: "Quantity", key: "quantity", width: 10 },
    { header: "Orders", key: "orders", width: 10 },
    { header: "Revenue", key: "revenue", width: 16, money: true },
  ], report.topProducts as unknown as Array<Record<string, unknown>>);
  const breakdownCols = (label: string) => [
    { header: label, key: "key", width: 26 },
    { header: "Orders", key: "orders", width: 10 },
    { header: "Net sales", key: "netSales", width: 16, money: true },
  ];
  sheet("Payment methods", breakdownCols("Payment method"), report.byPaymentMethod as unknown as Array<Record<string, unknown>>);
  sheet("Order status", breakdownCols("Status"), report.byStatus as unknown as Array<Record<string, unknown>>);
  sheet("Counties", breakdownCols("County"), report.byCounty as unknown as Array<Record<string, unknown>>);
  sheet("Customers", [
    { header: "Customer", key: "name", width: 28 },
    { header: "Contact", key: "contact", width: 24 },
    { header: "Orders", key: "orders", width: 10 },
    { header: "Net sales", key: "netSales", width: 16, money: true },
  ], report.topCustomers as unknown as Array<Record<string, unknown>>);
  sheet("Transactions", [
    { header: "Order ID", key: "id", width: 24 },
    { header: "Date", key: "date", width: 22 },
    { header: "Customer", key: "customer", width: 24 },
    { header: "Contact", key: "contact", width: 22 },
    { header: "County", key: "county", width: 14 },
    { header: "Payment method", key: "paymentMethod", width: 16 },
    { header: "Payment status", key: "paymentStatus", width: 16 },
    { header: "Order status", key: "status", width: 18 },
    { header: "Items", key: "items", width: 8 },
    { header: "Total", key: "total", width: 14, money: true },
    { header: "Refund", key: "refund", width: 14, money: true },
    { header: "Reference", key: "reference", width: 18 },
  ], report.transactions as unknown as Array<Record<string, unknown>>);
  return workbook.xlsx.writeBuffer();
}

export async function GET(request: Request) {
  const actor = await requirePermission(request, "analytics.view");
  if (!actor.ok) return NextResponse.json({ success: false, message: actor.message }, { status: 403 });
  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const parsed = querySchema.safeParse(params);
  if (!parsed.success) return NextResponse.json({ success: false, message: "Choose a valid report date range." }, { status: 400 });
  const { start, end, format, compare, ...filters } = parsed.data;
  const range = nairobiRangeUtc(start, end);
  if (range.start >= range.endExclusive) return NextResponse.json({ success: false, message: "The start date must be on or before the end date." }, { status: 400 });
  if (range.endExclusive.getTime() - range.start.getTime() > 366 * 86400000) return NextResponse.json({ success: false, message: "Reports are limited to a maximum of 366 days." }, { status: 400 });

  const prev = previousPeriod(start, end);
  const [current, previous] = await Promise.all([
    loadOrders(start, end),
    compare === "1" ? loadOrders(prev.start, prev.end) : Promise.resolve(null),
  ]);
  const report = buildSalesReport({ orders: current.orders, previousOrders: previous?.orders ?? null, start, end, filters });
  const fileBase = `melagri-sales-${start}-to-${end}`;

  if (format === "csv") {
    return new NextResponse(`﻿${toCsv(report)}`, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${fileBase}.csv"`, "X-Content-Type-Options": "nosniff" } });
  }
  if (format === "xlsx") {
    const buffer = await toXlsx(report);
    return new NextResponse(new Uint8Array(buffer as ArrayBuffer), { headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${fileBase}.xlsx"`, "X-Content-Type-Options": "nosniff" } });
  }
  return NextResponse.json({
    success: true,
    report,
    truncated: current.truncated,
    previousPeriod: compare === "1" ? prev : null,
    generatedAt: new Date().toISOString(),
  });
}

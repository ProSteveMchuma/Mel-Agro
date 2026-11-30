"use client";
import { useEffect, useMemo, useState } from "react";
import { getAuth } from "firebase/auth";
import { toast } from "react-hot-toast";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useSettings } from "@/context/SettingsContext";
import { resolveDocumentBranding } from "@/lib/document-branding";
import { nairobiClock } from "@/lib/nairobi-clock";
import { changePct, type BreakdownRow, type SalesReport, type SalesReportFilters } from "@/lib/sales-report";

type Preset = "today" | "7d" | "30d" | "month" | "lastMonth" | "quarter" | "year" | "custom";
const PRESETS: Array<{ id: Preset; label: string }> = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "month", label: "This month" },
  { id: "lastMonth", label: "Last month" },
  { id: "quarter", label: "This quarter" },
  { id: "year", label: "This year" },
  { id: "custom", label: "Custom" },
];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utcDay = (s: string) => new Date(`${s}T12:00:00Z`);
function nairobiToday() {
  return nairobiClock(new Date())?.date || iso(new Date());
}
function presetRange(preset: Preset): { start: string; end: string } | null {
  const today = nairobiToday();
  const t = utcDay(today);
  const y = t.getUTCFullYear();
  const m = t.getUTCMonth();
  const back = (days: number) => iso(new Date(t.getTime() - days * 86400000));
  switch (preset) {
    case "today": return { start: today, end: today };
    case "7d": return { start: back(6), end: today };
    case "30d": return { start: back(29), end: today };
    case "month": return { start: iso(new Date(Date.UTC(y, m, 1))), end: today };
    case "lastMonth": return { start: iso(new Date(Date.UTC(y, m - 1, 1))), end: iso(new Date(Date.UTC(y, m, 0))) };
    case "quarter": return { start: iso(new Date(Date.UTC(y, Math.floor(m / 3) * 3, 1))), end: today };
    case "year": return { start: iso(new Date(Date.UTC(y, 0, 1))), end: today };
    default: return null;
  }
}

const kes = (n: number) => `KES ${Math.round(n || 0).toLocaleString("en-KE")}`;
const count = (n: number) => Math.round(n || 0).toLocaleString("en-KE");
const shortDay = (s: string) => utcDay(s.slice(0, 10)).toLocaleDateString("en-KE", { day: "2-digit", month: "short", timeZone: "UTC" });
const placed = (s: string) => new Date(s).toLocaleDateString("en-KE", { day: "2-digit", month: "short", year: "numeric", timeZone: "Africa/Nairobi" });

async function authHeader() {
  const token = await getAuth().currentUser?.getIdToken();
  if (!token) throw new Error("Admin session is unavailable.");
  return { Authorization: `Bearer ${token}` };
}

function Change({ current, previous, lowerIsBetter }: { current: number; previous?: number | null; lowerIsBetter?: boolean }) {
  const pct = changePct(current, previous);
  if (previous == null) return null;
  if (pct == null) return <span className="text-[11px] font-semibold text-gray-400">No earlier data</span>;
  const good = lowerIsBetter ? pct <= 0 : pct >= 0;
  return <span className={`text-[11px] font-bold ${good ? "text-green-700" : "text-red-600"}`}>{pct >= 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(1)}% vs previous</span>;
}

function Tile({ label, value, hint, current, previous, lowerIsBetter, highlight }: { label: string; value: string; hint?: string; current: number; previous?: number | null; lowerIsBetter?: boolean; highlight?: boolean }) {
  return (
    <div className={`rounded-2xl border p-4 ${highlight ? "border-green-600 bg-green-50" : "border-gray-200 bg-white"}`}>
      <p className="text-[10px] font-black uppercase tracking-wider text-gray-500" title={hint}>{label}</p>
      <p className={`mt-1 text-xl font-black ${highlight ? "text-green-800" : "text-gray-950"}`}>{value}</p>
      <Change current={current} previous={previous} lowerIsBetter={lowerIsBetter} />
    </div>
  );
}

function Breakdown({ title, label, rows, total }: { title: string; label: string; rows: BreakdownRow[]; total: number }) {
  return (
    <section className="rounded-2xl border border-gray-200 bg-white p-5">
      <h2 className="mb-3 text-sm font-black text-gray-950">{title}</h2>
      {rows.length === 0 ? <p className="text-sm text-gray-500">No data for this period.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-[10px] font-black uppercase tracking-wider text-gray-500"><th className="pb-2">{label}</th><th className="pb-2 text-right">Orders</th><th className="pb-2 text-right">Net sales</th></tr></thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-2">
                  <span className="font-semibold text-gray-800">{r.key}</span>
                  <span className="mt-1 block h-1.5 rounded-full bg-gray-100"><span className="block h-1.5 rounded-full bg-green-600" style={{ width: `${total > 0 ? Math.max(2, (r.netSales / total) * 100) : 0}%` }} /></span>
                </td>
                <td className="py-2 text-right text-gray-600">{count(r.orders)}</td>
                <td className="py-2 text-right font-bold text-gray-900">{kes(r.netSales)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function ReportsPage() {
  const { general } = useSettings();
  const [preset, setPreset] = useState<Preset>("30d");
  const [range, setRange] = useState(() => presetRange("30d")!);
  const [filters, setFilters] = useState<SalesReportFilters>({});
  const [compare, setCompare] = useState(true);
  const [report, setReport] = useState<SalesReport | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const query = useMemo(() => {
    const params = new URLSearchParams({ start: range.start, end: range.end, compare: compare ? "1" : "0" });
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    return params.toString();
  }, [range.start, range.end, compare, filters]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("");
      try {
        const response = await fetch(`/api/admin/reports/data?${query}`, { headers: await authHeader(), signal: controller.signal });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Could not generate report.");
        setReport(result.report); setTruncated(Boolean(result.truncated)); setShowAll(false);
      } catch (caught) { if ((caught as Error).name !== "AbortError") setError(caught instanceof Error ? caught.message : "Could not generate report."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  function choosePreset(next: Preset) {
    setPreset(next);
    const r = presetRange(next);
    if (r) setRange(r);
  }

  async function download(format: "csv" | "xlsx") {
    setBusy(format);
    try {
      const response = await fetch(`/api/admin/reports/data?${query}&format=${format}`, { headers: await authHeader() });
      if (!response.ok) { const result = await response.json(); throw new Error(result.message || "Export failed."); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = `melagri-sales-${range.start}-to-${range.end}.${format}`; link.click(); URL.revokeObjectURL(url);
    } catch (caught) { toast.error(caught instanceof Error ? caught.message : "Export failed."); }
    finally { setBusy(null); }
  }

  async function pdf(action: "download" | "print") {
    if (!report) return;
    setBusy(action);
    try {
      const brand = resolveDocumentBranding({ companyName: general.companyName, address: general.address, supportPhone: general.supportPhone, supportEmail: general.supportEmail, websiteUrl: general.websiteUrl, logoUrl: general.logoUrl });
      const [{ buildSalesReportPdf }, { savePdf, printPdf }] = await Promise.all([import("@/lib/pdf/sales-report-pdf"), import("@/lib/pdf/pdf-output")]);
      const doc = await buildSalesReportPdf(report, brand, { truncated });
      if (action === "download") savePdf(doc, `Mel-Agri-sales-report-${range.start}-to-${range.end}`);
      else printPdf(doc);
    } catch (caught) { console.error(caught); toast.error("Could not build the report PDF."); }
    finally { setBusy(null); }
  }

  const s = report?.summary;
  const p = report?.previous;
  const options = report?.filterOptions;
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const transactions = report ? (showAll ? report.transactions : report.transactions.slice(0, 50)) : [];
  const disabled = loading || Boolean(error) || !report;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <header>
          <p className="mb-1 text-[10px] font-black uppercase tracking-[.18em] text-green-700">Business intelligence</p>
          <h1 className="text-2xl font-black text-gray-950">Sales reports</h1>
          <p className="mt-1 max-w-2xl text-sm text-gray-500">Net sales, refunds, unpaid orders and what sold, for any period. Dates are Africa/Nairobi days and archived orders are left out. The PDF, Excel and CSV use exactly the figures shown here.</p>
        </header>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => pdf("download")} disabled={disabled || busy !== null} className="min-h-11 rounded-xl bg-green-700 px-5 text-sm font-black text-white hover:bg-green-800 disabled:opacity-40">{busy === "download" ? "Preparing…" : "Download PDF"}</button>
          <button onClick={() => pdf("print")} disabled={disabled || busy !== null} className="min-h-11 rounded-xl border border-gray-200 bg-white px-4 text-sm font-black disabled:opacity-40">{busy === "print" ? "Preparing…" : "Print"}</button>
          <button onClick={() => download("xlsx")} disabled={disabled || busy !== null} className="min-h-11 rounded-xl border border-gray-200 bg-white px-4 text-sm font-black disabled:opacity-40">{busy === "xlsx" ? "Exporting…" : "Excel"}</button>
          <button onClick={() => download("csv")} disabled={disabled || busy !== null} className="min-h-11 rounded-xl border border-gray-200 bg-white px-4 text-sm font-black disabled:opacity-40">{busy === "csv" ? "Exporting…" : "CSV"}</button>
        </div>
      </div>

      <section className="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((item) => (
            <button key={item.id} type="button" onClick={() => choosePreset(item.id)} className={`min-h-10 rounded-full px-4 text-xs font-bold ${preset === item.id ? "bg-green-700 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}>{item.label}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-4">
          <label className="text-[10px] font-black uppercase tracking-wider text-gray-500">From<input type="date" value={range.start} max={range.end} onChange={(e) => { setPreset("custom"); setRange((r) => ({ ...r, start: e.target.value })); }} className="mt-2 block min-h-11 rounded-xl border border-gray-200 px-3 text-sm font-semibold normal-case" /></label>
          <label className="text-[10px] font-black uppercase tracking-wider text-gray-500">To<input type="date" value={range.end} min={range.start} onChange={(e) => { setPreset("custom"); setRange((r) => ({ ...r, end: e.target.value })); }} className="mt-2 block min-h-11 rounded-xl border border-gray-200 px-3 text-sm font-semibold normal-case" /></label>
          {([
            ["paymentStatus", "Payment", options?.paymentStatuses],
            ["paymentMethod", "Method", options?.paymentMethods],
            ["status", "Order status", options?.statuses],
            ["county", "County", options?.counties],
          ] as const).map(([key, label, values]) => (
            <label key={key} className="text-[10px] font-black uppercase tracking-wider text-gray-500">{label}
              <select value={filters[key] || ""} onChange={(e) => setFilters((f) => ({ ...f, [key]: e.target.value || undefined }))} className="mt-2 block min-h-11 min-w-36 rounded-xl border border-gray-200 bg-white px-3 text-sm font-semibold normal-case">
                <option value="">All</option>
                {(values || []).map((v) => <option key={v} value={v}>{v}</option>)}
                {filters[key] && !(values || []).includes(filters[key]!) ? <option value={filters[key]}>{filters[key]}</option> : null}
              </select>
            </label>
          ))}
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-gray-700"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} className="h-4 w-4 accent-green-700" />Compare with previous period</label>
          {activeFilters > 0 && <button type="button" onClick={() => setFilters({})} className="min-h-11 text-sm font-bold text-green-700">Clear filters</button>}
          <p className="ml-auto pb-3 text-xs font-bold text-gray-400">{loading ? "Updating…" : report ? `${count(report.summary.orders)} orders · ${report.period.days} days` : ""}</p>
        </div>
      </section>

      {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {truncated && <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs font-semibold text-amber-800">This period has more than 5,000 orders, so only the most recent 5,000 are included. Choose a shorter range for complete figures.</div>}

      {!report && loading ? <div className="rounded-2xl border border-gray-200 bg-white p-16 text-center text-sm font-semibold text-gray-500">Generating report…</div> : report && s && !error && (
        <div className={`space-y-6 transition-opacity ${loading ? "opacity-60" : ""}`}>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile highlight label="Net sales" value={kes(s.netSales)} current={s.netSales} previous={p?.netSales} hint={report.definitions.netSales} />
            <Tile label="Gross sales" value={kes(s.grossSales)} current={s.grossSales} previous={p?.grossSales} hint={report.definitions.grossSales} />
            <Tile label="Refunds" value={kes(s.refunds)} current={s.refunds} previous={p?.refunds} lowerIsBetter hint={report.definitions.refunds} />
            <Tile label="Avg. order value" value={kes(s.averageOrderValue)} current={s.averageOrderValue} previous={p?.averageOrderValue} hint={report.definitions.averageOrderValue} />
            <Tile label="Orders placed" value={count(s.orders)} current={s.orders} previous={p?.orders} />
            <Tile label="Paid orders" value={count(s.paidOrders)} current={s.paidOrders} previous={p?.paidOrders} />
            <Tile label="Unpaid (open)" value={`${count(s.unpaidOrders)} · ${kes(s.unpaidValue)}`} current={s.unpaidValue} previous={p?.unpaidValue} lowerIsBetter hint={report.definitions.unpaid} />
            <Tile label="Items sold" value={count(s.itemsSold)} current={s.itemsSold} previous={p?.itemsSold} />
          </div>
          <p className="-mt-3 text-xs text-gray-500">{s.cancelledOrders} cancelled · {count(s.uniqueCustomers)} paying customers · {kes(s.shippingCollected)} delivery fees · {kes(s.discountsGiven)} discounts given</p>

          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <h2 className="mb-3 text-sm font-black text-gray-950">Daily net sales</h2>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.daily} margin={{ left: 8, right: 8, top: 8 }}>
                  <CartesianGrid vertical={false} stroke="#e5e7eb" />
                  <XAxis dataKey="date" tickFormatter={shortDay} tick={{ fontSize: 11 }} minTickGap={16} />
                  <YAxis tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} tick={{ fontSize: 11 }} width={44} />
                  <Tooltip formatter={(v) => kes(Number(v))} labelFormatter={(l) => shortDay(String(l))} />
                  <Bar dataKey="netSales" name="Net sales" fill="#16a34a" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <Breakdown title="Payment methods" label="Method" rows={report.byPaymentMethod} total={s.netSales} />
            <Breakdown title="Order status" label="Status" rows={report.byStatus} total={s.netSales} />
            <Breakdown title="Sales by county (paid orders)" label="County" rows={report.byCounty.slice(0, 15)} total={s.netSales} />
            <section className="rounded-2xl border border-gray-200 bg-white p-5">
              <h2 className="mb-3 text-sm font-black text-gray-950">Top customers</h2>
              {report.topCustomers.length === 0 ? <p className="text-sm text-gray-500">No paying customers in this period.</p> : (
                <table className="w-full text-sm"><thead><tr className="text-left text-[10px] font-black uppercase tracking-wider text-gray-500"><th className="pb-2">Customer</th><th className="pb-2 text-right">Orders</th><th className="pb-2 text-right">Net sales</th></tr></thead>
                  <tbody className="divide-y divide-gray-100">{report.topCustomers.map((c) => <tr key={`${c.name}-${c.contact}`}><td className="py-2"><span className="font-semibold text-gray-800">{c.name}</span><span className="block text-xs text-gray-400">{c.contact}</span></td><td className="py-2 text-right text-gray-600">{c.orders}</td><td className="py-2 text-right font-bold">{kes(c.netSales)}</td></tr>)}</tbody></table>
              )}
            </section>
          </div>

          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <h2 className="mb-3 text-sm font-black text-gray-950">Top products (paid orders)</h2>
            {report.topProducts.length === 0 ? <p className="text-sm text-gray-500">No paid sales in this period.</p> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead><tr className="text-left text-[10px] font-black uppercase tracking-wider text-gray-500"><th className="pb-2">Product</th><th className="pb-2 text-right">Qty</th><th className="pb-2 text-right">Orders</th><th className="pb-2 text-right">Revenue</th></tr></thead>
                <tbody className="divide-y divide-gray-100">{report.topProducts.map((item) => <tr key={item.name}><td className="py-2 font-semibold text-gray-800">{item.name}</td><td className="py-2 text-right">{count(item.quantity)}</td><td className="py-2 text-right text-gray-600">{count(item.orders)}</td><td className="py-2 text-right font-bold">{kes(item.revenue)}</td></tr>)}</tbody></table></div>
            )}
          </section>

          <section className="rounded-2xl border border-gray-200 bg-white p-5">
            <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-black text-gray-950">Transactions ({count(report.transactions.length)})</h2>{report.transactions.length > 50 && <button type="button" onClick={() => setShowAll((v) => !v)} className="text-xs font-bold text-green-700">{showAll ? "Show first 50" : "Show all"}</button>}</div>
            <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-sm"><thead><tr className="text-left text-[10px] font-black uppercase tracking-wider text-gray-500"><th className="pb-2">Date</th><th className="pb-2">Order</th><th className="pb-2">Customer</th><th className="pb-2">County</th><th className="pb-2">Method</th><th className="pb-2">Payment</th><th className="pb-2">Status</th><th className="pb-2 text-right">Total</th></tr></thead>
              <tbody className="divide-y divide-gray-100">{transactions.length === 0 ? <tr><td colSpan={8} className="py-6 text-center text-gray-500">No orders match.</td></tr> : transactions.map((t) => <tr key={t.id}><td className="py-2 text-gray-600">{placed(t.date)}</td><td className="py-2 font-mono text-xs font-bold"><a href={`/dashboard/admin/orders/${t.id}`} className="hover:text-green-700">#{t.id.slice(0, 8)}</a></td><td className="py-2">{t.customer}</td><td className="py-2 text-gray-600">{t.county}</td><td className="py-2 text-gray-600">{t.paymentMethod}</td><td className="py-2">{t.paymentStatus}{t.refund ? <span className="block text-xs text-red-600">-{kes(t.refund)}</span> : null}</td><td className="py-2 text-gray-600">{t.status}</td><td className="py-2 text-right font-bold">{kes(t.total)}</td></tr>)}</tbody></table></div>
          </section>

          <details className="rounded-2xl border border-gray-200 bg-white p-5 text-sm text-gray-600">
            <summary className="cursor-pointer font-bold text-gray-900">How these figures are calculated</summary>
            <ul className="mt-3 list-disc space-y-1 pl-5">{Object.entries(report.definitions).map(([k, v]) => <li key={k}>{v}</li>)}</ul>
          </details>
        </div>
      )}
    </div>
  );
}

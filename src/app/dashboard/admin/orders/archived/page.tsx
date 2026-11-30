"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "react-hot-toast";
import { getAuth } from "firebase/auth";
import type { Order } from "@/types";
import { nairobiPlacedLabel } from "@/lib/order-admin";

type SortOption = "newest" | "oldest" | "highest" | "lowest";
type ArchiveSummary = { count: number; total: number };

const kes = (value: number) => `KES ${Number(value || 0).toLocaleString()}`;

async function adminToken() {
  const token = await getAuth().currentUser?.getIdToken();
  if (!token) throw new Error("Admin session unavailable. Please sign in again.");
  return token;
}

export default function ArchivedOrdersPage() {
  const [searchTerm, setSearchTerm] = useState("");
  const [sort, setSort] = useState<SortOption>("newest");
  const [orders, setOrders] = useState<Order[]>([]);
  const [summary, setSummary] = useState<ArchiveSummary | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [cursorHistory, setCursorHistory] = useState<Array<string | null>>([null]);
  const [page, setPage] = useState(1);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const loadOrders = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ view: "archived", sort });
      if (searchTerm.trim()) params.set("q", searchTerm.trim());
      if (cursor) params.set("cursor", cursor);
      const response = await fetch(`/api/admin/orders?${params}`, { headers: { Authorization: `Bearer ${await adminToken()}` }, signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Could not load archived orders");
      setOrders(data.orders || []);
      setNextCursor(data.nextCursor || null);
      if (data.archiveSummary) setSummary(data.archiveSummary);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) toast.error(error instanceof Error ? error.message : "Could not load archived orders");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [sort, searchTerm, cursor]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void loadOrders(controller.signal), searchTerm ? 300 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [loadOrders, searchTerm]);

  function resetPage() { setPage(1); setCursor(null); setCursorHistory([null]); }
  function nextPage() { if (!nextCursor) return; setCursorHistory((history) => [...history.slice(0, page), nextCursor]); setCursor(nextCursor); setPage((value) => value + 1); }
  function previousPage() { if (page <= 1) return; setCursor(cursorHistory[page - 2] || null); setPage((value) => value - 1); }

  async function restore(order: Order) {
    setRestoringId(order.id);
    try {
      const response = await fetch("/api/admin/orders", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${await adminToken()}` }, body: JSON.stringify({ action: "unarchive", orderId: order.id }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.success === false) throw new Error(data.message || "Could not restore the order");
      setOrders((rows) => rows.filter((row) => row.id !== order.id));
      setSummary((current) => current ? { count: Math.max(0, current.count - 1), total: Math.max(0, current.total - Number(order.total || 0)) } : current);
      toast.success(`Order #${order.id.slice(0, 10)} restored to the order list`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not restore the order");
    } finally {
      setRestoringId(null);
    }
  }

  return <div className="space-y-5">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="mb-1 text-[10px] font-black uppercase tracking-[.18em] text-green-700">Commerce operations</p>
        <h1 className="text-2xl font-black tracking-tight text-gray-950">Archived orders</h1>
        <p className="mt-1 max-w-2xl text-sm text-gray-500">Orders you archive are kept in full, with their items, payment and delivery details. They are hidden from the order list and left out of dashboard totals until you restore them.</p>
      </div>
      <Link href="/dashboard/admin/orders" className="inline-flex min-h-11 items-center justify-center rounded-xl border border-gray-200 bg-white px-4 text-sm font-bold text-gray-700 hover:bg-gray-50">Back to orders</Link>
    </header>

    <section className="grid gap-3 sm:grid-cols-2">
      <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-widest text-gray-400">Archived orders</p><p className="mt-1 text-2xl font-black text-gray-950">{summary ? summary.count.toLocaleString() : "…"}</p></div>
      <div className="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm"><p className="text-[10px] font-black uppercase tracking-widest text-gray-400">Value of archived orders</p><p className="mt-1 text-2xl font-black text-gray-950">{summary ? kes(summary.total) : "…"}</p><p className="text-xs text-gray-400">Not counted in dashboard revenue</p></div>
    </section>

    <section className="rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-gray-100 p-4 sm:flex-row sm:items-center">
        <label className="min-w-0 flex-1"><span className="sr-only">Search archived orders</span><input value={searchTerm} onChange={(event) => { setSearchTerm(event.target.value); resetPage(); }} placeholder="Search archived orders by ID, customer, phone or M-Pesa receipt" className="min-h-11 w-full rounded-xl border border-gray-200 bg-gray-50 px-4 text-sm outline-none transition focus:border-green-600 focus:bg-white focus:ring-4 focus:ring-green-600/10" /></label>
        <label><span className="sr-only">Sort archived orders</span><select value={sort} onChange={(event) => { setSort(event.target.value as SortOption); resetPage(); }} className="min-h-11 w-full rounded-xl border border-gray-200 bg-white px-3 text-sm font-semibold"><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="highest">Highest value</option><option value="lowest">Lowest value</option></select></label>
      </div>

      {loading ? <div className="px-6 py-16 text-center text-sm font-semibold text-gray-500">Loading archived orders...</div>
        : orders.length === 0 ? <div className="px-6 py-16 text-center"><p className="font-black text-gray-900">{searchTerm ? "No archived orders match that search" : "No archived orders yet"}</p><p className="mt-1 text-sm text-gray-500">Use the Archive button on an order in the Orders list or on its order page.</p></div>
        : <ul className="divide-y divide-gray-100">{orders.map((order) => {
          const open = expandedId === order.id;
          return <li key={order.id} className="p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
              <button type="button" onClick={() => setExpandedId(open ? null : order.id)} aria-expanded={open} className="grid min-w-0 flex-1 grid-cols-2 gap-x-4 gap-y-1 text-left text-sm sm:grid-cols-5">
                <span className="font-black text-gray-950">#{order.id.slice(0, 10)}<span className="block text-[10px] font-semibold text-gray-400">{order.items?.length || 0} item{order.items?.length === 1 ? "" : "s"}</span></span>
                <span className="text-gray-600">{nairobiPlacedLabel(order.date)}<span className="block text-[10px] text-gray-400">Placed</span></span>
                <span className="min-w-0"><span className="block truncate font-semibold text-gray-800">{order.userName || "Guest customer"}</span><span className="block truncate text-xs text-gray-400">{order.phone || order.userEmail || ""}</span></span>
                <span className="font-black text-gray-950">{kes(order.total)}<span className="block text-[10px] font-semibold text-gray-400">{order.paymentStatus || "Unpaid"} · {order.status}</span></span>
                <span className="text-xs text-gray-500">{order.archivedAt ? `Archived ${nairobiPlacedLabel(order.archivedAt)}` : "Archived"}{order.archivedBy ? <span className="block truncate text-[10px] text-gray-400">by {order.archivedBy}</span> : null}</span>
              </button>
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={() => setExpandedId(open ? null : order.id)} className="min-h-10 rounded-lg border border-gray-200 px-3 text-xs font-bold text-gray-700 hover:bg-gray-50">{open ? "Hide details" : "View details"}</button>
                <button type="button" disabled={restoringId === order.id} onClick={() => void restore(order)} className="min-h-10 rounded-lg bg-green-700 px-3 text-xs font-bold text-white hover:bg-green-800 disabled:opacity-50">{restoringId === order.id ? "Restoring..." : "Restore"}</button>
              </div>
            </div>
            {open ? <div className="mt-4 grid gap-4 rounded-xl bg-gray-50 p-4 text-sm md:grid-cols-2">
              <div>
                <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-gray-400">Items</p>
                <ul className="space-y-1">{(order.items || []).map((item, index) => <li key={`${item.id}-${index}`} className="flex justify-between gap-3"><span className="text-gray-700">{item.quantity} × {item.name}</span><span className="font-semibold text-gray-900">{kes(Number(item.price || 0) * Number(item.quantity || 0))}</span></li>)}</ul>
                <div className="mt-3 space-y-1 border-t border-gray-200 pt-2 text-xs text-gray-600">
                  <p className="flex justify-between"><span>Delivery</span><span>{kes(order.shippingCost)}</span></p>
                  {order.discountAmount ? <p className="flex justify-between"><span>Discount</span><span>-{kes(order.discountAmount)}</span></p> : null}
                  <p className="flex justify-between font-black text-gray-950"><span>Total</span><span>{kes(order.total)}</span></p>
                </div>
              </div>
              <div className="space-y-2 text-gray-700">
                <p><span className="block text-[10px] font-black uppercase tracking-widest text-gray-400">Delivery</span>{[order.shippingAddress?.details, order.shippingAddress?.county].filter(Boolean).join(", ") || "Not recorded"}</p>
                <p><span className="block text-[10px] font-black uppercase tracking-widest text-gray-400">Payment</span>{order.paymentMethod || "Not recorded"}{order.transactionId ? ` · ${order.transactionId}` : ""}</p>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Link href={`/dashboard/admin/orders/${order.id}`} className="rounded-lg bg-gray-950 px-3 py-2 text-xs font-bold text-white">Open full order</Link>
                  <Link href={`/orders/${order.id}/receipt`} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700">Receipt</Link>
                  <Link href={`/orders/${order.id}/invoice`} className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-gray-700">Invoice</Link>
                </div>
              </div>
            </div> : null}
          </li>;
        })}</ul>}

      {!loading && orders.length > 0 ? <footer className="flex flex-col gap-3 border-t border-gray-100 px-4 py-4 text-sm text-gray-500 sm:flex-row sm:items-center sm:justify-between"><span>Page {page} · {orders.length} orders</span><div className="flex items-center gap-2"><button type="button" disabled={page === 1} onClick={previousPage} className="min-h-10 rounded-lg border border-gray-200 px-3 font-bold text-gray-700 disabled:opacity-40">Previous</button><button type="button" disabled={!nextCursor} onClick={nextPage} className="min-h-10 rounded-lg border border-gray-200 px-3 font-bold text-gray-700 disabled:opacity-40">Next</button></div></footer> : null}
    </section>
  </div>;
}

// Sales report engine. Pure: the API, the on-screen report, the PDF and the
// Excel/CSV exports all read the same object, so their numbers always agree.
// Callers pass orders that are already date-scoped and archive-free.
import type { Order } from '../types/index.ts';
import { nairobiClock } from './nairobi-clock.ts';

export type ReportOrder = Omit<Order, 'paymentStatus'> & {
    refundStatus?: string;
    refundAmount?: number;
    mpesaReceiptNumber?: string;
    paymentStatus?: Order['paymentStatus'] | 'Refunded';
};

export interface SalesReportFilters {
    paymentStatus?: string;
    paymentMethod?: string;
    status?: string;
    county?: string;
}

export interface SalesSummary {
    /** All orders placed in the period (any status). */
    orders: number;
    /** Orders where money was received: paid, or paid then refunded. */
    paidOrders: number;
    /** Money received before refunds. */
    grossSales: number;
    /** Money returned to customers (M-Pesa reversals and refunds). */
    refunds: number;
    /** grossSales - refunds. */
    netSales: number;
    /** netSales / paid orders that were not fully refunded. */
    averageOrderValue: number;
    /** Orders still awaiting payment, and their value. */
    unpaidOrders: number;
    unpaidValue: number;
    cancelledOrders: number;
    itemsSold: number;
    shippingCollected: number;
    discountsGiven: number;
    uniqueCustomers: number;
}

export interface BreakdownRow {
    key: string;
    orders: number;
    netSales: number;
}

export interface ProductRow {
    name: string;
    quantity: number;
    revenue: number;
    orders: number;
}

export interface CustomerRow {
    name: string;
    contact: string;
    orders: number;
    netSales: number;
}

export interface DailyRow {
    date: string;
    orders: number;
    paidOrders: number;
    netSales: number;
}

export interface TransactionRow {
    id: string;
    date: string;
    customer: string;
    contact: string;
    county: string;
    paymentMethod: string;
    paymentStatus: string;
    status: string;
    items: number;
    total: number;
    refund: number;
    reference: string;
}

export interface SalesReport {
    period: { start: string; end: string; days: number };
    filters: SalesReportFilters;
    summary: SalesSummary;
    previous: SalesSummary | null;
    daily: DailyRow[];
    byPaymentMethod: BreakdownRow[];
    byStatus: BreakdownRow[];
    byCounty: BreakdownRow[];
    topProducts: ProductRow[];
    topCustomers: CustomerRow[];
    transactions: TransactionRow[];
    filterOptions: { paymentStatuses: string[]; paymentMethods: string[]; statuses: string[]; counties: string[] };
    definitions: Record<string, string>;
}

export const REPORT_DEFINITIONS: Record<string, string> = {
    grossSales: 'Order totals where payment was received (Paid, or Paid and later refunded).',
    refunds: 'Money returned to customers through reversals or refunds.',
    netSales: 'Gross sales minus refunds.',
    averageOrderValue: 'Net sales divided by paid orders that were not fully refunded.',
    unpaid: 'Orders placed in the period whose payment has not been received.',
    period: 'Dates are whole Africa/Nairobi days. Archived orders are excluded.',
};

const num = (value: unknown) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
};

export const isRefunded = (o: ReportOrder) => o.refundStatus === 'Reversed' || o.paymentStatus === 'Refunded';
export const wasPaid = (o: ReportOrder) => o.paymentStatus === 'Paid' || isRefunded(o);
export const refundOf = (o: ReportOrder) => (isRefunded(o) ? Math.min(num(o.refundAmount) || num(o.total), num(o.total)) : 0);
const netOf = (o: ReportOrder) => (wasPaid(o) ? num(o.total) - refundOf(o) : 0);

const methodLabel = (o: ReportOrder) => {
    const raw = String(o.paymentMethod || '').trim();
    if (!raw) return 'Not recorded';
    if (/m-?pesa/i.test(raw)) return 'M-Pesa';
    if (/whatsapp/i.test(raw)) return 'WhatsApp order';
    if (/cash|cod|delivery/i.test(raw)) return 'Cash';
    return raw;
};
const paymentStatusLabel = (o: ReportOrder) => (isRefunded(o) ? 'Refunded' : String(o.paymentStatus || 'Unpaid'));
const countyLabel = (o: ReportOrder) => String(o.shippingAddress?.county || '').trim() || 'Not given';
const customerName = (o: ReportOrder) => String(o.userName && o.userName !== 'User' ? o.userName : o.userEmail || o.phone || 'Guest');
const customerKey = (o: ReportOrder) => String(o.userId || o.userEmail || o.phone || o.userName || o.id);
const nairobiDay = (value: string) => nairobiClock(value)?.date || String(value).slice(0, 10);

export function applyReportFilters(orders: ReportOrder[], filters: SalesReportFilters): ReportOrder[] {
    return orders.filter((o) => {
        if (filters.paymentStatus && paymentStatusLabel(o) !== filters.paymentStatus) return false;
        if (filters.paymentMethod && methodLabel(o) !== filters.paymentMethod) return false;
        if (filters.status && o.status !== filters.status) return false;
        if (filters.county && countyLabel(o) !== filters.county) return false;
        return true;
    });
}

export function summarise(orders: ReportOrder[]): SalesSummary {
    const paid = orders.filter(wasPaid);
    const grossSales = paid.reduce((s, o) => s + num(o.total), 0);
    const refunds = paid.reduce((s, o) => s + refundOf(o), 0);
    const netSales = grossSales - refunds;
    const keptOrders = paid.filter((o) => refundOf(o) < num(o.total)).length;
    const unpaid = orders.filter((o) => !wasPaid(o) && o.status !== 'Cancelled');
    return {
        orders: orders.length,
        paidOrders: paid.length,
        grossSales,
        refunds,
        netSales,
        averageOrderValue: keptOrders ? netSales / keptOrders : 0,
        unpaidOrders: unpaid.length,
        unpaidValue: unpaid.reduce((s, o) => s + num(o.total), 0),
        cancelledOrders: orders.filter((o) => o.status === 'Cancelled').length,
        itemsSold: paid.filter((o) => !isRefunded(o)).reduce((s, o) => s + (o.items || []).reduce((q, i) => q + num(i.quantity), 0), 0),
        shippingCollected: paid.filter((o) => !isRefunded(o)).reduce((s, o) => s + num(o.shippingCost), 0),
        discountsGiven: paid.reduce((s, o) => s + num(o.discountAmount), 0),
        uniqueCustomers: new Set(paid.map(customerKey)).size,
    };
}

function breakdown(orders: ReportOrder[], keyOf: (o: ReportOrder) => string): BreakdownRow[] {
    const map = new Map<string, BreakdownRow>();
    for (const o of orders) {
        const key = keyOf(o);
        const row = map.get(key) || { key, orders: 0, netSales: 0 };
        row.orders += 1;
        row.netSales += netOf(o);
        map.set(key, row);
    }
    return [...map.values()].sort((a, b) => b.netSales - a.netSales || b.orders - a.orders);
}

function eachDay(start: string, end: string): string[] {
    const days: string[] = [];
    const cursor = new Date(`${start}T12:00:00Z`);
    const last = new Date(`${end}T12:00:00Z`);
    while (cursor <= last && days.length < 400) {
        days.push(cursor.toISOString().slice(0, 10));
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return days;
}

export function dayCount(start: string, end: string) {
    return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
}

/** The same number of days immediately before the period. */
export function previousPeriod(start: string, end: string) {
    const days = dayCount(start, end);
    const prevEnd = new Date(Date.parse(`${start}T00:00:00Z`) - 86400000);
    const prevStart = new Date(prevEnd.getTime() - (days - 1) * 86400000);
    return { start: prevStart.toISOString().slice(0, 10), end: prevEnd.toISOString().slice(0, 10) };
}

const distinct = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));

export function buildSalesReport(args: {
    orders: ReportOrder[];
    previousOrders?: ReportOrder[] | null;
    start: string;
    end: string;
    filters?: SalesReportFilters;
}): SalesReport {
    const filters = args.filters || {};
    const orders = applyReportFilters(args.orders, filters);
    const previous = args.previousOrders ? summarise(applyReportFilters(args.previousOrders, filters)) : null;

    const dailyMap = new Map(eachDay(args.start, args.end).map((date) => [date, { date, orders: 0, paidOrders: 0, netSales: 0 }]));
    for (const o of orders) {
        const row = dailyMap.get(nairobiDay(o.date));
        if (!row) continue;
        row.orders += 1;
        if (wasPaid(o)) row.paidOrders += 1;
        row.netSales += netOf(o);
    }

    const products = new Map<string, ProductRow>();
    for (const o of orders.filter((x) => wasPaid(x) && !isRefunded(x))) {
        for (const item of o.items || []) {
            const variant = item.selectedVariant?.name ? ` (${item.selectedVariant.name})` : '';
            const name = `${item.name || 'Unnamed item'}${variant}`;
            const row = products.get(name) || { name, quantity: 0, revenue: 0, orders: 0 };
            row.quantity += num(item.quantity);
            row.revenue += num(item.price) * num(item.quantity);
            row.orders += 1;
            products.set(name, row);
        }
    }

    const customers = new Map<string, CustomerRow>();
    for (const o of orders.filter(wasPaid)) {
        const key = customerKey(o);
        const row = customers.get(key) || { name: customerName(o), contact: String(o.phone || o.userEmail || ''), orders: 0, netSales: 0 };
        row.orders += 1;
        row.netSales += netOf(o);
        customers.set(key, row);
    }

    return {
        period: { start: args.start, end: args.end, days: dayCount(args.start, args.end) },
        filters,
        summary: summarise(orders),
        previous,
        daily: [...dailyMap.values()],
        byPaymentMethod: breakdown(orders, methodLabel),
        byStatus: breakdown(orders, (o) => String(o.status || 'Unknown')),
        byCounty: breakdown(orders.filter(wasPaid), countyLabel),
        topProducts: [...products.values()].sort((a, b) => b.revenue - a.revenue || b.quantity - a.quantity).slice(0, 25),
        topCustomers: [...customers.values()].filter((c) => c.netSales > 0).sort((a, b) => b.netSales - a.netSales).slice(0, 15),
        transactions: [...orders]
            .sort((a, b) => String(b.date).localeCompare(String(a.date)))
            .map((o) => ({
                id: String(o.id),
                date: String(o.date),
                customer: customerName(o),
                contact: String(o.phone || o.userEmail || ''),
                county: countyLabel(o),
                paymentMethod: methodLabel(o),
                paymentStatus: paymentStatusLabel(o),
                status: String(o.status || ''),
                items: (o.items || []).reduce((q, i) => q + num(i.quantity), 0),
                total: num(o.total),
                refund: refundOf(o),
                reference: String(o.mpesaReceiptNumber || o.transactionId || ''),
            })),
        filterOptions: {
            paymentStatuses: distinct(args.orders.map(paymentStatusLabel)),
            paymentMethods: distinct(args.orders.map(methodLabel)),
            statuses: distinct(args.orders.map((o) => String(o.status || ''))),
            counties: distinct(args.orders.map(countyLabel)),
        },
        definitions: REPORT_DEFINITIONS,
    };
}

/** Percentage change, or null when there is nothing to compare against. */
export function changePct(current: number, previous: number | undefined | null): number | null {
    if (previous == null || previous === 0) return null;
    return ((current - previous) / Math.abs(previous)) * 100;
}

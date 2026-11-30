import React from 'react';
import { Order } from '@/context/OrderContext';
import { useSettings } from '@/context/SettingsContext';
import { computeKPIs } from '@/lib/analytics-aggregations';
import { resolveDocumentBranding } from '@/lib/document-branding';
import { BRAND_DARK_GREEN, BRAND_GREEN, DocumentBrandMark } from './DocumentBrandMark';

interface SalesReportTemplateProps {
    orders: Order[];
    startDate?: Date;
    endDate?: Date;
}

const kes = (value: number) => `KES ${Math.round(value || 0).toLocaleString('en-KE')}`;
const day = (value: Date | string) =>
    new Date(value).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' });

function provenance(order: Order) {
    if (order.paymentMethod === 'M-Pesa' || order.paymentMethod === 'M-Pesa Checkout') return 'System verified';
    return order.paymentStatus === 'Paid' ? 'Admin recorded' : 'Pending settlement';
}

/**
 * A4 sales report. Laid out for paper first: the layout does not depend on
 * screen breakpoints (print widths fall below Tailwind's `md`), tables repeat
 * their header on every page, rows never split across pages, and brand colours
 * print as shown.
 */
export const SalesReportTemplate: React.FC<SalesReportTemplateProps> = ({ orders, startDate, endDate }) => {
    const { general } = useSettings();
    const brand = resolveDocumentBranding({
        companyName: general.companyName,
        address: general.address,
        supportPhone: general.supportPhone,
        supportEmail: general.supportEmail,
        websiteUrl: general.websiteUrl,
    });
    const kpis = computeKPIs(orders);
    const netRevenue = kpis.revenue - kpis.refundedRevenue;
    const reportPeriod = startDate || endDate
        ? `${startDate ? day(startDate) : 'Beginning'} – ${endDate ? day(endDate) : 'Present'}`
        : 'All time';

    const statusCounts = Object.entries(
        orders.reduce((acc, order) => {
            const key = order.status || 'Unknown';
            acc[key] = (acc[key] || 0) + 1;
            return acc;
        }, {} as Record<string, number>),
    ).sort((a, b) => b[1] - a[1]);

    const stats = [
        { label: 'Revenue (paid)', value: kes(kpis.revenue) },
        { label: 'Refunds', value: kes(kpis.refundedRevenue) },
        { label: 'Net revenue', value: kes(netRevenue), highlight: true },
        { label: 'Orders', value: kpis.orderCount.toLocaleString('en-KE') },
        { label: 'Paid orders', value: kpis.paidCount.toLocaleString('en-KE') },
        { label: 'Avg. paid order', value: kes(kpis.aov) },
    ];

    return (
        <div
            className="sales-report print-exact mx-auto max-w-4xl bg-white p-8 font-sans text-gray-800 print:max-w-none print:p-0"
            id="sales-report-template"
        >
            <style>{`
                @media print {
                    @page { size: A4; margin: 14mm 12mm; }
                    .sales-report table { page-break-inside: auto; }
                    .sales-report thead { display: table-header-group; }
                    .sales-report tfoot { display: table-row-group; }
                    .sales-report tr, .sales-report .avoid-break { break-inside: avoid; page-break-inside: avoid; }
                    .sales-report h2 { break-after: avoid; page-break-after: avoid; }
                }
            `}</style>

            {/* Branded header */}
            <div className="mb-8 flex items-start justify-between gap-6 pb-6" style={{ borderBottom: `3px solid ${BRAND_GREEN}` }}>
                <div>
                    <DocumentBrandMark className="mb-4" />
                    <h1 className="text-3xl font-black uppercase tracking-tight" style={{ color: BRAND_DARK_GREEN }}>Sales Report</h1>
                    <p className="mt-1 text-sm font-semibold text-gray-600">Period: {reportPeriod}</p>
                    <p className="mt-1 text-[10px] text-gray-500">Generated {new Date().toLocaleString('en-KE')} · Africa/Nairobi days</p>
                </div>
                <div className="text-right text-xs leading-relaxed text-gray-600">
                    <div className="text-base font-black" style={{ color: BRAND_DARK_GREEN }}>{brand.companyName}</div>
                    <p className="max-w-[220px]">{brand.address}</p>
                    <p>{brand.supportPhone}</p>
                    <p>{brand.supportEmail}</p>
                    <p>{brand.websiteUrl}</p>
                </div>
            </div>

            {/* Executive summary */}
            <section className="avoid-break mb-8">
                <h2 className="mb-3 border-l-4 pl-3 text-base font-black uppercase tracking-wide" style={{ borderColor: BRAND_GREEN, color: BRAND_DARK_GREEN }}>Summary</h2>
                <div className="grid grid-cols-3 gap-3">
                    {stats.map((stat) => (
                        <div
                            key={stat.label}
                            className="rounded-lg border p-3"
                            style={stat.highlight
                                ? { borderColor: BRAND_GREEN, backgroundColor: '#f0fdf4' }
                                : { borderColor: '#e5e7eb', backgroundColor: '#f9fafb' }}
                        >
                            <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500">{stat.label}</div>
                            <div className="mt-1 text-lg font-black" style={{ color: stat.highlight ? BRAND_DARK_GREEN : '#1f2937' }}>{stat.value}</div>
                        </div>
                    ))}
                </div>
                <p className="mt-2 text-[10px] text-gray-500">Revenue counts orders with payment status Paid. Refunds count reversed or refunded orders. Cancelled orders in period: {kpis.cancelledCount}.</p>
            </section>

            {/* Status breakdown */}
            <section className="avoid-break mb-8">
                <h2 className="mb-3 border-l-4 pl-3 text-base font-black uppercase tracking-wide" style={{ borderColor: BRAND_GREEN, color: BRAND_DARK_GREEN }}>Order status breakdown</h2>
                <table className="w-full border-collapse text-xs">
                    <thead>
                        <tr style={{ backgroundColor: BRAND_DARK_GREEN, color: '#ffffff' }}>
                            <th className="px-3 py-2 text-left font-bold">Status</th>
                            <th className="px-3 py-2 text-right font-bold">Orders</th>
                            <th className="px-3 py-2 text-right font-bold">Share</th>
                        </tr>
                    </thead>
                    <tbody>
                        {statusCounts.length === 0 ? (
                            <tr><td colSpan={3} className="border-b border-gray-200 px-3 py-3 text-center text-gray-500">No orders in this period.</td></tr>
                        ) : statusCounts.map(([status, count], index) => (
                            <tr key={status} style={{ backgroundColor: index % 2 ? '#f9fafb' : '#ffffff' }}>
                                <td className="border-b border-gray-200 px-3 py-2">{status}</td>
                                <td className="border-b border-gray-200 px-3 py-2 text-right">{count}</td>
                                <td className="border-b border-gray-200 px-3 py-2 text-right text-gray-600">{((count / kpis.orderCount) * 100).toFixed(1)}%</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </section>

            {/* Every transaction in range */}
            <section>
                <h2 className="mb-3 border-l-4 pl-3 text-base font-black uppercase tracking-wide" style={{ borderColor: BRAND_GREEN, color: BRAND_DARK_GREEN }}>
                    Transactions ({orders.length})
                </h2>
                <table className="w-full border-collapse text-[11px]">
                    <thead>
                        <tr style={{ backgroundColor: BRAND_DARK_GREEN, color: '#ffffff' }}>
                            <th className="px-2 py-2 text-left font-bold">Date</th>
                            <th className="px-2 py-2 text-left font-bold">Order</th>
                            <th className="px-2 py-2 text-left font-bold">Customer</th>
                            <th className="px-2 py-2 text-left font-bold">Method</th>
                            <th className="px-2 py-2 text-left font-bold">Payment</th>
                            <th className="px-2 py-2 text-left font-bold">Status</th>
                            <th className="px-2 py-2 text-right font-bold">Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        {orders.length === 0 ? (
                            <tr><td colSpan={7} className="border-b border-gray-200 px-2 py-3 text-center text-gray-500">No orders in this period.</td></tr>
                        ) : orders.map((order, index) => (
                            <tr key={order.id} style={{ backgroundColor: index % 2 ? '#f9fafb' : '#ffffff' }}>
                                <td className="whitespace-nowrap border-b border-gray-200 px-2 py-1.5 text-gray-600">{day(order.date)}</td>
                                <td className="whitespace-nowrap border-b border-gray-200 px-2 py-1.5 font-mono font-bold">#{String(order.id).slice(0, 8)}</td>
                                <td className="max-w-[160px] truncate border-b border-gray-200 px-2 py-1.5">{order.userName || order.userEmail || 'Guest'}</td>
                                <td className="border-b border-gray-200 px-2 py-1.5">{order.paymentMethod || '—'}</td>
                                <td className="border-b border-gray-200 px-2 py-1.5">
                                    {order.paymentStatus || 'Unpaid'}
                                    <span className="block text-[9px] text-gray-500">{provenance(order)}</span>
                                </td>
                                <td className="border-b border-gray-200 px-2 py-1.5">{order.status}</td>
                                <td className="whitespace-nowrap border-b border-gray-200 px-2 py-1.5 text-right font-bold">{kes(Number(order.total) || 0)}</td>
                            </tr>
                        ))}
                    </tbody>
                    {orders.length > 0 && (
                        <tfoot>
                            <tr className="avoid-break">
                                <td colSpan={6} className="px-2 py-2 text-right font-bold" style={{ borderTop: `2px solid ${BRAND_GREEN}` }}>Paid revenue</td>
                                <td className="whitespace-nowrap px-2 py-2 text-right font-black" style={{ borderTop: `2px solid ${BRAND_GREEN}`, color: BRAND_DARK_GREEN }}>{kes(kpis.revenue)}</td>
                            </tr>
                        </tfoot>
                    )}
                </table>
            </section>

            <p className="mt-6 text-center text-[10px] italic text-gray-500">
                Confidential: contains financial data for authorised {brand.companyName} staff only.
            </p>
        </div>
    );
};

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSalesReport, previousPeriod, changePct, type ReportOrder } from '../src/lib/sales-report.ts';

const base = { userId: 'u1', shippingCost: 0, paymentMethod: 'M-Pesa', shippingAddress: { county: 'Machakos', details: '' }, items: [{ id: 1, name: 'Maize seed', price: 500, quantity: 2 }] };
const orders = [
    { ...base, id: 'a', date: '2026-11-02T08:00:00.000Z', total: 1000, paymentStatus: 'Paid', status: 'Delivered' },
    { ...base, id: 'b', userId: 'u2', date: '2026-11-02T22:30:00.000Z', total: 1000, paymentStatus: 'Refunded', refundStatus: 'Reversed', refundAmount: 1000, status: 'Cancelled' },
    { ...base, id: 'c', userId: 'u3', date: '2026-11-03T09:00:00.000Z', total: 700, paymentStatus: 'Unpaid', status: 'Pending Payment', paymentMethod: 'Cash on delivery' },
    { ...base, id: 'd', userId: 'u1', date: '2026-11-03T10:00:00.000Z', total: 2000, paymentStatus: 'Paid', status: 'Processing', refundStatus: 'Reversed', refundAmount: 500 },
] as unknown as ReportOrder[];

test('refunded orders count in gross and refunds once, not twice', () => {
    const r = buildSalesReport({ orders, start: '2026-11-01', end: '2026-11-03' });
    assert.equal(r.summary.grossSales, 4000);
    assert.equal(r.summary.refunds, 1500);
    assert.equal(r.summary.netSales, 2500);
    assert.equal(r.summary.paidOrders, 3);
    assert.equal(r.summary.unpaidOrders, 1);
    assert.equal(r.summary.unpaidValue, 700);
    assert.equal(r.summary.averageOrderValue, 1250);
});

test('daily rows use Nairobi days and cover the whole period', () => {
    const r = buildSalesReport({ orders, start: '2026-11-01', end: '2026-11-03' });
    assert.deepEqual(r.daily.map((d) => d.date), ['2026-11-01', '2026-11-02', '2026-11-03']);
    // 22:30 UTC on the 2nd is 01:30 on the 3rd in Nairobi.
    assert.equal(r.daily[1].orders, 1);
    assert.equal(r.daily[2].orders, 3);
});

test('filters narrow every section and payment methods are normalised', () => {
    const r = buildSalesReport({ orders, start: '2026-11-01', end: '2026-11-03', filters: { paymentMethod: 'Cash' } });
    assert.equal(r.summary.orders, 1);
    assert.equal(r.transactions.length, 1);
    assert.ok(r.filterOptions.paymentMethods.includes('M-Pesa'));
});

test('previous period has the same length', () => {
    assert.deepEqual(previousPeriod('2026-11-01', '2026-11-30'), { start: '2026-10-02', end: '2026-10-31' });
    assert.equal(changePct(150, 100), 50);
    assert.equal(changePct(10, 0), null);
});

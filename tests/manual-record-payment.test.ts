import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adminOrderMutationSchema, paymentDateSchema } from '../src/lib/admin-order-mutations.ts';

test('payment date accepts HTML date inputs used by Record Payment modal', () => {
  assert.equal(paymentDateSchema.parse('2026-09-22'), '2026-09-22T12:00:00.000Z');
  assert.equal(paymentDateSchema.parse('2026-09-22T00:00:00.000Z'), '2026-09-22T00:00:00.000Z');
  assert.throws(() => paymentDateSchema.parse('22/09/2026'));
});

test('manual cash payment payload from Secure Record validates', () => {
  const parsed = adminOrderMutationSchema.parse({
    action: 'payment_status',
    orderId: '4OBGbMiNUhwmIZ1HfhRa',
    paymentStatus: 'Paid',
    transaction: {
      amount: 2,
      reference: 'XNFGTHD',
      date: '2026-09-22',
      method: 'Cash',
    },
  });
  assert.equal(parsed.action, 'payment_status');
  if (parsed.action === 'payment_status') {
    assert.equal(parsed.transaction?.date, '2026-09-22T12:00:00.000Z');
    assert.equal(parsed.transaction?.amount, 2);
    assert.equal(parsed.transaction?.reference, 'XNFGTHD');
  }
});

test('order details page surfaces API errors and normalizes date-only values', () => {
  const source = readFileSync(join(process.cwd(), 'src/app/dashboard/admin/orders/[id]/page.tsx'), 'utf8');
  assert.match(source, /T12:00:00\.000Z/);
  assert.match(source, /error instanceof Error \? error\.message/);
  assert.match(source, /payments\.manage/);
});

test('archive and unarchive order actions validate without extra fields', () => {
  assert.equal(adminOrderMutationSchema.parse({ action: 'archive', orderId: 'abc123' }).action, 'archive');
  assert.equal(adminOrderMutationSchema.parse({ action: 'unarchive', orderId: 'abc123' }).action, 'unarchive');
  assert.throws(() => adminOrderMutationSchema.parse({ action: 'archive' }));
  assert.throws(() => adminOrderMutationSchema.parse({ action: 'delete', orderId: 'abc123' }));
});

test('archived orders are left out of admin totals', async () => {
  const { activeOrders, isArchivedOrder } = await import('../src/lib/order-archive.ts');
  const rows = [{ id: 'a', total: 100 }, { id: 'b', total: 50, archived: true }, { id: 'c', total: 25, archived: false }];
  assert.deepEqual(activeOrders(rows).map((row) => row.id), ['a', 'c']);
  assert.equal(activeOrders(rows).reduce((sum, row) => sum + row.total, 0), 125);
  assert.equal(isArchivedOrder(rows[1]), true);
  const summary = readFileSync(join(process.cwd(), 'src/app/api/admin/reports/summary/route.ts'), 'utf8');
  assert.match(summary, /where\("archived", "==", true\)\.count\(\)/);
});

test('archived orders have their own admin page and menu link', async () => {
  const { permissionForAdminPath } = await import('../src/lib/admin-permissions.ts');
  assert.equal(permissionForAdminPath('/dashboard/admin/orders/archived'), 'orders.manage');
  const layout = readFileSync(join(process.cwd(), 'src/app/dashboard/admin/layout.tsx'), 'utf8');
  assert.match(layout, /name: 'Archived orders', href: '\/dashboard\/admin\/orders\/archived'/);
  const page = readFileSync(join(process.cwd(), 'src/app/dashboard/admin/orders/archived/page.tsx'), 'utf8');
  assert.match(page, /view: "archived"/);
  assert.match(page, /action: "unarchive"/);
});

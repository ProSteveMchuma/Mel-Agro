import assert from 'node:assert/strict';
import test from 'node:test';
import { findStockShortage, stockAfterOrder } from '../src/lib/checkout-stock.ts';

const sprayer = {
  name: 'JACTO SPRAYER HD 550',
  stockQuantity: 0,
  variants: [{ id: 'v20', name: '20LTR', stockQuantity: 4 }],
};

test('a pack line is checked against the pack, not the parent figure', () => {
  assert.equal(findStockShortage(sprayer, [{ id: 'p', quantity: 1, variantId: 'v20' }]), null);
});

test('a pack line still fails when the pack itself is short', () => {
  assert.deepEqual(
    findStockShortage(sprayer, [{ id: 'p', quantity: 3, variantId: 'v20' }, { id: 'p', quantity: 2, variantId: 'v20' }]),
    { kind: 'variant', available: 4, variantName: '20LTR' },
  );
});

test('a plain line is checked against the product stock', () => {
  assert.deepEqual(findStockShortage({ stockQuantity: 0 }, [{ id: 'p', quantity: 1 }]), { kind: 'product', available: 0 });
  assert.equal(findStockShortage({ stockQuantity: 2 }, [{ id: 'p', quantity: 2 }]), null);
});

test('an unknown pack is reported', () => {
  assert.deepEqual(findStockShortage(sprayer, [{ id: 'p', quantity: 1, variantId: 'gone' }]), { kind: 'variant_missing' });
});

test('stockAfterOrder takes from the pack and never drives the parent below 0', () => {
  const after = stockAfterOrder(sprayer, [{ id: 'p', quantity: 1, variantId: 'v20' }]);
  assert.equal(after.nextStock, 0);
  assert.equal(after.variants?.[0].stockQuantity, 3);
  assert.equal(after.inStock, true);
});

test('stockAfterOrder on a plain product lowers its stock', () => {
  const after = stockAfterOrder({ stockQuantity: 5 }, [{ id: 'p', quantity: 2 }]);
  assert.equal(after.nextStock, 3);
  assert.equal(after.inStock, true);
  assert.equal(after.variants, undefined);
});

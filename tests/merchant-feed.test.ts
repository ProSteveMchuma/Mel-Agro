import assert from 'node:assert/strict';
import test from 'node:test';
import { merchantFeedItems, merchantFeedXml } from '../src/lib/merchant-feed.ts';
import type { Product } from '../src/types/index.ts';

const base: Product = {
    id: 'abc123', name: 'Coragen 20SC', price: 1500, category: 'Crop Protection Products', brand: 'FMC',
    image: '/images/coragen.jpg', rating: 0, reviews: 0, inStock: true, stockQuantity: 5, lowStockThreshold: 1,
    description: 'Insecticide for caterpillars & borers <label rate>.',
};
const SITE = 'https://www.melagri.com';

test('simple product becomes one item with KES price and absolute links', () => {
    const [item] = merchantFeedItems([base], SITE);
    assert.equal(item.id, 'abc123');
    assert.equal(item.price, '1500.00 KES');
    assert.equal(item.availability, 'in_stock');
    assert.equal(item.link, 'https://www.melagri.com/products/coragen-20sc--abc123');
    assert.equal(item.image_link, 'https://www.melagri.com/images/coragen.jpg');
    assert.equal(item.identifier_exists, 'no');
});

test('variants become grouped items with their own price and stock', () => {
    const items = merchantFeedItems([{ ...base, variants: [
        { id: 'v1', name: '100ml', price: 900, stockQuantity: 3 },
        { id: 'v2', name: '1L', stockQuantity: 0 },
    ] }], SITE);
    assert.equal(items.length, 2);
    assert.deepEqual(items.map(i => [i.id, i.item_group_id, i.title, i.price, i.availability]), [
        ['abc123-v1', 'abc123', 'Coragen 20SC 100ml', '900.00 KES', 'in_stock'],
        ['abc123-v2', 'abc123', 'Coragen 20SC 1L', '1500.00 KES', 'out_of_stock'],
    ]);
});

test('archived, unpriced and imageless products are left out', () => {
    const items = merchantFeedItems([
        { ...base, id: 'a', archived: true },
        { ...base, id: 'b', price: 0 },
        { ...base, id: 'c', image: '' },
    ], SITE);
    assert.equal(items.length, 0);
});

test('xml escapes text', () => {
    const xml = merchantFeedXml([base], { url: SITE, name: 'Mel-Agri', description: 'Seeds & more' });
    assert.match(xml, /<g:description>Insecticide for caterpillars &amp; borers &lt;label rate&gt;\.<\/g:description>/);
    assert.match(xml, /<description>Seeds &amp; more<\/description>/);
    assert.ok(xml.startsWith('<?xml'));
});

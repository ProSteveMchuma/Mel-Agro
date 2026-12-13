import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogStats, catalogStatsSentence, formatKes, productPrices } from '../src/lib/seo.ts';

const products = [
    { price: 300, brand: 'Osho', category: 'Crop Protection Products', inStock: true, variants: [{ price: 300, stockQuantity: 2 }, { price: 1200, stockQuantity: 0 }] },
    { price: 50, brand: 'Simlaw', category: 'Seeds', inStock: false },
    { price: 23500, brand: 'Osho', category: 'Seeds', inStock: true },
    { price: 0, brand: '', category: 'Seeds', inStock: false },
];

test('productPrices lists every pack price and skips zero', () => {
    assert.deepEqual(productPrices(products[0]), [300, 1200]);
    assert.deepEqual(productPrices(products[3]), []);
});

test('catalogStats counts, ranks brands and categories by frequency, and finds the price range', () => {
    const stats = catalogStats(products);
    assert.equal(stats.count, 4);
    assert.equal(stats.inStock, 2);
    assert.equal(stats.minPrice, 50);
    assert.equal(stats.maxPrice, 23500);
    assert.deepEqual(stats.brands, ['Osho', 'Simlaw']);
    assert.deepEqual(stats.categories, ['Seeds', 'Crop Protection Products']);
});

test('catalogStatsSentence writes a plain factual sentence', () => {
    const stats = catalogStats(products);
    assert.equal(catalogStatsSentence(stats, 'product', { brandsLabel: true }),
        '4 products from 2 brands including Osho and Simlaw, priced from KES 50 to KES 23,500.');
    assert.equal(catalogStatsSentence(catalogStats([products[1]]), 'Simlaw product', { categoriesLabel: true }),
        '1 Simlaw product across Seeds, priced at KES 50.');
    assert.equal(catalogStatsSentence(catalogStats([]), 'product'), '');
    assert.equal(formatKes(1234.4), 'KES 1,234');
});

test('catalogStatsSentence can leave brand names out for short meta descriptions', () => {
    assert.equal(catalogStatsSentence(catalogStats(products), 'product', { brandsLabel: true, names: false }),
        '4 products from 2 brands, priced from KES 50 to KES 23,500.');
});

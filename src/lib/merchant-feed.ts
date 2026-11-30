import type { Product } from '../types/index.ts';
import { productSeoPath } from './seo.ts';

/**
 * Google Merchant Center product feed (RSS 2.0 with the g: namespace).
 * One item per product, or one per pack size when a product has variants,
 * grouped with item_group_id so Google shows them as one product.
 * Spec: https://support.google.com/merchants/answer/7052112
 */

type FeedSite = { url: string; name: string; description: string };

function xmlEscape(value: string): string {
    return value
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function clean(value: unknown, max: number): string {
    return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function absolute(siteUrl: string, path: string): string {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    return `${siteUrl}${path.startsWith('/') ? path : `/${path}`}`;
}

function price(amount: number): string {
    return `${amount.toFixed(2)} KES`;
}

export type MerchantFeedItem = Record<string, string | string[]>;

export function merchantFeedItems(products: Product[], siteUrl: string): MerchantFeedItem[] {
    const items: MerchantFeedItem[] = [];
    for (const product of products) {
        if (product.archived) continue;
        const basePrice = Number(product.price);
        const name = clean(product.name, 150);
        if (!name || !Number.isFinite(basePrice) || basePrice <= 0) continue;
        const images = (product.images?.length ? product.images : [product.image]).filter(Boolean).map(img => absolute(siteUrl, img));
        if (!images.length) continue;

        const id = String(product.id);
        const link = absolute(siteUrl, productSeoPath(product));
        const description = clean(product.description, 5000)
            || `${name} from the ${product.category} range at Mel-Agri, delivered across Kenya.`;
        const common: MerchantFeedItem = {
            link,
            description,
            image_link: images[0],
            ...(images.length > 1 ? { additional_image_link: images.slice(1, 11) } : {}),
            condition: 'new',
            ...(product.brand ? { brand: clean(product.brand, 70) } : {}),
            identifier_exists: 'no',
            product_type: [product.category, product.subCategory].filter(Boolean).map(v => clean(v, 100)).join(' > '),
        };

        const variants = (product.variants || []).filter(v => v && v.id);
        if (variants.length) {
            for (const variant of variants) {
                const variantPrice = Number(variant.price ?? basePrice);
                if (!Number.isFinite(variantPrice) || variantPrice <= 0) continue;
                const size = clean(variant.name, 40);
                items.push({
                    ...common,
                    id: clean(`${id}-${variant.id}`, 50),
                    item_group_id: clean(id, 50),
                    title: clean(size && !name.toLowerCase().includes(size.toLowerCase()) ? `${name} ${size}` : name, 150),
                    ...(size ? { size } : {}),
                    ...(variant.image ? { image_link: absolute(siteUrl, variant.image) } : {}),
                    availability: Number(variant.stockQuantity) > 0 ? 'in_stock' : 'out_of_stock',
                    price: price(variantPrice),
                    ...(variant.sku ? { mpn: clean(variant.sku, 70) } : {}),
                });
            }
        } else {
            items.push({
                ...common,
                id: clean(id, 50),
                title: name,
                availability: product.inStock ? 'in_stock' : 'out_of_stock',
                price: price(basePrice),
                ...(product.productCode ? { mpn: clean(product.productCode, 70) } : {}),
            });
        }
    }
    return items;
}

export function merchantFeedXml(products: Product[], site: FeedSite): string {
    const items = merchantFeedItems(products, site.url).map(item => {
        const fields = Object.entries(item).flatMap(([key, value]) =>
            (Array.isArray(value) ? value : [value]).map(v => `      <g:${key}>${xmlEscape(v)}</g:${key}>`));
        return `    <item>\n${fields.join('\n')}\n    </item>`;
    });
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
        '  <channel>',
        `    <title>${xmlEscape(site.name)}</title>`,
        `    <link>${xmlEscape(site.url)}</link>`,
        `    <description>${xmlEscape(site.description)}</description>`,
        ...items,
        '  </channel>',
        '</rss>',
        '',
    ].join('\n');
}

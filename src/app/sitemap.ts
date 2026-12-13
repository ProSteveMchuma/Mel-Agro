import { MetadataRoute } from 'next';
import { getGuides } from '@/lib/guides';
import { SITE_URL } from '@/lib/site';
import { getAllProductsServerCached } from '@/lib/products-server';
import { productSeoPath, slugifySeoValue } from '@/lib/seo';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const toDate = (value: unknown): Date | undefined => {
        if (!value) return undefined;
        if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
            return (value as { toDate: () => Date }).toDate();
        }
        const date = new Date(value as string | number | Date);
        return Number.isNaN(date.getTime()) ? undefined : date;
    };

    const staticRoutes: MetadataRoute.Sitemap = [
        { url: SITE_URL, changeFrequency: 'daily', priority: 1.0 },
        { url: `${SITE_URL}/products`, changeFrequency: 'daily', priority: 0.9 },
        { url: `${SITE_URL}/guides`, changeFrequency: 'weekly', priority: 0.85 },
        { url: `${SITE_URL}/services`, changeFrequency: 'monthly', priority: 0.8 },
        { url: `${SITE_URL}/bulk`, changeFrequency: 'monthly', priority: 0.8 },
        { url: `${SITE_URL}/about`, changeFrequency: 'monthly', priority: 0.7 },
        { url: `${SITE_URL}/contact`, changeFrequency: 'monthly', priority: 0.7 },
        { url: `${SITE_URL}/delivery`, changeFrequency: 'monthly', priority: 0.6 },
        { url: `${SITE_URL}/returns`, changeFrequency: 'yearly', priority: 0.4 },
        { url: `${SITE_URL}/help`, changeFrequency: 'monthly', priority: 0.5 },
        { url: `${SITE_URL}/terms`, changeFrequency: 'yearly', priority: 0.3 },
        { url: `${SITE_URL}/privacy`, changeFrequency: 'yearly', priority: 0.3 },
    ];

    let productRoutes: MetadataRoute.Sitemap = [];
    let categoryRoutes: MetadataRoute.Sitemap = [];
    try {
        const products = await getAllProductsServerCached(1000);
        productRoutes = products.map((product) => {
            const updated = toDate((product as any).updatedAt) || toDate((product as any).createdAt);
            const images = (product.images?.length ? product.images : [product.image])
                .filter(Boolean)
                .slice(0, 5)
                .map(img => (/^https?:\/\//i.test(img) ? img : `${SITE_URL}${img.startsWith('/') ? img : `/${img}`}`));
            return {
                url: `${SITE_URL}${productSeoPath(product)}`,
                ...(images.length ? { images } : {}),
                ...(updated ? { lastModified: updated } : {}),
                changeFrequency: 'weekly' as const,
                priority: 0.7,
            };
        });

        const categories = new Set<string>();
        const brands = new Set<string>();
        products.forEach(product => {
            if (product.category) categories.add(product.category);
            if (product.brand) brands.add(product.brand);
        });
        categoryRoutes = Array.from(categories).map(category => ({
            url: `${SITE_URL}/categories/${slugifySeoValue(category)}`,
            changeFrequency: 'weekly' as const,
            priority: 0.8,
        })).concat(Array.from(brands).map(brand => ({
            url: `${SITE_URL}/brands/${slugifySeoValue(brand)}`,
            changeFrequency: 'weekly' as const,
            priority: 0.7,
        })));
    } catch (error) {
        console.error("Error generating product sitemap entries:", error);
    }

    let guideRoutes: MetadataRoute.Sitemap = [];
    try {
        const guides = await getGuides();
        guideRoutes = (guides || []).map((g: any) => ({
            url: `${SITE_URL}/guides/${g.slug}`,
            ...(g.updatedAt ? { lastModified: new Date(g.updatedAt) } : {}),
            changeFrequency: 'monthly' as const,
            priority: 0.65,
        }));
    } catch (error) {
        console.error("Error generating guide sitemap entries:", error);
    }

    return [...staticRoutes, ...categoryRoutes, ...productRoutes, ...guideRoutes];
}

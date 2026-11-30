import { getAllProductsServerCached } from '@/lib/products-server';
import { merchantFeedXml } from '@/lib/merchant-feed';
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from '@/lib/site';

// Google Merchant Center fetches this URL on a schedule (set up in Merchant Center).
export const revalidate = 3600;

export async function GET() {
    const products = await getAllProductsServerCached(1000);
    const xml = merchantFeedXml(products, { url: SITE_URL, name: SITE_NAME, description: SITE_DESCRIPTION });
    return new Response(xml, {
        headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400',
        },
    });
}

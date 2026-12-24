import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import CatalogLandingPage from '@/components/seo/CatalogLandingPage';
import { getAllProductsServerCached, getProductsByTaxonomyCached, getUniqueBrandsCached } from '@/lib/products-server';
import { absoluteUrl } from '@/lib/site';
import { catalogStats, catalogStatsSentence, productSeoPath, resolveSeoValue, slugifySeoValue, truncateMetaDescription } from '@/lib/seo';

type Props = { params: Promise<{ slug: string }> };

// Refresh brand landing pages hourly (ISR) so new products, prices and stock
// appear without a redeploy.
export const revalidate = 3600;

export async function generateStaticParams() {
    return (await getUniqueBrandsCached()).map(brand => ({ slug: slugifySeoValue(brand) }));
}

async function brandFor(slug: string) { return resolveSeoValue(slug, await getUniqueBrandsCached()); }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { slug } = await params;
    const brand = await brandFor(slug);
    if (!brand) return { title: 'Brand Not Found', robots: { index: false, follow: false } };
    const canonical = `/brands/${slugifySeoValue(brand)}`;
    const stats = catalogStats(await getProductsByTaxonomyCached('brand', brand, 200));
    const title = brand.length > 24 ? `${brand} Products in Kenya` : `${brand} Products in Kenya: Prices & Delivery`;
    const description = truncateMetaDescription(`Buy ${brand} online at Mel-Agri: ${catalogStatsSentence(stats, 'product', { categoriesLabel: true }) || 'current prices and pack sizes.'} Pay with M-PESA, delivered across Kenya.`);
    return { title, description, alternates: { canonical }, openGraph: { title, description, url: canonical, type: 'website', images: ['/images/melagri-social.jpg'] } };
}

export default async function BrandPage({ params }: Props) {
    const { slug } = await params;
    const brands = await getUniqueBrandsCached();
    const brand = resolveSeoValue(slug, brands);
    if (!brand) notFound();
    const products = await getProductsByTaxonomyCached('brand', brand, 200);
    const canonical = `/brands/${slugifySeoValue(brand)}`;
    const stats = catalogStats(products);
    const statsSentence = catalogStatsSentence(stats, `${brand} product`, { categoriesLabel: true });
    const summary = `${statsSentence ? `Mel-Agri stocks ${statsSentence.charAt(0).toLowerCase()}${statsSentence.slice(1)} ` : ''}${stats.inStock ? `${stats.inStock} ${stats.inStock === 1 ? 'is' : 'are'} in stock now. ` : ''}Compare pack sizes, prices and availability, then order online for delivery across Kenya.`;
    const guidance = ['Confirm the brand, product name, and intended use.', 'Compare pack options, specifications, stock, and delivered cost.', 'For regulated or safety-sensitive products, follow the registered label and qualified professional advice.'];
    const faq = [{ question: `Are ${brand} prices shown online?`, answer: 'Yes. Each listing shows the current catalogue price and available pack variants, subject to stock updates.' }, { question: `Can ${brand} products be delivered across Kenya?`, answer: 'Eligible stocked products can be delivered countrywide. Checkout shows the charge and estimated delivery range for the selected county.' }];
    const graph = { '@context': 'https://schema.org', '@type': 'CollectionPage', url: absoluteUrl(canonical), name: `${brand} agricultural products in Kenya`, description: summary, mainEntity: { '@type': 'ItemList', numberOfItems: products.length, itemListElement: products.map((product, index) => ({ '@type': 'ListItem', position: index + 1, url: absoluteUrl(productSeoPath(product)), name: product.name })) } };
    const categoryLinks = stats.categories.map(item => ({ label: item, href: `/categories/${slugifySeoValue(item)}` }));
    // Link to brands that sell in the same categories, so related brand pages reach each other.
    const sameCategories = new Set(stats.categories);
    const neighbours = catalogStats((await getAllProductsServerCached(1000)).filter(p => sameCategories.has(p.category))).brands;
    const otherBrands = [...new Set(neighbours.map(item => resolveSeoValue(slugifySeoValue(item), brands)).filter((item): item is string => Boolean(item) && item !== brand))].slice(0, 8).map(item => ({ label: item, href: `/brands/${slugifySeoValue(item)}` }));
    const relatedLinks = [...categoryLinks, ...otherBrands];
    return <><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(graph) }} /><CatalogLandingPage eyebrow="Shop by manufacturer" title={`${brand} products`} summary={summary} products={products} guidance={guidance} faq={faq} relatedLinks={relatedLinks} filtersHref={`/products?brand=${encodeURIComponent(brand)}`} /></>;
}

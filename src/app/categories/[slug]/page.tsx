import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import CatalogLandingPage from '@/components/seo/CatalogLandingPage';
import { getProductsByTaxonomyCached, getUniqueCategoriesCached } from '@/lib/products-server';
import { absoluteUrl } from '@/lib/site';
import { catalogStats, catalogStatsSentence, categoryEditorial, productSeoPath, resolveSeoValue, slugifySeoValue, truncateMetaDescription } from '@/lib/seo';

type Props = { params: Promise<{ slug: string }> };

// Refresh category landing pages hourly (ISR) so new products, prices and
// stock appear without a redeploy.
export const revalidate = 3600;

export async function generateStaticParams() {
    return (await getUniqueCategoriesCached()).map(category => ({ slug: slugifySeoValue(category) }));
}

async function categoryFor(slug: string) {
    return resolveSeoValue(slug, await getUniqueCategoriesCached());
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    const { slug } = await params;
    const category = await categoryFor(slug);
    if (!category) return { title: 'Category Not Found', robots: { index: false, follow: false } };
    const canonical = `/categories/${slugifySeoValue(category)}`;
    const products = await getProductsByTaxonomyCached('category', category, 200);
    const stats = catalogStats(products);
    const title = `Buy ${category} Online in Kenya`;
    const description = truncateMetaDescription(`Shop ${catalogStatsSentence(stats, 'product', { brandsLabel: true, names: false }) || `${category} online.`} ${stats.brands.length ? `Top brands: ${stats.brands.slice(0, 2).join(', ')}. ` : ''}Delivered across Kenya, pay with M-PESA.`);
    return { title, description, alternates: { canonical }, openGraph: { title, description, type: 'website', url: canonical, images: ['/images/melagri-social.jpg'] } };
}

export default async function CategoryPage({ params }: Props) {
    const { slug } = await params;
    const categories = await getUniqueCategoriesCached();
    const category = resolveSeoValue(slug, categories);
    if (!category) notFound();
    const products = await getProductsByTaxonomyCached('category', category, 200);
    const editorial = categoryEditorial(category);
    const canonical = `/categories/${slugifySeoValue(category)}`;
    const graph = { '@context': 'https://schema.org', '@graph': [{ '@type': 'CollectionPage', '@id': `${absoluteUrl(canonical)}#page`, url: absoluteUrl(canonical), name: `${category} in Kenya`, description: editorial.summary, breadcrumb: { '@id': `${absoluteUrl(canonical)}#breadcrumbs` }, mainEntity: { '@type': 'ItemList', numberOfItems: products.length, itemListElement: products.map((product, index) => ({ '@type': 'ListItem', position: index + 1, url: absoluteUrl(productSeoPath(product)), name: product.name })) } }, { '@type': 'BreadcrumbList', '@id': `${absoluteUrl(canonical)}#breadcrumbs`, itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: absoluteUrl('/') }, { '@type': 'ListItem', position: 2, name: 'Products', item: absoluteUrl('/products') }, { '@type': 'ListItem', position: 3, name: category, item: absoluteUrl(canonical) }] }, { '@type': 'FAQPage', mainEntity: editorial.faq.map(item => ({ '@type': 'Question', name: item.question, acceptedAnswer: { '@type': 'Answer', text: item.answer } })) }] };
    const stats = catalogStats(products);
    const statsSentence = catalogStatsSentence(stats, 'product', { brandsLabel: true });
    const summary = [statsSentence, editorial.summary].filter(Boolean).join(' ');
    const brandLinks = stats.brands.slice(0, 8).map(item => ({ label: `${item}`, href: `/brands/${slugifySeoValue(item)}` }));
    const categoryLinks = categories.filter(item => item !== category).map(item => ({ label: item, href: `/categories/${slugifySeoValue(item)}` }));
    const relatedLinks = [...brandLinks, ...categoryLinks];
    return <><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(graph) }} /><CatalogLandingPage eyebrow={editorial.eyebrow} title={category} summary={summary} products={products} guidance={editorial.guidance} faq={editorial.faq} relatedLinks={relatedLinks} filtersHref={`/products?category=${encodeURIComponent(category)}`} /></>;
}

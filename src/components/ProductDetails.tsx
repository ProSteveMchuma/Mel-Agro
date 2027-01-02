"use client";
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import ProductCard from "@/components/ProductCard";
import Link from 'next/link';
import Image from 'next/image';
import type { Product } from '@/lib/products';
import { useCart } from '@/context/CartContext';
import { useAuth } from '@/context/AuthContext';
import { useWishlist } from '@/context/WishlistContext';
import { toast } from "react-hot-toast";
import Logo from '@/components/Logo';
import IntelligentDescription from '@/components/IntelligentDescription';
import ProductFaqs from '@/components/ProductFaqs';
import { useLiveProduct } from '@/context/ProductContext';
import { slugifySeoValue } from '@/lib/seo';
import { whatsAppUrl } from '@/lib/site';
import BackInStockForm from '@/components/BackInStockForm';
import RecentlyViewed from '@/components/RecentlyViewed';
import { getDeliveryCost, KENYAN_COUNTIES, FREE_SHIPPING_THRESHOLD } from '@/lib/delivery';
import { useShippingZones } from '@/hooks/useShippingZones';
import { recordRecentlyViewed } from '@/lib/recently-viewed';
import { useBehavior } from '@/context/BehaviorContext';
import { skipImageOptimizer } from '@/lib/product-image';

interface ProductDetailsProps {
    id: string;
    initialProduct: Product;
    initialRelatedProducts?: Product[];
    initialComplementProducts?: Product[];
}

export default function ProductDetails({ id, initialProduct, initialRelatedProducts = [], initialComplementProducts = [] }: ProductDetailsProps) {
    // Seed from the server HTML, then overlay live Firestore stock so restocks
    // show immediately instead of waiting for the hourly catalogue cache.
    const product = useLiveProduct(initialProduct);
    const [relatedProducts] = useState<Product[]>(initialRelatedProducts);
    const [complementProducts] = useState<Product[]>(initialComplementProducts);
    const [quantity, setQuantity] = useState(1);
    const [activeTab, setActiveTab] = useState<'description' | 'specifications' | 'usage'>('description');
    const { user } = useAuth();
    const router = useRouter();
    const { addToWishlist, removeFromWishlist, isInWishlist } = useWishlist();
    const { trackAction } = useBehavior();

    const firstVariant = product.variants?.length === 1 ? product.variants[0] : null;
    const [selectedImage, setSelectedImage] = useState<string>(firstVariant?.image || product.image || "");
    const [selectedVariantId, setSelectedVariantId] = useState<string | null>(firstVariant ? String(firstVariant.id) : null);
    const [estimateCounty, setEstimateCounty] = useState<string>(() => user?.county || user?.city || 'Nairobi');

    const userCity = user?.city || user?.county;
    const inWishlist = isInWishlist(product.id);
    const hasVariants = Boolean(product.variants?.length);
    const selectedVariant = product.variants?.find(variant => String(variant.id) === selectedVariantId)
        || (product.variants?.length === 1 ? product.variants[0] : undefined);
    const requiresVariantSelection = hasVariants && !selectedVariant;
    const availableStock = Number(selectedVariant?.stockQuantity ?? (hasVariants ? 0 : product.stockQuantity ?? product.stock ?? 0));
    const canPurchase = !requiresVariantSelection && product.inStock !== false && availableStock > 0;
    const selectedPrice = Number(selectedVariant?.price ?? product.price);

    useEffect(() => {
        if (availableStock > 0 && quantity > availableStock) setQuantity(availableStock);
    }, [availableStock, quantity]);

    useEffect(() => {
        const fromProfile = user?.county || user?.city;
        if (fromProfile) setEstimateCounty(fromProfile);
    }, [user?.county, user?.city]);

    useEffect(() => {
        import('@/lib/analytics').then(({ AnalyticsService }) => {
            AnalyticsService.logView(id);
        });
        recordRecentlyViewed(id);
        trackAction('product_view', { id, name: product.name, category: product.category });
        // Only re-record when the product page id changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]);

    useEffect(() => {
        if (!product || !product.images || product.images.length <= 1) return;

        const interval = setInterval(() => {
            setSelectedImage(prev => {
                const currentIndex = product.images!.indexOf(prev);
                const nextIndex = (currentIndex + 1) % product.images!.length;
                return product.images![nextIndex];
            });
        }, 6000);

        return () => clearInterval(interval);
    }, [product]);

    const { addToCart } = useCart();

    const lineTotal = selectedPrice * quantity;
    const { zones: shippingZones } = useShippingZones();
    const deliveryEstimate = getDeliveryCost(estimateCounty || 'Nairobi', lineTotal, shippingZones);

    const toggleWishlist = () => {
        if (inWishlist) {
            removeFromWishlist(product.id);
            return;
        }
        addToWishlist({
            id: product.id,
            name: product.name,
            price: product.price,
            image: product.image,
            images: product.images,
            category: product.category,
            description: product.description,
            brand: product.brand,
            productCode: product.productCode,
            variants: product.variants,
            inStock: product.inStock,
            rating: product.rating,
            reviews: product.reviews,
            stockQuantity: product.stockQuantity,
            lowStockThreshold: product.lowStockThreshold,
        });
    };

    const handleAddToCart = (e?: React.MouseEvent) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }

        if (requiresVariantSelection) {
            toast.error('Please select a size or weight first');
            return;
        }
        if (!canPurchase) {
            toast.error(`${product.name} is currently out of stock`);
            return;
        }
        addToCart(product, quantity, selectedVariant || undefined);
    };

    const handleBuyNow = (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (requiresVariantSelection) {
            toast.error('Please select a size or weight first');
            return;
        }
        if (!canPurchase) {
            toast.error(`${product.name} is currently out of stock`);
            return;
        }
        if (addToCart(product, quantity, selectedVariant || undefined)) {
            router.push('/checkout');
        }
    };

    const images = product.images && product.images.length > 0 ? product.images : [product.image];
    const displayImage = selectedImage || product.image;

    const safeImage = (typeof displayImage === 'string' && displayImage.startsWith('http'))
        ? displayImage
        : "https://placehold.co/400x400?text=No+Image";

    return (
        <div className="min-h-screen flex flex-col bg-white font-sans text-gray-900">
            <Header />

            <main className="flex-grow container-custom py-8 pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-8">
                {/* Breadcrumbs */}
                <nav className="flex items-center gap-2 text-xs text-gray-500 mb-8 font-medium">
                    <Link href="/" className="hover:text-green-600">Home</Link>
                    <span>/</span>
                    <Link href={`/categories/${slugifySeoValue(product.category)}`} className="hover:text-green-600">{product.category}</Link>
                    <span>/</span>
                    <span className="text-gray-900 truncate max-w-[200px]">{product.name}</span>
                </nav>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-16 mb-16">
                    {/* Left Column: Images */}
                    <div className="space-y-6">
                        <div className="relative bg-gray-100 rounded-xl overflow-hidden aspect-square mx-auto max-w-lg lg:max-w-none">
                            <div className="absolute top-4 left-4 flex flex-col gap-2 z-10">
                                {canPurchase ? (
                                    <span className="bg-green-500 text-white text-[10px] font-bold px-2 py-1 rounded-sm uppercase tracking-wide">
                                        In Stock{availableStock <= 10 ? ` · ${availableStock} left` : ''}
                                    </span>
                                ) : (
                                    <span className="bg-gray-800 text-white text-[10px] font-bold px-2 py-1 rounded-sm uppercase tracking-wide">
                                        {requiresVariantSelection ? 'Select option' : 'Out of Stock'}
                                    </span>
                                )}
                            </div>

                            {/* Watermark */}
                            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 opacity-20 pointer-events-none z-10 select-none">
                                <Logo className="scale-150" />
                            </div>

                            <AnimatePresence mode="wait">
                                <motion.div
                                    key={safeImage}
                                    initial={{ opacity: 0 }}
                                    animate={{ opacity: 1 }}
                                    exit={{ opacity: 0 }}
                                    transition={{ duration: 1.5, ease: "easeInOut" }}
                                    className="relative w-full h-full"
                                >
                                    <Image
                                        src={safeImage}
                                        alt={product.brand ? `${product.name} by ${product.brand}` : product.name}
                                        fill
                                        sizes="(max-width: 1024px) 100vw, 50vw"
                                        unoptimized={skipImageOptimizer(safeImage)}
                                        className="object-contain p-8 hover:scale-105 transition-transform duration-500"
                                        priority
                                    />
                                </motion.div>
                            </AnimatePresence>
                        </div>

                        {/* Thumbnails */}
                        {images.length > 1 && (
                            <div className="flex gap-4 justify-center overflow-x-auto pb-2">
                                {images.map((img, idx) => (
                                    <button
                                        key={idx}
                                        onClick={() => setSelectedImage(img)}
                                        className={`w-16 h-16 flex-shrink-0 rounded-lg border-2 overflow-hidden transition-all ${selectedImage === img ? 'border-green-500 scale-110' : 'border-transparent hover:border-gray-200'}`}
                                    >
                                        <div className="relative w-full h-full bg-gray-50">
                                            <Image src={img} alt={`${product.name} Image ${idx + 1}`} fill sizes="80px" unoptimized={skipImageOptimizer(img)} className="object-cover" />
                                        </div>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Right Column: Info */}
                    <div className="flex flex-col">
                        <span className="text-green-600 font-bold text-xs uppercase tracking-wider mb-2">
                            {product.brand
                                ? <Link href={`/brands/${slugifySeoValue(product.brand)}`} className="hover:underline">{product.brand}</Link>
                                : "MEL-AGRI QUALITY"}
                        </span>

                        <div className="flex justify-between items-start">
                            <h1 className="text-3xl font-bold text-gray-900 mb-2 leading-tight">{product.name}</h1>
                            <button
                                type="button"
                                onClick={toggleWishlist}
                                aria-label={inWishlist ? 'Remove from wishlist' : 'Add to wishlist'}
                                className={`transition-colors ${inWishlist ? 'text-red-500' : 'text-gray-400 hover:text-red-500'}`}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill={inWishlist ? 'currentColor' : 'none'} viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
                                </svg>
                            </button>
                        </div>

                        {/* Variants Case: Sizes/Weight */}
                        {product.variants && product.variants.length > 0 && (
                            <div className="mb-6">
                                <label className="text-xs font-black text-gray-400 uppercase tracking-widest block mb-3">Select Size/Weight</label>
                                <div className="flex flex-wrap gap-2">
                                    {product.variants.map((v) => (
                                        <button
                                            key={v.id}
                                            onClick={() => {
                                                setSelectedVariantId(String(v.id));
                                                setQuantity(1);
                                                if (v.image) setSelectedImage(v.image);
                                            }}
                                            disabled={Number(v.stockQuantity) <= 0}
                                            className={`px-4 py-2 rounded-xl text-sm font-bold transition-all border ${selectedVariant?.id === v.id
                                                ? 'bg-melagri-primary text-white border-melagri-primary shadow-lg shadow-green-100'
                                                : Number(v.stockQuantity) <= 0
                                                    ? 'bg-gray-100 text-gray-300 border-gray-100 cursor-not-allowed line-through'
                                                    : 'bg-white text-gray-600 border-gray-200 hover:border-melagri-primary'
                                                }`}
                                        >
                                            {v.name}
                                        </button>
                                    ))}
                                </div>
                                {(selectedVariant?.sku || product.productCode) && (
                                    <p className="mt-3 text-[10px] font-bold text-gray-400 uppercase tracking-widest">
                                        SKU: {selectedVariant?.sku || product.productCode}
                                    </p>
                                )}
                            </div>
                        )}

                        {/* Rating — only show stars when there are real reviews */}
                        {(Number(product.reviews) > 0 && Number(product.rating) > 0) ? (
                            <div className="flex items-center gap-2 mb-6">
                                <div className="flex text-green-500" aria-label={`${product.rating} out of 5 stars`}>
                                    {[...Array(5)].map((_, i) => (
                                        <svg key={i} className={`h-4 w-4 ${i < Math.floor(product.rating) ? 'fill-current' : 'text-gray-200'}`} viewBox="0 0 20 20" fill="currentColor">
                                            <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                                        </svg>
                                    ))}
                                </div>
                                <span className="text-xs text-gray-500 font-medium">
                                    {product.reviews} Review{product.reviews === 1 ? '' : 's'}
                                </span>
                            </div>
                        ) : (
                            <p className="mb-6 text-xs font-medium text-gray-400">No reviews yet — be the first after purchase</p>
                        )}

                        {/* Price & Stock Urgency */}
                        <div className="flex flex-col gap-2 mb-6">
                            <div className="flex items-center gap-3">
                                <span className="text-4xl font-black text-[#22c55e]">KES {selectedPrice.toLocaleString()}</span>
                                <span className="bg-green-50 text-green-700 text-[10px] font-black px-2 py-1 rounded uppercase tracking-tighter">Guaranteed Quality</span>
                            </div>

                            {(availableStock > 0 && availableStock <= 50) && (
                                <motion.div
                                    initial={{ opacity: 0, x: -10 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    className="flex items-center gap-2 text-red-600 text-sm font-bold"
                                >
                                    <span className="relative flex h-2 w-2">
                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                                        <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500"></span>
                                    </span>
                                    Only {availableStock} items left in stock!
                                </motion.div>
                            )}
                        </div>

                        <div className="mb-8">
                            <IntelligentDescription text={product.description || ""} />
                        </div>

                        {/* Features List */}
                        {product.features && product.features.length > 0 && (
                            <div className="mb-8 p-4 bg-gray-50 rounded-xl border border-gray-100">
                                <h4 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Key Features</h4>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {product.features.map((feature, idx) => (
                                        <div key={idx} className="flex items-center gap-2">
                                            <svg className="w-4 h-4 text-green-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                                            </svg>
                                            <span className="text-xs text-gray-700 font-medium">{feature}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Actions */}
                        <div className="flex flex-col sm:flex-row gap-4 mb-8">
                            <div className="flex items-center border border-gray-300 rounded-lg px-2 w-32 justify-between h-12">
                                <button onClick={() => setQuantity(Math.max(1, quantity - 1))} className="w-8 flex justify-center text-gray-500 hover:text-green-600 text-lg font-bold">-</button>
                                <span className="text-gray-900 font-bold">{quantity}</span>
                                <button
                                    onClick={() => setQuantity(Math.min(availableStock, quantity + 1))}
                                    disabled={!canPurchase || quantity >= availableStock}
                                    className="w-8 flex justify-center text-gray-500 hover:text-green-600 text-lg font-bold disabled:text-gray-300 disabled:cursor-not-allowed"
                                >+</button>
                            </div>

                            <button
                                onClick={handleAddToCart}
                                disabled={!canPurchase}
                                className={`h-12 flex-1 font-bold rounded-lg transition-colors flex items-center justify-center gap-2 shadow-lg ${canPurchase ? 'bg-[#22c55e] hover:bg-green-600 text-white shadow-green-200' : 'bg-gray-100 text-gray-400 cursor-not-allowed shadow-none'}`}
                            >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
                                {requiresVariantSelection ? 'Select an Option' : canPurchase ? 'Add to Cart' : 'Out of Stock'}
                            </button>
                        </div>

                        {!canPurchase && !requiresVariantSelection ? (
                            <div className="mb-8">
                                <BackInStockForm productId={String(product.id)} productName={product.name} />
                            </div>
                        ) : null}

                        <div className="flex flex-col gap-3 mb-8">
                            <button
                                onClick={handleBuyNow}
                                disabled={!canPurchase}
                                className="w-full h-12 border-2 border-gray-900 text-gray-900 font-bold rounded-lg hover:bg-gray-50 transition-colors disabled:border-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed"
                            >
                                Buy Now
                            </button>
                            <a
                                href={whatsAppUrl(`*PRODUCT INQUIRY*\n\nI am interested in buying: *${product.name}*\nPrice: KES ${product.price.toLocaleString()}\n\nIs this available?`)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full h-12 bg-[#25D366] text-white font-bold rounded-lg hover:bg-[#128C7E] transition-colors flex items-center justify-center gap-2"
                            >
                                <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24">
                                    <path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.038 3.284l-.54 1.964 2.009-.528c.954.524 1.942.85 3.037.852 3.181 0 5.767-2.586 5.768-5.766 0-3.18-2.586-5.772-5.744-5.772zm3.374 8.086c-.1.272-.58.513-.801.551-.237.042-.46.079-.769-.015-.297-.091-.676-.239-1.144-.442-1.99-.861-3.284-2.885-3.383-3.018-.099-.134-.736-.979-.736-1.959 0-.979.512-1.46.694-1.658.183-.198.396-.247.53-.247.13 0 .26.012.37.012.11 0 .26-.041.408.321.148.36.512 1.25.56 1.348.049.099.083.214.016.347-.066.13-.1.214-.2.33-.1.115-.208.261-.297.35-.099.099-.198.198-.083.396.115.198.512.845 1.099 1.366.759.673 1.398.882 1.596.981.198.099.313.082.43-.049.115-.132.512-.596.644-.793.132-.198.26-.165.43-.099.172.066 1.09.514 1.277.613.183.1.312.148.363.23.049.082.049.479-.05.751z" />
                                </svg>
                                Inquiry via WhatsApp
                            </a>
                        </div>

                        {/* Delivery Info & Trust */}
                        <div className="space-y-4 mb-8">
                            <div className="bg-green-50 rounded-xl p-4 border border-green-100">
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-3">
                                    <div className="flex items-center gap-2">
                                        <svg className="w-5 h-5 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" /></svg>
                                        <span className="text-sm font-bold text-gray-900">Delivery estimate</span>
                                    </div>
                                    <label className="flex items-center gap-2 text-xs font-bold text-gray-600">
                                        <span className="sr-only">County</span>
                                        <select
                                            value={KENYAN_COUNTIES.includes(estimateCounty) ? estimateCounty : 'Nairobi'}
                                            onChange={(e) => setEstimateCounty(e.target.value)}
                                            className="rounded-lg border border-green-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-800"
                                        >
                                            {KENYAN_COUNTIES.map((county) => (
                                                <option key={county} value={county}>{county}</option>
                                            ))}
                                        </select>
                                    </label>
                                </div>
                                <p className="text-sm font-black text-gray-900">
                                    {deliveryEstimate.cost === 0
                                        ? `Free delivery to ${estimateCounty}`
                                        : `KES ${deliveryEstimate.cost.toLocaleString()} to ${estimateCounty}`}
                                    <span className="ml-2 text-xs font-medium text-gray-500">· {deliveryEstimate.etaText}</span>
                                </p>
                                <p className="mt-1 text-xs text-gray-600 leading-normal">
                                    {deliveryEstimate.cost === 0
                                        ? (deliveryEstimate.reason || 'Qualifies for free shipping on this line.')
                                        : `Free delivery on orders over KES ${FREE_SHIPPING_THRESHOLD.toLocaleString()}. Final total confirmed at checkout.`}
                                </p>
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div className="flex items-center gap-2 p-3 border border-gray-100 rounded-xl">
                                    <span className="text-xl" aria-hidden="true">🛡️</span>
                                    <div>
                                        <p className="text-[10px] font-black text-gray-900 uppercase">Verified Quality</p>
                                        <p className="text-[9px] text-gray-500">Certified Agri-Inputs</p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2 p-3 border border-gray-100 rounded-xl">
                                    <span className="text-xl" aria-hidden="true">🔒</span>
                                    <div>
                                        <p className="text-[10px] font-black text-gray-900 uppercase">Secure Payment</p>
                                        <p className="text-[9px] text-gray-500">M-Pesa secure checkout</p>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Tabs & Details */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-12 mb-16">
                    <div className="lg:col-span-2">
                        {/* Tab Headers */}
                        <div className="flex gap-8 border-b border-gray-200 mb-8 overflow-x-auto">
                            {[
                                { id: 'description', label: 'Description' },
                                { id: 'specifications', label: 'Specifications' },
                                { id: 'usage', label: 'Usage Guide' }
                            ].map((tab) => (
                                <button
                                    key={tab.id}
                                    onClick={() => setActiveTab(tab.id as any)}
                                    className={`pb-4 text-sm font-bold capitalize whitespace-nowrap transition-colors border-b-2 ${activeTab === tab.id
                                        ? 'text-[#22c55e] border-[#22c55e]'
                                        : 'text-gray-400 border-transparent hover:text-gray-600'
                                        }`}
                                >
                                    {tab.label}
                                </button>
                            ))}
                        </div>

                        {/* Tab Content */}
                        {/* All three panels are in the HTML so search engines read them; only the active one is shown. */}
                        <div className="min-h-[300px] relative">
                            <div hidden={activeTab !== 'description'} className="space-y-6">
                                <h3 className="text-lg font-bold text-gray-900">Product Overview</h3>
                                <IntelligentDescription text={product.description || ""} />
                                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 rounded-xl border border-gray-200 bg-white p-6 text-sm">
                                    {product.brand && (
                                        <div><dt className="font-bold text-gray-900">Brand</dt><dd className="text-gray-600"><Link href={`/brands/${slugifySeoValue(product.brand)}`} className="text-green-700 hover:underline">{product.brand}</Link></dd></div>
                                    )}
                                    <div><dt className="font-bold text-gray-900">Category</dt><dd className="text-gray-600"><Link href={`/categories/${slugifySeoValue(product.category)}`} className="text-green-700 hover:underline">{product.category}</Link>{product.subCategory ? ` / ${product.subCategory}` : ''}</dd></div>
                                    <div className="sm:col-span-2"><dt className="font-bold text-gray-900">{product.variants?.length ? 'Pack sizes and prices' : 'Price'}</dt><dd className="text-gray-600">
                                        {product.variants?.length
                                            ? product.variants.map(v => `${v.name}: KES ${Number(v.price ?? product.price).toLocaleString('en-KE')}${Number(v.stockQuantity) > 0 ? '' : ' (out of stock)'}`).join(' · ')
                                            : `KES ${Number(product.price).toLocaleString('en-KE')}${product.inStock ? '' : ' (out of stock)'}`}
                                    </dd></div>
                                    <div className="sm:col-span-2"><dt className="font-bold text-gray-900">Delivery</dt><dd className="text-gray-600">Delivered across Kenya from Machakos. Pay with M-PESA. See <Link href="/delivery" className="text-green-700 hover:underline">delivery fees and times</Link>.</dd></div>
                                </dl>
                            </div>

                            <div hidden={activeTab !== 'specifications'}>
                                <h3 className="text-lg font-bold text-gray-900 mb-4">Detailed Specifications</h3>
                                <div className="bg-white border border-gray-200 rounded-xl p-6">
                                    {Array.isArray(product.specification) ? (
                                        <ul className="list-disc list-inside space-y-2">
                                            {product.specification.map((spec, i) => (
                                                <li key={i} className="text-gray-600 text-sm">{spec}</li>
                                            ))}
                                        </ul>
                                    ) : (
                                        <p className="text-gray-600 text-sm leading-relaxed">
                                            {product.specification || "No detailed specifications provided for this product."}
                                        </p>
                                    )}
                                </div>
                            </div>

                            <div hidden={activeTab !== 'usage'} className="space-y-4">
                                <h3 className="text-lg font-bold text-gray-900">Usage Instructions</h3>
                                <div className="bg-green-50 p-6 rounded-xl border border-green-100">
                                    {Array.isArray(product.howToUse) ? (
                                        <ul className="list-decimal list-inside space-y-3">
                                            {product.howToUse.map((step, i) => (
                                                <li key={i} className="text-sm text-gray-700">{step}</li>
                                            ))}
                                        </ul>
                                    ) : (
                                        <p className="text-sm text-gray-700">
                                            {product.howToUse || "Follow standard agricultural practices for application. Refer to product packaging for specific instructions."}
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="hidden lg:block">
                        <div className="bg-yellow-50 rounded-2xl p-6 border border-yellow-100">
                            <h4 className="font-bold text-yellow-800 mb-2">Need Bulk Supply?</h4>
                            <p className="text-xs text-yellow-700 mb-4">Wholesale and bulk orders are offered via Makamithi, our parent company — with special rates for high-volume supply.</p>
                            <Link href="/bulk" className="text-sm font-bold text-yellow-800 underline">Request a Makamithi quote</Link>
                        </div>
                    </div>
                </div>

                <div className="mb-16">
                    <RecentlyViewed excludeId={String(product.id)} />
                </div>

                {complementProducts.length > 0 && (
                    <section className="mb-16 rounded-3xl border border-emerald-100 bg-emerald-50/50 p-6 md:p-8" aria-labelledby="bought-together-heading">
                        <p className="text-[10px] font-black uppercase tracking-[0.25em] text-emerald-700">Observed order pattern</p>
                        <h2 id="bought-together-heading" className="mt-1 text-2xl font-black text-gray-900">Often purchased in the same order</h2>
                        <p className="mt-1 text-xs text-gray-600">Based on completed orders, not an agronomic compatibility claim. Always follow product labels and expert guidance.</p>
                        <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
                            {complementProducts.map(p => <ProductCard key={p.id} {...p} recommendationSource="co-purchase-v1" recommendationReason="Frequently purchased in the same paid order" />)}
                        </div>
                    </section>
                )}

                {/* More products in category */}
                <div className="mb-20">
                    <div className="flex justify-between items-end mb-8">
                        <div>
                            <p className="text-[10px] font-black text-green-600 uppercase tracking-[0.3em] mb-1">More Choice</p>
                            <h2 className="text-3xl font-black text-gray-900 tracking-tighter uppercase">More in {product.category}</h2>
                        </div>
                        <Link href="/products" className="text-gray-400 font-bold text-sm hover:text-green-600 transition-colors uppercase tracking-widest">Explore All →</Link>
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-8">
                        {relatedProducts.length > 0 ? relatedProducts.map((p) => (
                            <ProductCard
                                key={p.id}
                                id={p.id}
                                name={p.name}
                                price={p.price}
                                image={p.image}
                                images={p.images}
                                category={p.category}
                                variants={p.variants}
                                description={p.description}
                                brand={p.brand}
                                productCode={p.productCode}
                                inStock={p.inStock}
                                stockQuantity={p.stockQuantity}
                                lowStockThreshold={p.lowStockThreshold}
                                rating={p.rating}
                                reviews={p.reviews}
                            />
                        )) : (
                            [...Array(4)].map((_, i) => (
                                <div key={i} className="bg-gray-50 rounded-[2rem] h-80 animate-pulse"></div>
                            ))
                        )}
                    </div>
                </div>

                <ProductFaqs product={product} />
            </main >

            <Footer />

            {/* Sticky Mobile Add to Cart */}
            <div className="lg:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-100 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] z-40 flex items-center justify-between gap-4 shadow-[0_-4px_20px_rgba(0,0,0,0.05)]">
                <div className="min-w-0">
                    <p className="text-[10px] font-black text-gray-400 uppercase">Total Price</p>
                    <p className="text-xl font-black text-[#22c55e] truncate">KES {(selectedPrice * quantity).toLocaleString()}</p>
                </div>
                <button
                    onClick={handleAddToCart}
                    disabled={!canPurchase}
                    className="flex-grow max-w-[55%] h-12 bg-[#22c55e] text-white font-black rounded-xl shadow-lg shadow-green-200 active:scale-95 transition-all flex items-center justify-center gap-2 disabled:bg-gray-200 disabled:text-gray-400 disabled:shadow-none disabled:cursor-not-allowed"
                >
                    <svg className="w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
                    {requiresVariantSelection ? 'Select Option' : canPurchase ? 'Add' : 'Out of Stock'}
                </button>
            </div>
        </div >
    );
}

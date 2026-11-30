"use client";

import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { useAuth } from "@/context/AuthContext";
import { useOrders, Order, Notification } from "@/context/OrderContext";
import { useCart } from "@/context/CartContext";
import React, { useEffect, useMemo, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getAuth } from "firebase/auth";
import Image from "next/image";
import { skipImageOptimizer } from "@/lib/product-image";
import Link from "next/link";
import { useMessages } from "@/context/MessageContext";
import { useWishlist } from "@/context/WishlistContext";
import { InvoiceTemplate } from "@/components/documents/InvoiceTemplate";
import { DocumentPdfActions } from '@/components/documents/DocumentPdfActions';
import { ReceiptTemplate } from "@/components/documents/ReceiptTemplate";
import { ReceiptPrintActions } from "@/components/documents/ReceiptPrintActions";
import type { ThermalWidthMm } from "@/lib/thermal-receipt";
import { DeliveryNoteTemplate } from "@/components/documents/DeliveryNoteTemplate";
import { useSettings } from "@/context/SettingsContext";
import { resolveDocumentBranding } from "@/lib/document-branding";

import { toast } from "react-hot-toast";
import AddressBook from "@/components/dashboard/AddressBook";
import { useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { profileSchema, ProfileFormData } from '@/lib/schemas';
import { Input } from '@/components/ui/form/Input';
import { useProducts } from '@/context/ProductContext';
import { actionableReorders, buildReorderPredictions, ReorderPrediction } from '@/lib/reorder-intelligence';
import { AnalyticsService } from '@/lib/analytics';
import { whatsAppUrl } from '@/lib/site';
import MpesaReceiptClaim from '@/components/MpesaReceiptClaim';
import { fulfillmentStepsFor, isPickupOrder, statusLabelForOrder } from '@/lib/pickup';
import PhoneOrderReclaimCard from '@/components/dashboard/PhoneOrderReclaimCard';
import { sumPaidSpend } from '@/lib/customer-spend';
import {
    accountHomeOrder,
    isRetryableMpesaOrder,
    mergeCustomerOrders,
    ordersWithReturn,
    readRememberedOrder,
    storedPaymentLabel,
} from '@/lib/customer-orders';
import { mpesaControlVisibility } from '@/lib/whatsapp-order';

type Tab = 'dashboard' | 'orders' | 'returns' | 'notifications' | 'profile' | 'support' | 'wishlist' | 'addresses';
const TABS: Tab[] = ['dashboard', 'orders', 'returns', 'notifications', 'profile', 'support', 'wishlist', 'addresses'];

function paymentBadgeClass(status?: string | null) {
    const label = storedPaymentLabel(status);
    if (label === 'Paid') return 'bg-green-100 text-green-700';
    if (label === 'Failed') return 'bg-red-100 text-red-700';
    if (label === 'Refunded') return 'bg-gray-100 text-gray-600';
    if (label === 'Pending Verification' || label === 'Pending WhatsApp') return 'bg-amber-100 text-amber-800';
    return 'bg-amber-50 text-amber-800';
}

function isReturnEligible(order: Order) {
    if (order.returnStatus) return false;
    if (order.status !== 'Delivered' && order.status !== 'Collected') return false;
    const completedAt = (order as { deliveredAt?: string; collectedAt?: string }).deliveredAt
        || (order as { collectedAt?: string }).collectedAt;
    if (!completedAt) return true;
    const elapsed = Date.now() - new Date(completedAt).getTime();
    return Number.isFinite(elapsed) && elapsed <= 7 * 24 * 60 * 60 * 1000;
}

function canCancelOrder(order: Order) {
    if (order.status === 'Cancelled') return false;
    if (!['Pending Payment', 'Processing'].includes(order.status)) return false;
    if (order.paymentStatus === 'Paid') return false;
    return true;
}

export default function UserDashboard() {
    return (
        <Suspense fallback={<div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-melagri-primary"></div></div>}>
            <UserDashboardInner />
        </Suspense>
    );
}

function UserDashboardInner() {
    const { user, isLoading, logout, updateProfile } = useAuth();
    const { orders: listenerOrders, requestReturn, updateOrderStatus, notifications, markNotificationRead, unreadNotificationsCount } = useOrders();
    const { addToCart, cartCount } = useCart();
    const { products } = useProducts();
    const [serverOrders, setServerOrders] = useState<Order[]>([]);
    const { wishlist, removeFromWishlist } = useWishlist();
    const { general, tax, documents } = useSettings();
    const router = useRouter();
    const brand = resolveDocumentBranding({
        companyName: general.companyName,
        address: general.address,
        supportPhone: general.supportPhone,
        websiteUrl: general.websiteUrl,
        taxId: tax.taxId,
    });

    const [activeTab, setActiveTab] = useState<Tab>('dashboard');
    const [retryingPayment, setRetryingPayment] = useState<string | null>(null);
    const [isEditingProfile, setIsEditingProfile] = useState(false);
    const [profileForm, setProfileForm] = useState({
        name: user?.name || '',
        email: user?.email || '',
        phone: user?.phone || '',
        address: user?.address || ''
    });
    const [printMode, setPrintMode] = useState<'invoice' | 'receipt' | 'delivery' | null>(null);
    const [printOrder, setPrintOrder] = useState<Order | null>(null);
    const [receiptWidthMm, setReceiptWidthMm] = useState<ThermalWidthMm>(80);
    const [showProfileModal, setShowProfileModal] = useState(false);
    const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
    const [returnReason, setReturnReason] = useState('');
    const [returningId, setReturningId] = useState<string | null>(null);
    const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
    const searchParams = useSearchParams();
    const rememberedOrder = useMemo(() => readRememberedOrder<Order>(user?.uid), [user?.uid]);
    const orders = useMemo(
        () => mergeCustomerOrders(listenerOrders, serverOrders, rememberedOrder, user?.uid),
        [listenerOrders, serverOrders, rememberedOrder, user?.uid],
    );

    useEffect(() => {
        if (!user?.uid) return;
        let cancelled = false;
        (async () => {
            try {
                const token = await getAuth().currentUser?.getIdToken();
                if (!token || cancelled) return;
                const headers = { Authorization: `Bearer ${token}` };
                const res = await fetch('/api/orders/mine', { headers });
                const data = await res.json().catch(() => ({}));
                let rows: Order[] = res.ok && Array.isArray(data.orders) ? data.orders : [];
                const orderId = new URLSearchParams(window.location.search).get('orderId');
                if (orderId && !rows.some((order) => order.id === orderId)) {
                    const one = await fetch(`/api/orders/mine?orderId=${encodeURIComponent(orderId)}`, { headers });
                    const oneData = await one.json().catch(() => ({}));
                    if (one.ok && Array.isArray(oneData.orders)) rows = [...oneData.orders, ...rows];
                }
                if (!cancelled) setServerOrders(rows);
            } catch (error) {
                console.error('Could not load saved orders', error);
            }
        })();
        return () => { cancelled = true; };
    }, [user?.uid]);

    useEffect(() => {
        // Smart Profile Prompt: Only annoy user if they have NEITHER phone nor email
        // or if they have a generic name but are trying to do something active.
        if (user && !user.phone && !user.email) {
            setShowProfileModal(true);
        }
    }, [user]);

    useEffect(() => {
        if (isLoading || user) return;
        const next = `${window.location.pathname}${window.location.search}`;
        router.replace(`/auth/login?callbackUrl=${encodeURIComponent(next)}`);
    }, [isLoading, user, router]);

    useEffect(() => {
        const tab = searchParams.get('tab');
        if (tab && TABS.includes(tab as Tab)) setActiveTab(tab as Tab);
    }, [searchParams]);

    useEffect(() => {
        const queryOrderId = searchParams.get('orderId');
        if (queryOrderId && orders.length > 0) {
            const order = orders.find(o => o.id === queryOrderId);
            if (order) {
                setSelectedOrder(order);
                const tab = searchParams.get('tab');
                if (tab !== 'returns') setActiveTab('orders');
            }
        }
    }, [orders, searchParams]);

    useEffect(() => {
        if (user) {
            setProfileForm({
                name: user.name || '',
                email: user.email || '',
                phone: user.phone || '',
                address: user.address || ''
            });
        }
    }, [user]);

    useEffect(() => {
        if (!selectedOrder) return;
        const live = orders.find(o => o.id === selectedOrder.id);
        if (!live) return;
        if (
            live.status !== selectedOrder.status
            || (live as any).paymentStatus !== (selectedOrder as any).paymentStatus
            || (live as any).paymentFailureMessage !== (selectedOrder as any).paymentFailureMessage
            || (live as any).mpesaReceiptNumber !== (selectedOrder as any).mpesaReceiptNumber
            || (live as any).claimedMpesaReceipt !== (selectedOrder as any).claimedMpesaReceipt
        ) {
            setSelectedOrder(live);
        }
        if (['Paid', 'Failed'].includes((live as any).paymentStatus) && retryingPayment === live.id) {
            setRetryingPayment(null);
        }
    }, [orders, selectedOrder, retryingPayment]);

    const handleUpdateProfile = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            await updateProfile(profileForm);
            setIsEditingProfile(false);
            toast.success("Profile updated successfully");
        } catch (error) {
            console.error(error);
            toast.error("Failed to update profile");
        }
    };

    const handleReorder = async (order: Order) => {
        try {
            let added = 0;
            let skipped = 0;
            for (const item of order.items) {
                const product = products.find((p) => String(p.id) === String(item.id));
                if (!product) {
                    skipped += 1;
                    continue;
                }
                const ok = addToCart(product, item.quantity, item.selectedVariant);
                if (ok) added += 1;
                else skipped += 1;
            }
            if (added === 0) {
                toast.error(skipped > 0 ? 'Those items are out of stock or no longer listed.' : 'Could not add items to cart');
                return;
            }
            if (skipped > 0) {
                toast.success(`${added} item${added === 1 ? '' : 's'} added. ${skipped} unavailable.`);
            } else {
                toast.success('All items added to cart!');
            }
        } catch (error) {
            console.error(error);
            toast.error('Failed to reorder items');
        }
    };

    const handleFrequentAdd = (item: { id: string | number; name: string; quantity?: number; selectedVariant?: any }) => {
        const product = products.find((p) => String(p.id) === String(item.id));
        if (!product) {
            toast.error(`${item.name} is no longer in the catalogue.`);
            return;
        }
        const ok = addToCart(product, 1, item.selectedVariant);
        if (!ok) return;
    };

    const handlePredictedReorder = (prediction: ReorderPrediction) => {
        const product = products.find(item => String(item.id) === prediction.productId);
        if (!product || !product.inStock || Number(product.stockQuantity ?? product.stock ?? 0) < prediction.recommendedQuantity) {
            toast.error('This product does not currently have enough stock.');
            return;
        }
        addToCart(product, prediction.recommendedQuantity);
        void AnalyticsService.logRecommendationClick(prediction.productId, 'reorder-v1');
        toast.success(`${product.name} added to your cart`);
    };

    const handleRequestReturn = async (order: Order) => {
        const reason = returnReason.trim();
        if (reason.length < 8) {
            toast.error('Tell us why you are returning this order.');
            return;
        }
        const notice = toast.loading('Submitting return request...');
        try {
            await requestReturn(order.id, reason);
            toast.success('Return requested. We will follow up by SMS.', { id: notice });
            setReturnReason('');
            setReturningId(null);
            setSelectedOrder({ ...order, returnStatus: 'Requested', returnReason: reason });
        } catch (error: any) {
            toast.error(error?.message || 'Could not submit the return', { id: notice });
        }
    };

    const handleCancelOrder = async (order: Order) => {
        if (!canCancelOrder(order) || cancellingOrderId) return;
        const ok = window.confirm(
            'Cancel this unpaid order? Stock will be released and you can place a new order anytime.',
        );
        if (!ok) return;
        setCancellingOrderId(order.id);
        const notice = toast.loading('Cancelling order…');
        try {
            await updateOrderStatus(order.id, 'Cancelled');
            toast.success('Order cancelled.', { id: notice });
            setSelectedOrder({ ...order, status: 'Cancelled' });
        } catch (error: any) {
            toast.error(error?.message || 'Could not cancel this order', { id: notice });
        } finally {
            setCancellingOrderId(null);
        }
    };

    const handleRetryMpesa = async (orderId: string, phoneOverride?: string) => {
        const order = orders.find(o => o.id === orderId);
        if (!order) {
            toast.error("Order not found");
            return;
        }
        if (order.paymentStatus === 'Paid') {
            toast.success("This order is already paid");
            return;
        }

        setRetryingPayment(orderId);
        const loadingToast = toast.loading("Sending M-Pesa prompt...");
        let pollInterval: ReturnType<typeof setInterval> | null = null;
        let hungTimer: ReturnType<typeof setTimeout> | null = null;
        const stopPolling = () => {
            if (pollInterval) clearInterval(pollInterval);
            if (hungTimer) clearTimeout(hungTimer);
            pollInterval = null;
            hungTimer = null;
            setRetryingPayment(null);
        };
        try {
            const idToken = await getAuth().currentUser?.getIdToken();
            const authHeaders: Record<string, string> = {
                'Content-Type': 'application/json',
                ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
            };
            const res = await fetch('/api/payment/mpesa/retry', {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ orderId, phoneNumber: phoneOverride || (order as any).phone })
            });
            const data = await res.json();
            if (!data.success) {
                toast.error(data.message || "Failed to send M-Pesa prompt", { id: loadingToast });
                stopPolling();
                return;
            }
            toast.success("Sent! Check your phone to enter PIN.", { id: loadingToast, duration: 5000 });

            hungTimer = setTimeout(() => {
                stopPolling();
                toast("Payment status check timed out. Refresh to see latest.");
            }, 120000);

            pollInterval = setInterval(async () => {
                const controller = new AbortController();
                const abortTimer = setTimeout(() => controller.abort(), 8000);
                try {
                    const tok = await getAuth().currentUser?.getIdToken();
                    const r = await fetch('/api/payment/mpesa/query', {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            ...(tok ? { Authorization: `Bearer ${tok}` } : {}),
                        },
                        body: JSON.stringify({ orderId }),
                        signal: controller.signal,
                    });
                    const j = await r.json();
                    if (j.paid || j.paymentStatus === 'Paid') {
                        stopPolling();
                        toast.success("Payment confirmed!");
                    } else if (j.paymentStatus === 'Failed') {
                        stopPolling();
                        toast.error(j.message || "Payment failed");
                    }
                } catch { /* ignore transient */ }
                finally {
                    clearTimeout(abortTimer);
                }
            }, 4000);
        } catch (e: any) {
            toast.error(e?.message || "Retry failed", { id: loadingToast });
            stopPolling();
        }
    };

    if (isLoading || !user) return <div className="min-h-screen flex items-center justify-center"><div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-melagri-primary"></div></div>;

    const statsData = [
        { label: "Total Orders", value: orders.length.toString(), icon: "📦", color: "bg-blue-50 text-blue-600" },
        { label: "Loyalty Points", value: (user?.loyaltyPoints || 0).toString(), icon: "⭐", color: "bg-purple-50 text-purple-600" },
        { label: "Total Spent", value: `KES ${sumPaidSpend(orders).toLocaleString()}`, icon: "💰", color: "bg-green-50 text-green-600" }
    ];

    const retryableOrders = orders.filter((o: Order) => isRetryableMpesaOrder(o));
    const reorderPredictions = actionableReorders(buildReorderPredictions(orders)).filter(prediction => prediction.userId === user.uid).slice(0, 4);

    const renderDashboard = () => (
        <div className="space-y-8">
            <div className="bg-white rounded-2xl p-5 sm:p-8 border border-gray-200">
                <h1 className="text-2xl sm:text-4xl font-bold text-gray-900 mb-2">Jambo, {user.name?.split(' ')[0]}! 👋</h1>
                <p className="text-gray-600">Here's what's happening with your farm inputs today.</p>
            </div>

            {user.isAnonymous && (
                <div className="bg-gradient-to-r from-emerald-500 to-green-600 rounded-3xl p-8 text-white relative overflow-hidden shadow-xl shadow-green-900/10">
                    <div className="absolute top-0 right-0 p-8 opacity-10 transform scale-150 rotate-12">🔐</div>
                    <div className="relative z-10">
                        <h3 className="text-xl font-black mb-2 leading-tight">Save this order to your phone</h3>
                        <p className="text-white/90 text-sm leading-relaxed max-w-2xl">
                            You are browsing as a guest. Verify your M-Pesa phone to permanently keep order history, delivery addresses, and Mel-Agri loyalty points — even if you clear this browser.
                        </p>
                        <div className="mt-6">
                            <Link href="/auth/login?callbackUrl=/dashboard/user" className="inline-block bg-white text-green-700 hover:bg-green-50 px-6 py-3 rounded-xl text-xs font-black uppercase tracking-wider transition-all hover:scale-105">
                                Verify phone / create account
                            </Link>
                        </div>
                    </div>
                </div>
            )}

            {!user.isAnonymous && user.phone && (
                <PhoneOrderReclaimCard phone={user.phone} />
            )}

            <section className="rounded-2xl border border-gray-200 bg-white p-5" aria-labelledby="contact-preferences-heading">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="max-w-2xl"><h2 id="contact-preferences-heading" className="font-black text-gray-900">Helpful cart reminders</h2><p className="mt-1 text-xs leading-5 text-gray-500">Allow Mel-Agri staff to send a limited WhatsApp reminder when you leave products in checkout. Maximum three attempts, at least 72 hours apart. This does not enable general marketing.</p></div>
                    <label className="inline-flex min-h-11 items-center gap-3 rounded-xl bg-gray-50 px-4 py-2 text-sm font-bold text-gray-700"><input type="checkbox" checked={user.cartRecoveryConsent === true} onChange={event => void updateProfile({ cartRecoveryConsent: event.target.checked })} className="h-5 w-5 accent-emerald-600" /> Allow reminders</label>
                </div>
            </section>

            {reorderPredictions.length > 0 && (
                <section className="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-6 md:p-8" aria-labelledby="reorder-heading">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-700">Replenishment assistant</p>
                            <h2 id="reorder-heading" className="mt-1 text-2xl font-black text-gray-900">You may need these again soon</h2>
                            <p className="mt-1 text-sm text-gray-600">Predictions use only your completed purchases. You choose whether to add anything.</p>
                        </div>
                    </div>
                    <div className="mt-6 grid gap-3 md:grid-cols-2">
                        {reorderPredictions.map(prediction => (
                            <article key={prediction.productId} className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm">
                                <div className="flex items-start justify-between gap-4">
                                    <div>
                                        <h3 className="font-black text-gray-900">{prediction.productName}</h3>
                                        <p className="mt-1 text-xs leading-5 text-gray-500">{prediction.reason}</p>
                                    </div>
                                    <span className={`rounded-full px-2.5 py-1 text-[9px] font-black uppercase tracking-widest ${prediction.confidence === 'high' ? 'bg-emerald-100 text-emerald-800' : prediction.confidence === 'medium' ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>{prediction.confidence} confidence</span>
                                </div>
                                <p className="mt-4 text-xs font-bold text-gray-700">{prediction.daysUntilExpected <= 0 ? `Estimated due ${Math.abs(prediction.daysUntilExpected)} day${Math.abs(prediction.daysUntilExpected) === 1 ? '' : 's'} ago` : `Estimated due in ${prediction.daysUntilExpected} days`} · Suggested quantity {prediction.recommendedQuantity}</p>
                                <button onClick={() => handlePredictedReorder(prediction)} className="mt-4 w-full rounded-xl bg-gray-900 px-4 py-3 text-xs font-black uppercase tracking-widest text-white transition hover:bg-emerald-700 focus:outline-none focus:ring-4 focus:ring-emerald-200">Add suggested quantity</button>
                            </article>
                        ))}
                    </div>
                </section>
            )}

            {retryableOrders.length > 0 && (
                <div className="bg-gradient-to-r from-amber-50 to-orange-50 border-2 border-amber-200 rounded-2xl p-6 shadow-sm">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                        <div className="flex items-start gap-3">
                            <span className="text-2xl">⚠️</span>
                            <div>
                                <h3 className="font-black text-amber-900 uppercase text-sm tracking-tight">Action Required: Pending Payment</h3>
                                <p className="text-amber-800 text-sm mt-1">
                                    You have {retryableOrders.length} order{retryableOrders.length > 1 ? 's' : ''} awaiting M-Pesa payment.
                                </p>
                            </div>
                        </div>
                    </div>
                    <div className="mt-4 space-y-2">
                        {retryableOrders.slice(0, 3).map((order: Order) => (
                            <div key={order.id} className="bg-white rounded-xl p-4 flex items-center justify-between flex-wrap gap-3 border border-amber-100">
                                <div>
                                    <p className="font-bold text-gray-900 text-sm">Order #{order.id.slice(0, 8)}</p>
                                    <p className="text-xs text-gray-500">KES {order.total.toLocaleString()} · {(order as any).paymentStatus}{(order as any).paymentFailureMessage ? ` — ${(order as any).paymentFailureMessage}` : ''}</p>
                                </div>
                                <div className="flex gap-2">
                                    <button
                                        onClick={() => setSelectedOrder(order)}
                                        className="px-3 py-2 text-xs font-bold text-gray-600 hover:text-gray-900"
                                    >
                                        Details
                                    </button>
                                    <button
                                        onClick={() => handleRetryMpesa(order.id)}
                                        disabled={retryingPayment === order.id}
                                        className="px-4 py-2 bg-melagri-primary text-white text-xs font-bold rounded-lg hover:bg-melagri-secondary transition-all disabled:opacity-60 disabled:cursor-not-allowed"
                                    >
                                        {retryingPayment === order.id ? 'Sending...' : 'Complete Payment'}
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Active Order Progress - includes an order still waiting for payment */}
            {(() => {
                const activeOrder = accountHomeOrder(orders);
                if (!activeOrder) return null;
                return (
                <div key={activeOrder.id} className="bg-white rounded-3xl p-5 sm:p-8 border border-melagri-primary/20 shadow-xl shadow-melagri-primary/5 animate-in slide-in-from-bottom-4 duration-700">
                    <div className="flex justify-between items-center mb-6">
                        <div>
                            <h3 className="text-sm font-black uppercase tracking-widest text-melagri-primary mb-1">Active Tracking</h3>
                            <p className="text-xl font-black text-gray-900 leading-none">Order #{activeOrder.id.slice(0, 8)}</p>
                        </div>
                        <Link href="/dashboard/user" onClick={() => { setSelectedOrder(activeOrder); }} className="text-xs font-bold bg-gray-900 text-white px-4 py-2 rounded-xl hover:scale-105 transition-all">Full Tracking</Link>
                    </div>
                    <OrderTimeline order={activeOrder} />
                </div>
                );
            })()}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
                {statsData.map((stat, idx) => (
                    <div key={idx} className={`${stat.color} rounded-3xl p-8 border border-white shadow-sm hover:shadow-xl hover:scale-[1.02] transition-all duration-500`}>
                        <div className="text-4xl mb-4 transform group-hover:scale-110 transition-transform">{stat.icon}</div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-1">{stat.label}</p>
                        <p className="text-2xl font-black text-gray-900">{stat.value}</p>
                    </div>
                ))}
            </div>

            <div className="bg-gradient-to-r from-green-600 to-melagri-primary rounded-3xl p-10 text-white relative overflow-hidden shadow-2xl shadow-green-900/10">
                <div className="absolute top-0 right-0 p-8 opacity-10 transform scale-150 rotate-12">🚜</div>
                <div className="relative z-10 max-w-xl">
                    <div className="flex items-center gap-2 mb-4">
                        <span className="bg-white/20 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest">Farmer's Pro-Tip</span>
                    </div>
                    <h3 className="text-2xl font-black mb-3 leading-tight">Maximized Maize Yields 🌽</h3>
                    <p className="text-white/80 text-sm font-medium leading-relaxed">
                        Top-dressing with CAN when your maize reaches knee-height (4-6 weeks after planting) can specifically target grain development and increase your harvest by up to 30%.
                    </p>
                    <button onClick={() => router.push('/products')} className="mt-6 flex items-center gap-2 text-xs font-black uppercase tracking-widest bg-white text-green-700 px-6 py-3 rounded-xl hover:bg-green-50 transition-all">
                        View Relevant Inputs
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M14 5l7 7m0 0l-7 7m7-7H3" /></svg>
                    </button>
                </div>
            </div>

            {/* Loyalty & Rewards Card */}
            <div className="bg-gradient-to-br from-emerald-700 to-green-900 rounded-3xl p-10 text-white relative overflow-hidden shadow-2xl shadow-emerald-900/20 group">
                <div className="relative z-10">
                    <div className="flex items-center gap-2 mb-6">
                        <span className="bg-white/20 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest">Mel-Agri Rewards</span>
                    </div>
                    <div className="flex flex-col md:flex-row md:items-end justify-between gap-8">
                        <div>
                            <h3 className="text-4xl font-black mb-2 leading-tight">{user.loyaltyPoints || 0} Points</h3>
                            <p className="text-white/85 text-sm font-medium max-w-lg">
                                Earn 1 point for every KES 100 on paid orders after delivery or collection.
                                Redeem 1 point = KES 1 off at checkout (up to your cart total).
                            </p>
                        </div>
                        <Link
                            href={cartCount > 0 ? '/checkout' : '/products'}
                            className="flex items-center gap-2 text-xs font-black uppercase tracking-widest bg-white text-emerald-800 px-6 py-3 rounded-xl hover:bg-emerald-50 transition-all w-fit"
                        >
                            {cartCount > 0 ? 'Redeem at checkout' : 'Shop to earn points'}
                        </Link>
                    </div>
                    <ul className="mt-8 pt-6 border-t border-white/15 grid sm:grid-cols-3 gap-4 text-xs text-white/90">
                        <li>
                            <p className="font-black uppercase tracking-widest text-white/50 mb-1">Earn</p>
                            1 pt / KES 100 spent
                        </li>
                        <li>
                            <p className="font-black uppercase tracking-widest text-white/50 mb-1">When</p>
                            After delivery or Machakos collection
                        </li>
                        <li>
                            <p className="font-black uppercase tracking-widest text-white/50 mb-1">Redeem</p>
                            Toggle points on the checkout summary
                        </li>
                    </ul>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {/* Quick Actions */}
                <div className="bg-white rounded-2xl p-8 border border-gray-200 shadow-sm">
                    <h3 className="font-bold text-gray-900 mb-6">Quick Actions</h3>
                    <div className="grid grid-cols-2 gap-4">
                        <Link href="/products" className="p-4 bg-melagri-primary text-white rounded-2xl flex flex-col items-center gap-2 hover:scale-[1.05] transition-all group shadow-lg shadow-melagri-primary/20">
                            <span className="text-2xl">🚜</span>
                            <span className="text-xs font-bold uppercase">Shop Now</span>
                        </Link>
                        <button onClick={() => setActiveTab('wishlist')} className="p-4 bg-red-500 text-white rounded-2xl flex flex-col items-center gap-2 hover:scale-[1.05] transition-all shadow-lg shadow-red-500/20">
                            <span className="text-2xl">❤️</span>
                            <span className="text-xs font-bold uppercase">Wishlist</span>
                        </button>
                        <button onClick={() => setActiveTab('support')} className="p-4 bg-blue-500 text-white rounded-2xl flex flex-col items-center gap-2 hover:scale-[1.05] transition-all shadow-lg shadow-blue-500/20">
                            <span className="text-2xl">🎧</span>
                            <span className="text-xs font-bold uppercase">Support</span>
                        </button>
                    </div>
                </div>

                {/* Recent Activity */}
                <div className="bg-white rounded-2xl p-8 border border-gray-200 shadow-sm">
                    <div className="flex items-center justify-between mb-6">
                        <h3 className="font-bold text-gray-900">Recent Orders</h3>
                        <button onClick={() => setActiveTab('orders')} className="text-melagri-primary hover:underline text-sm font-semibold">View All</button>
                    </div>
                    {orders.length > 0 ? (
                        <div className="space-y-3">
                            {orders.slice(0, 3).map((order: Order) => (
                                <div key={order.id} onClick={() => { setSelectedOrder(order); }} className="flex items-center justify-between p-3 bg-gray-50 rounded-xl hover:bg-gray-100 transition-colors cursor-pointer border border-transparent hover:border-melagri-primary/10">
                                    <div>
                                        <p className="text-sm font-bold text-gray-900">#{order.id.slice(0, 8)}</p>
                                        <p className="text-[10px] text-gray-400 font-medium">{new Date(order.date).toLocaleDateString()}</p>
                                    </div>
                                    <div className="text-right">
                                        <div className="flex flex-col items-end gap-1">
                                            <p className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-tighter ${paymentBadgeClass(order.paymentStatus)}`}>
                                                {storedPaymentLabel(order.paymentStatus)}
                                            </p>
                                            <p className={`text-[10px] font-bold px-2 py-0.5 rounded-full inline-block ${order.status === 'Delivered' || order.status === 'Collected' ? 'bg-green-100 text-green-700' : order.status === 'Cancelled' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'}`}>{statusLabelForOrder(order.status, order)}</p>
                                        </div>
                                        <p className="text-sm font-bold text-melagri-primary mt-1">KES {order.total.toLocaleString()}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="text-center py-12 bg-gray-50 rounded-2xl">
                            <p className="text-gray-400 text-sm">No orders yet</p>
                        </div>
                    )}
                </div>
            </div>

            {/* Quick Reorder Widget */}
            {orders.length > 0 && (
                <div className="bg-white rounded-2xl p-8 border border-gray-200 shadow-sm">
                    <h3 className="font-bold text-gray-900 mb-6">Frequently Ordered Items</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-4">
                        {Array.from(new Map(orders.flatMap(o => o.items || []).map(item => [item.id, item])).values())
                            .slice(0, 6)
                            .map((item: any, i: number) => (
                                <div key={i} className="group cursor-pointer" onClick={() => handleFrequentAdd(item)}>
                                    <div className="aspect-square bg-gray-50 rounded-xl relative overflow-hidden mb-2 border border-gray-100 group-hover:border-melagri-primary transition-colors">
                                        {item.image && <Image src={item.image} alt={item.name} fill unoptimized={skipImageOptimizer(item.image)} className="object-cover" />}
                                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-all flex items-center justify-center opacity-0 group-hover:opacity-100">
                                            <span className="text-white text-xs font-bold bg-melagri-primary px-3 py-1 rounded-full">+ Add</span>
                                        </div>
                                    </div>
                                    <p className="text-[10px] font-bold text-gray-800 truncate">{item.name}</p>
                                    <p className="text-[10px] text-melagri-primary font-bold">KES {item.price.toLocaleString()}</p>
                                </div>
                            ))}
                    </div>
                </div>
            )}
        </div>
    );

    const renderOrders = () => (
        <div className="space-y-6">
            <h2 className="text-2xl font-bold text-gray-900">My Orders</h2>
            {orders.length === 0 ? (
                <div className="bg-white p-12 rounded-2xl border border-gray-100 text-center">
                    <p className="text-gray-500 mb-6">No orders found.</p>
                    <Link href="/products" className="btn-primary">Browse Products</Link>
                </div>
            ) : (
                <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
                    <div className="divide-y divide-gray-50">
                        {orders.map((order: Order) => (
                            <div key={order.id} className="p-6 hover:bg-gray-50/50 transition-colors">
                                <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
                                    <div>
                                        <div className="flex items-center gap-3 mb-1">
                                            <h3 className="font-bold text-lg text-gray-900">Order #{order.id.slice(0, 8)}</h3>
                                            <span className={`px-2 py-1 rounded-full text-[10px] font-bold uppercase ${order.status === 'Delivered' || order.status === 'Collected' ? 'bg-green-100 text-green-700' :
                                                order.status === 'Shipped' || order.status === 'Ready for Collection' ? 'bg-blue-100 text-blue-700' :
                                                order.status === 'Cancelled' ? 'bg-red-100 text-red-700' :
                                                    'bg-yellow-100 text-yellow-700'
                                                }`}>
                                                {statusLabelForOrder(order.status, order)}
                                            </span>
                                            <span className={`px-2 py-1 rounded text-[10px] font-black uppercase tracking-widest ${paymentBadgeClass(order.paymentStatus)}`}>
                                                {storedPaymentLabel(order.paymentStatus)}
                                            </span>
                                        </div>
                                        <p className="text-xs text-gray-400 font-medium tracking-tight">Placed on {new Date(order.date).toLocaleDateString()}</p>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button onClick={() => setSelectedOrder(order)} className="px-3 py-1.5 text-xs font-bold text-gray-500 hover:text-melagri-primary transition-colors">Details</button>
                                        {canCancelOrder(order) && (
                                            <button
                                                onClick={() => void handleCancelOrder(order)}
                                                disabled={cancellingOrderId === order.id}
                                                className="px-3 py-1.5 text-xs font-bold text-red-700 hover:text-red-900 disabled:opacity-60"
                                            >
                                                {cancellingOrderId === order.id ? 'Cancelling…' : 'Cancel'}
                                            </button>
                                        )}
                                        {isReturnEligible(order) && (
                                            <button onClick={() => { setSelectedOrder(order); setReturningId(order.id); }} className="px-3 py-1.5 text-xs font-bold text-amber-700 hover:text-amber-900">Request Return</button>
                                        )}
                                        <button onClick={() => handleReorder(order)} className="px-4 py-2 bg-melagri-primary text-white text-xs font-bold rounded-lg hover:bg-melagri-secondary transition-all">Reorder</button>
                                    </div>
                                </div>
                                <div className="flex gap-4 overflow-x-auto pb-2">
                                    {(order.items || []).map((item: any, i: number) => (
                                        <div key={i} className="flex-shrink-0 w-20">
                                            <div className="aspect-square bg-gray-50 rounded-xl relative overflow-hidden mb-1 border border-gray-100">
                                                {item.image && <Image src={item.image} alt={item.name} fill unoptimized={skipImageOptimizer(item.image)} className="object-cover" />}
                                            </div>
                                            <p className="text-[10px] font-bold text-gray-800 truncate">{item.name}</p>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );


    const renderReturns = () => {
        const returnedOrders = ordersWithReturn(orders);
        return (
            <div className="space-y-6">
                <h2 className="text-2xl font-bold text-gray-900">Returns & Refunds</h2>
                {returnedOrders.length === 0 ? (
                    <div className="bg-white p-12 rounded-3xl border border-gray-100 text-center shadow-sm">
                        <div className="grow text-5xl mb-4">🔄</div>
                        <p className="text-gray-500 font-medium">No return requests found.</p>
                    </div>
                ) : (
                    <div className="grid gap-4">
                        {returnedOrders.map((order: Order) => (
                            <div key={order.id} className="bg-white p-6 rounded-2xl border border-gray-100 shadow-sm hover:shadow-md transition-shadow">
                                <div className="flex justify-between items-center mb-4">
                                    <div>
                                        <p className="font-bold text-gray-900">Order #{order.id.slice(0, 8)}</p>
                                        <p className="text-xs text-gray-400">{new Date(order.date).toLocaleDateString()}</p>
                                    </div>
                                    <span className={`px-3 py-1 rounded-full text-[10px] font-bold ${order.returnStatus === 'Approved' ? 'bg-green-100 text-green-700' : order.returnStatus === 'Rejected' ? 'bg-red-100 text-red-700' : 'bg-yellow-100 text-yellow-700'}`}>
                                        {order.returnStatus}
                                    </span>
                                </div>
                                <p className="text-sm text-gray-600 mb-4">Reason: {order.returnReason || 'N/A'}</p>
                                <button onClick={() => setSelectedOrder(order)} className="text-melagri-primary text-sm font-bold hover:underline">View Details</button>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        );
    };

    const renderNotifications = () => (
        <div className="space-y-6">
            <div className="flex justify-between items-center">
                <h2 className="text-2xl font-bold text-gray-900">Notifications</h2>
                {unreadNotificationsCount > 0 && (
                    <button onClick={() => notifications.forEach((n: Notification) => markNotificationRead(n.id))} className="text-sm font-bold text-melagri-primary hover:underline">Mark all as read</button>
                )}
            </div>
            {notifications.length === 0 ? (
                <div className="bg-white p-12 rounded-3xl border border-gray-100 text-center shadow-sm">
                    <div className="text-5xl mb-4">🔔</div>
                    <p className="text-gray-500 font-medium">No new notifications.</p>
                </div>
            ) : (
                <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-sm">
                    <div className="divide-y divide-gray-50">
                        {notifications.map((n: Notification) => (
                            <div key={n.id} onClick={() => markNotificationRead(n.id)} className={`p-6 flex gap-4 cursor-pointer hover:bg-gray-50 transition-colors ${!n.read ? 'bg-blue-50/30' : ''}`}>
                                <div className={`w-2 h-2 rounded-full mt-2 flex-shrink-0 ${!n.read ? 'bg-melagri-primary' : 'bg-transparent'}`}></div>
                                <div>
                                    <p className={`text-sm ${!n.read ? 'font-bold text-gray-900' : 'text-gray-600'}`}>{n.message}</p>
                                    <p className="text-[10px] text-gray-400 mt-1">{new Date(n.date).toLocaleString()}</p>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );

    const renderWishlist = () => (
        <div className="space-y-6">
            <h2 className="text-2xl font-bold text-gray-900">My Wishlist</h2>
            {wishlist.length === 0 ? (
                <div className="bg-white p-12 rounded-3xl border border-gray-100 text-center shadow-sm">
                    <div className="text-5xl mb-4">❤️</div>
                    <p className="text-gray-500 font-medium">Your wishlist is empty.</p>
                    <Link href="/products" className="btn-primary mt-6 inline-block">Start Shopping</Link>
                </div>
            ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                    {wishlist.map((product) => (
                        <div key={product.id} className="bg-white rounded-2xl p-4 border border-gray-100 shadow-sm group hover:shadow-xl transition-all">
                            <div className="aspect-square relative rounded-xl overflow-hidden mb-4 bg-gray-50">
                                <Image src={product.image} alt={product.name} fill unoptimized={skipImageOptimizer(product.image)} className="object-cover group-hover:scale-105 transition-transform" />
                                <button onClick={() => removeFromWishlist(product.id)} className="absolute top-2 right-2 p-2 bg-white/80 backdrop-blur-md rounded-full text-red-500 hover:bg-red-50 transition-colors">
                                    <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z" /></svg>
                                </button>
                            </div>
                            <h3 className="font-bold text-gray-900 truncate">{product.name}</h3>
                            <p className="text-melagri-primary font-black mb-4">KES {product.price.toLocaleString()}</p>
                            <button onClick={() => addToCart(product, 1)} className="w-full py-2 bg-gray-900 text-white rounded-xl text-xs font-bold hover:bg-black transition-all">Add to Cart</button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );

    const OrderTimeline = ({ order }: { order: Order }) => {
        const steps = [...fulfillmentStepsFor(order)];
        let status = order.status;
        // Map legacy delivery statuses onto pickup steps when needed
        if (isPickupOrder(order)) {
            if (status === 'Shipped') status = 'Ready for Collection';
            if (status === 'Delivered') status = 'Collected';
        }
        if (status === 'Pending Payment') {
            return (
                <div className="mb-6 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-center">
                    <p className="text-sm font-black uppercase tracking-widest text-amber-950">{statusLabelForOrder(status, order)}</p>
                    <p className="mt-1 text-xs text-amber-800">Payment is {storedPaymentLabel(order.paymentStatus)}. Packing starts after it is paid.</p>
                </div>
            );
        }
        const currentStepIndex = steps.indexOf(status);
        if (currentStepIndex === -1 && status !== 'Cancelled') return null;
        if (status === 'Cancelled') return <div className="text-red-600 font-bold bg-red-50 p-4 rounded-2xl text-center border border-red-100 mb-6">Order Cancelled</div>;

        return (
            <div className="w-full py-4 sm:py-8 overflow-hidden">
                <div className="relative flex items-start justify-between gap-1">
                    <div className="absolute left-[12%] right-[12%] top-4 h-1.5 bg-gray-100 -z-10 rounded-full" aria-hidden="true" />
                    <div
                        className="absolute left-[12%] top-4 h-1.5 bg-melagri-primary -z-10 transition-all duration-700 ease-out rounded-full max-w-[76%]"
                        style={{ width: currentStepIndex <= 0 ? '0%' : `${(currentStepIndex / (steps.length - 1)) * 100}%` }}
                        aria-hidden="true"
                    />

                    {steps.map((step, index) => (
                        <div key={step} className="flex flex-col items-center bg-transparent px-0.5 sm:px-2 group flex-1 min-w-0">
                            <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center font-bold text-[10px] sm:text-xs transition-all duration-300 shadow-lg shrink-0 ${index <= currentStepIndex ? 'bg-melagri-primary text-white scale-105 sm:scale-110 shadow-melagri-primary/30' : 'bg-white text-gray-400 border-2 border-gray-100'
                                }`}>
                                {index < currentStepIndex ? (
                                    <svg className="h-4 w-4 sm:h-6 sm:w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7" /></svg>
                                ) : (
                                    index + 1
                                )}
                            </div>
                            <span className={`mt-2 sm:mt-3 text-[8px] sm:text-[10px] font-black uppercase tracking-wide sm:tracking-wider text-center leading-tight max-w-full break-words ${index <= currentStepIndex ? 'text-gray-900' : 'text-gray-400'}`}>
                                {statusLabelForOrder(step, order)}
                            </span>
                        </div>
                    ))}
                </div>
            </div>
        );
    };

    const renderSupport = () => (
        <div className="max-w-2xl space-y-8">
            <h2 className="text-2xl font-bold text-gray-900">Customer Support</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <a href={whatsAppUrl()} target="_blank" className="p-6 bg-white border border-gray-100 rounded-2xl flex items-center gap-4 hover:shadow-md transition-all">
                    <div className="w-12 h-12 bg-green-50 rounded-xl flex items-center justify-center text-green-500">
                        <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 24 24"><path d="M12.031 6.172c-3.181 0-5.767 2.586-5.768 5.766-.001 1.298.38 2.27 1.038 3.284l-.54 1.964 2.009-.528c.954.524 1.942.85 3.037.852 3.181 0 5.767-2.586 5.768-5.766 0-3.18-2.586-5.772-5.744-5.772zm3.374 8.086c-.1.272-.58.513-.801.551-.237.042-.46.079-.769-.015-.297-.091-.676-.239-1.144-.442-1.99-.861-3.284-2.885-3.383-3.018-.099-.134-.736-.979-.736-1.959 0-.979.512-1.46.694-1.658.183-.198.396-.247.53-.247.13 0 .26.012.37.012.11 0 .26-.041.408.321.148.36.512 1.25.56 1.348.049.099.083.214.016.347-.066.13-.1.214-.2.33-.1.115-.208.261-.297.35-.099.099-.198.198-.083.396.115.198.512.845 1.099 1.366.759.673 1.398.882 1.596.981.198.099.313.082.43-.049.115-.132.512-.596.644-.793.132-.198.26-.165.43-.099.172.066 1.09.514 1.277.613.183.1.312.148.363.23.049.082.049.479-.05.751z" /></svg>
                    </div>
                    <div>
                        <p className="font-bold text-gray-900">WhatsApp</p>
                        <p className="text-[10px] text-gray-400">Fastest response</p>
                    </div>
                </a>
                <a href="mailto:support@melagri.com" className="p-6 bg-white border border-gray-100 rounded-2xl flex items-center gap-4 hover:shadow-md transition-all">
                    <div className="w-12 h-12 bg-blue-50 rounded-xl flex items-center justify-center text-blue-500">
                        <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                    </div>
                    <div>
                        <p className="font-bold text-gray-900">Email Support</p>
                        <p className="text-[10px] text-gray-400">Official inquiries</p>
                    </div>
                </a>
            </div>
            <div className="bg-white p-8 rounded-3xl border border-gray-100 shadow-sm">
                <h3 className="font-bold text-gray-900 mb-6">Send us a message</h3>
                <MessageForm />
            </div>
        </div>
    );

    return (
        <div className="min-h-screen flex flex-col bg-[#F9FAFB] font-sans">
            <Header />
            <main className="flex-grow py-6 md:py-12 px-4 max-w-7xl mx-auto w-full">
                {/* Mobile Tab Navigation */}
                <div className="lg:hidden mb-6 -mx-4 px-4 overflow-x-auto no-scrollbar pb-2">
                    <div className="flex gap-2 min-w-max">
                        {[
                            { id: 'dashboard', label: 'Home', icon: '🏠' },
                            { id: 'orders', label: 'Orders', icon: '📦' },
                            { id: 'wishlist', label: 'Wishlist', icon: '❤️' },
                            { id: 'addresses', label: 'Addresses', icon: '📍' },
                            { id: 'returns', label: 'Returns', icon: '🔄' },
                            { id: 'notifications', label: 'Alerts', icon: '🔔' },
                            { id: 'profile', label: 'Settings', icon: '⚙️' },
                            { id: 'support', label: 'Support', icon: '🎧' }
                        ].map((item) => (
                            <button
                                key={item.id}
                                onClick={() => setActiveTab(item.id as Tab)}
                                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap ${activeTab === item.id
                                    ? 'bg-melagri-primary text-white shadow-lg'
                                    : 'bg-white text-gray-500 border border-gray-100 hover:bg-gray-50'
                                    }`}
                            >
                                <span>{item.icon}</span>
                                {item.label}
                                {item.id === 'notifications' && unreadNotificationsCount > 0 && (
                                    <span className="w-1.5 h-1.5 bg-red-500 rounded-full"></span>
                                )}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
                    {/* Sidebar (Desktop only) */}
                    <div className="hidden lg:block lg:col-span-1">
                        <div className="bg-white rounded-3xl p-6 border border-gray-100 sticky top-[120px] shadow-sm">
                            <div className="flex items-center gap-4 mb-8">
                                <div className="w-16 h-16 bg-gradient-to-tr from-melagri-primary to-green-400 rounded-2xl flex items-center justify-center text-white font-bold text-2xl shadow-lg ring-4 ring-melagri-primary/10">
                                    {user.name?.charAt(0)}
                                </div>
                                <div className="overflow-hidden">
                                    <p className="font-bold text-gray-900 truncate leading-tight">{user.name}</p>
                                    <p className="text-[10px] text-gray-400 font-medium truncate">{user.email || user.phone || 'No contact email'}</p>
                                </div>
                            </div>

                            <nav className="space-y-1.5">
                                {[
                                    { id: 'dashboard', label: 'Dashboard', icon: '🏠' },
                                    { id: 'orders', label: 'My Orders', icon: '📦' },
                                    { id: 'wishlist', label: 'Wishlist', icon: '❤️' },
                                    { id: 'addresses', label: 'Addresses', icon: '📍' },
                                    { id: 'returns', label: 'Returns', icon: '🔄' },
                                    { id: 'notifications', label: 'Alerts', icon: '🔔' },
                                    { id: 'profile', label: 'Settings', icon: '⚙️' },
                                    { id: 'support', label: 'Support', icon: '🎧' }
                                ].map((item) => (
                                    <button
                                        key={item.id}
                                        onClick={() => setActiveTab(item.id as Tab)}
                                        className={`w-full flex items-center gap-3 px-4 py-3 rounded-2xl text-sm font-bold transition-all duration-300 ${activeTab === item.id
                                            ? 'bg-melagri-primary text-white shadow-[0_10px_20px_-5px_rgba(34,197,94,0.4)] translate-x-1'
                                            : 'text-gray-500 hover:bg-gray-50 hover:text-melagri-primary hover:translate-x-1'
                                            }`}
                                    >
                                        <span className="text-lg">{item.icon}</span>
                                        {item.label}
                                        {item.id === 'notifications' && unreadNotificationsCount > 0 && (
                                            <span className="ml-auto w-2 h-2 bg-red-500 rounded-full"></span>
                                        )}
                                    </button>
                                ))}
                                <div className="pt-4 mt-6 border-t border-gray-50">
                                    <button onClick={logout} className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-red-500 hover:bg-red-50 rounded-2xl transition-all">
                                        <span className="text-lg">🚪</span> Sign Out
                                    </button>
                                </div>
                            </nav>
                        </div>
                    </div>

                    {/* Content */}
                    <div className="lg:col-span-3">
                        {activeTab === 'dashboard' && renderDashboard()}
                        {activeTab === 'orders' && renderOrders()}
                        {activeTab === 'wishlist' && renderWishlist()}
                        {activeTab === 'notifications' && renderNotifications()}
                        {activeTab === 'returns' && renderReturns()}
                        {activeTab === 'addresses' && <AddressBook />}
                        {activeTab === 'support' && renderSupport()}
                        {activeTab === 'profile' && (
                            <div className="max-w-2xl bg-white p-6 md:p-8 rounded-3xl border border-gray-100 shadow-sm">
                                <h2 className="text-2xl font-bold text-gray-900 mb-8">Profile Settings</h2>
                                <form onSubmit={handleUpdateProfile} className="space-y-6">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        <div>
                                            <label className="block text-xs font-bold text-gray-400 uppercase mb-2">Full Name</label>
                                            <input type="text" value={profileForm.name} onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })} disabled={!isEditingProfile} className="w-full px-4 py-3 bg-gray-50 border-none rounded-2xl focus:ring-2 focus:ring-melagri-primary/20 disabled:opacity-50 font-medium text-sm" />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-400 uppercase mb-2">Email Address</label>
                                            <input type="email" value={profileForm.email} disabled className="w-full px-4 py-3 bg-gray-50 border-none rounded-2xl font-medium opacity-50 cursor-not-allowed text-sm" />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-400 uppercase mb-2">Phone</label>
                                            <input type="tel" value={profileForm.phone} onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} disabled={!isEditingProfile} className="w-full px-4 py-3 bg-gray-50 border-none rounded-2xl font-medium text-sm" />
                                        </div>
                                        <div>
                                            <label className="block text-xs font-bold text-gray-400 uppercase mb-2">Delivery Address</label>
                                            <input type="text" value={profileForm.address} onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} disabled={!isEditingProfile} className="w-full px-4 py-3 bg-gray-50 border-none rounded-2xl font-medium text-sm" />
                                        </div>
                                    </div>
                                    <div className="flex justify-end pt-4">
                                        {isEditingProfile ? (
                                            <div className="flex gap-3">
                                                <button type="button" onClick={() => setIsEditingProfile(false)} className="px-6 py-3 font-bold text-gray-500 text-sm">Cancel</button>
                                                <button type="submit" className="px-8 py-3 bg-melagri-primary text-white rounded-2xl font-bold shadow-lg shadow-melagri-primary/20 hover:scale-105 transition-all text-sm">Save Changes</button>
                                            </div>
                                        ) : (
                                            <button type="button" onClick={() => setIsEditingProfile(true)} className="px-8 py-3 bg-gray-900 text-white rounded-2xl font-bold hover:scale-105 transition-all text-sm">Edit Profile</button>
                                        )}
                                    </div>
                                </form>
                            </div>
                        )}
                        {/* Fallback for other tabs if not implemented yet */}
                        {!['dashboard', 'orders', 'support', 'profile', 'wishlist', 'notifications', 'returns', 'addresses'].includes(activeTab) && (
                            <div className="bg-white p-12 md:p-20 rounded-3xl border border-gray-100 text-center shadow-sm">
                                <div className="text-5xl md:text-6xl mb-6">🛠️</div>
                                <h3 className="text-xl md:text-2xl font-bold text-gray-900 mb-2">{activeTab.charAt(0).toUpperCase() + activeTab.slice(1)} Coming Soon</h3>
                                <p className="text-gray-500 font-medium text-sm">We're working hard to bring you this feature.</p>
                            </div>
                        )}
                    </div>
                </div>

                {/* Modals & Overlays */}
                {selectedOrder && (
                    <div className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in" onClick={() => setSelectedOrder(null)}>
                        <div className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 md:p-8 relative" onClick={e => e.stopPropagation()}>
                            <button onClick={() => setSelectedOrder(null)} className="absolute top-4 right-4 p-2 hover:bg-gray-100 rounded-full transition-colors">
                                <svg className="w-6 h-6 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                            <h2 className="text-xl md:text-2xl font-black text-gray-900 mb-6">Order Details</h2>
                            <OrderTimeline order={selectedOrder} />
                            <div className="flex gap-4 mb-8 p-4 bg-gray-50 rounded-2xl border border-gray-100 text-sm">
                                <div>
                                    <p className="text-[10px] font-bold text-gray-400 uppercase">Status</p>
                                    <p className="font-black text-melagri-primary uppercase">{statusLabelForOrder(selectedOrder.status, selectedOrder)}</p>
                                </div>
                                <div className="ml-auto text-right">
                                    <p className="text-[10px] font-bold text-gray-400 uppercase">Total Amount</p>
                                    <p className="font-black text-gray-900">KES {selectedOrder.total.toLocaleString()}</p>
                                </div>
                            </div>
                            {(selectedOrder.tracking?.carrier || selectedOrder.tracking?.trackingNumber) ? (
                                <div className="mb-6 rounded-2xl border border-emerald-100 bg-emerald-50/80 p-4">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-emerald-800 mb-1">Shipment tracking</p>
                                    {selectedOrder.tracking?.carrier ? (
                                        <p className="text-sm font-bold text-gray-900">{selectedOrder.tracking.carrier}</p>
                                    ) : null}
                                    {selectedOrder.tracking?.trackingNumber ? (
                                        <p className="mt-1 font-mono text-sm text-emerald-800">#{selectedOrder.tracking.trackingNumber}</p>
                                    ) : null}
                                </div>
                            ) : null}
                            <div className="space-y-4 mb-8">
                                {(selectedOrder.items || []).map((item: any, i: number) => (
                                    <div key={i} className="flex gap-4 items-center">
                                        <div className="w-10 h-10 md:w-12 md:h-12 bg-gray-100 rounded-lg relative overflow-hidden flex-shrink-0">
                                            {item.image && <Image src={item.image} alt={item.name} fill unoptimized={skipImageOptimizer(item.image)} className="object-cover" />}
                                        </div>
                                        <div className="flex-grow min-w-0">
                                            <p className="text-xs md:text-sm font-bold text-gray-900 truncate">{item.name}</p>
                                            <p className="text-[10px] md:text-xs text-gray-500">{item.quantity} x KES {item.price.toLocaleString()}</p>
                                        </div>
                                        <p className="text-xs md:text-sm font-bold text-gray-900">KES {(item.price * item.quantity).toLocaleString()}</p>
                                    </div>
                                ))}
                            </div>
                            {(() => {
                                const { isStk } = mpesaControlVisibility((selectedOrder as any).paymentMethod);
                                const status = storedPaymentLabel((selectedOrder as any).paymentStatus);
                                const needsStk = isStk && ['Unpaid', 'Failed'].includes(status) && selectedOrder.status !== 'Cancelled';
                                const isPendingVerification = status === 'Pending Verification';
                                const needsPayment = (needsStk || isPendingVerification) && selectedOrder.status !== 'Cancelled';
                                if (!needsPayment) return null;
                                return (
                                    <div className="mb-4 p-4 bg-amber-50 border border-amber-200 rounded-xl">
                                        <div className="flex items-center justify-between gap-3 flex-wrap">
                                            <div>
                                                <p className="text-xs font-black uppercase text-amber-900 tracking-widest">
                                                    {isPendingVerification ? 'Payment under review' : 'Pending M-Pesa Payment'}
                                                </p>
                                                <p className="text-xs text-amber-800 mt-1">
                                                    {isPendingVerification
                                                        ? `We received code ${(selectedOrder as any).claimedMpesaReceipt || ''}. We will confirm it against the payment.`
                                                        : ((selectedOrder as any).paymentFailureMessage || 'Tap below to receive a new STK Push prompt, or enter the code from your M-Pesa SMS.')}
                                                </p>
                                            </div>
                                            {!isPendingVerification && (
                                                <button
                                                    onClick={() => handleRetryMpesa(selectedOrder.id)}
                                                    disabled={retryingPayment === selectedOrder.id}
                                                    className="px-4 py-2 bg-melagri-primary text-white text-xs font-bold rounded-lg hover:bg-melagri-secondary transition-all disabled:opacity-60"
                                                >
                                                    {retryingPayment === selectedOrder.id ? 'Sending...' : 'Complete Payment'}
                                                </button>
                                            )}
                                        </div>
                                        <MpesaReceiptClaim
                                            orderId={selectedOrder.id}
                                            defaultCode={(selectedOrder as any).claimedMpesaReceipt || ''}
                                            disabled={retryingPayment === selectedOrder.id}
                                            onPaid={() => setRetryingPayment(null)}
                                        />
                                    </div>
                                );
                            })()}
                            <div className="grid grid-cols-3 gap-2 md:gap-3">
                                <button onClick={() => { setPrintOrder(selectedOrder); setPrintMode('invoice'); }} className="py-2.5 md:py-3 px-2 md:px-4 bg-gray-900 text-white rounded-xl text-[10px] md:text-xs font-bold hover:scale-[1.02] transition-all">Invoice</button>
                                <button onClick={() => { setPrintOrder(selectedOrder); setPrintMode('receipt'); }} className="py-2.5 md:py-3 px-2 md:px-4 bg-gray-900 text-white rounded-xl text-[10px] md:text-xs font-bold hover:scale-[1.02] transition-all">Receipt</button>
                                <button onClick={() => { setPrintOrder(selectedOrder); setPrintMode('delivery'); }} className="py-2.5 md:py-3 px-2 md:px-4 bg-gray-900 text-white rounded-xl text-[10px] md:text-xs font-bold hover:scale-[1.02] transition-all">Ship Doc</button>
                            </div>
                            {canCancelOrder(selectedOrder) ? (
                                <button
                                    type="button"
                                    onClick={() => void handleCancelOrder(selectedOrder)}
                                    disabled={cancellingOrderId === selectedOrder.id}
                                    className="mt-3 w-full py-3 rounded-xl border border-red-200 text-red-800 text-xs font-black uppercase tracking-widest hover:bg-red-50 disabled:opacity-60"
                                >
                                    {cancellingOrderId === selectedOrder.id ? 'Cancelling…' : 'Cancel unpaid order'}
                                </button>
                            ) : null}
                            {selectedOrder.returnStatus && (
                                <p className="mt-4 text-sm font-bold text-amber-800">Return status: {selectedOrder.returnStatus}</p>
                            )}
                            {isReturnEligible(selectedOrder) && (
                                <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4">
                                    {returningId === selectedOrder.id ? (
                                        <>
                                            <label htmlFor="return-reason" className="block text-xs font-black uppercase tracking-widest text-amber-900 mb-2">Why are you returning this order?</label>
                                            <textarea
                                                id="return-reason"
                                                rows={3}
                                                value={returnReason}
                                                onChange={(event) => setReturnReason(event.target.value)}
                                                placeholder="e.g. Wrong variety delivered, unopened pack"
                                                className="w-full rounded-xl border border-amber-200 px-3 py-2 text-sm"
                                            />
                                            <div className="mt-3 flex gap-2">
                                                <button type="button" onClick={() => setReturningId(null)} className="px-4 py-2 text-xs font-bold text-gray-600">Cancel</button>
                                                <button type="button" onClick={() => void handleRequestReturn(selectedOrder)} className="px-4 py-2 rounded-lg bg-amber-700 text-white text-xs font-bold">Submit return</button>
                                            </div>
                                        </>
                                    ) : (
                                        <button type="button" onClick={() => setReturningId(selectedOrder.id)} className="w-full py-3 rounded-xl bg-amber-700 text-white text-xs font-black uppercase tracking-widest">
                                            Request Return
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {printMode && printOrder && (
                    <div className="fixed inset-0 z-[100] bg-white overflow-auto print:p-0 thermal-print-root">
                        {printMode === 'receipt' ? (
                            <style>{`
                                @media print {
                                    @page { size: ${receiptWidthMm}mm auto; margin: 2mm; }
                                    html, body { background: white !important; margin: 0 !important; padding: 0 !important; }
                                }
                            `}</style>
                        ) : null}
                        <div className="p-4 print:hidden flex justify-between items-center bg-gray-900 text-white sticky top-0 z-50">
                            <span className="font-bold">
                                Preview: {printMode === 'receipt' ? `THERMAL RECEIPT (${receiptWidthMm}mm)` : printMode.toUpperCase()}
                            </span>
                            <div className="flex gap-2">
                                {printMode !== 'receipt' ? (
                                    <DocumentPdfActions kind={printMode === 'invoice' ? 'invoice' : 'delivery-note'} order={printOrder} tone="dark" />
                                ) : null}
                                <button onClick={() => { setPrintMode(null); setPrintOrder(null); }} className="bg-gray-700 px-6 py-2 rounded-xl text-sm font-bold hover:bg-gray-600 transition-all">Close</button>
                            </div>
                        </div>
                        <div className={`mx-auto ${printMode === 'receipt' ? 'p-4 w-fit max-w-full flex flex-col items-center' : 'p-8 max-w-4xl'}`}>
                            {printMode === 'invoice' && <InvoiceTemplate order={printOrder} />}
                            {printMode === 'receipt' && (
                                <>
                                    <ReceiptTemplate order={printOrder} variant="thermal" widthMm={receiptWidthMm} />
                                    <div className="mt-4 w-full max-w-lg">
                                        <ReceiptPrintActions
                                            order={printOrder}
                                            widthMm={receiptWidthMm}
                                            onWidthMmChange={setReceiptWidthMm}
                                            branding={{
                                                companyName: brand.companyName,
                                                address: brand.address,
                                                supportPhone: brand.supportPhone,
                                                websiteUrl: brand.websiteUrl,
                                                taxId: brand.taxId,
                                                footerText: documents.footerText,
                                            }}
                                        />
                                    </div>
                                </>
                            )}
                            {printMode === 'delivery' && <DeliveryNoteTemplate order={printOrder} />}
                        </div>
                    </div>
                )}

                {showProfileModal && user && (
                    <ProfileCompletionModal user={user} onClose={() => setShowProfileModal(false)} />
                )}
            </main>
            <Footer />
        </div>
    );
}

function MessageForm() {
    const { sendMessage } = useMessages();
    const [subject, setSubject] = useState('Order Inquiry');
    const [message, setMessage] = useState('');
    const [status, setStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!message.trim()) return;
        setStatus('sending');
        try {
            await sendMessage(`${subject}: ${message}`, 'text');
            setStatus('success');
            setMessage('');
            setTimeout(() => setStatus('idle'), 3000);
        } catch (error) {
            console.error(error);
            setStatus('error');
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-4">
            <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-2">Subject</label>
                <select value={subject} onChange={(e) => setSubject(e.target.value)} className="w-full px-4 py-3 bg-gray-50 border-none rounded-2xl font-medium focus:ring-2 focus:ring-melagri-primary/20">
                    <option>Order Inquiry</option>
                    <option>Product Question</option>
                    <option>Technical Support</option>
                    <option>Other</option>
                </select>
            </div>
            <div>
                <label className="block text-[10px] font-bold text-gray-400 uppercase mb-2">Message</label>
                <textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} className="w-full px-4 py-3 bg-gray-50 border-none rounded-2xl font-medium focus:ring-2 focus:ring-melagri-primary/20" placeholder="How can we help you?" required></textarea>
            </div>
            <button type="submit" disabled={status === 'sending' || status === 'success'} className={`w-full py-4 rounded-2xl font-bold text-white transition-all shadow-lg ${status === 'success' ? 'bg-green-500' : 'bg-melagri-primary hover:scale-[1.02]'}`}>
                {status === 'sending' ? 'Sending...' : status === 'success' ? 'Message Sent!' : 'Send Message'}
            </button>
        </form>
    );
}

function ProfileCompletionModal({ user, onClose }: { user: any, onClose: () => void }) {
    const { updateProfile } = useAuth();
    const [isSubmitting, setIsSubmitting] = useState(false);

    const methods = useForm<ProfileFormData>({
        resolver: zodResolver(profileSchema),
        defaultValues: {
            name: user.name === 'User' ? '' : user.name,
            email: user.email || '',
            phone: user.phone || '',
            address: user.address || ''
        }
    });

    const onSubmit = async (data: ProfileFormData) => {
        setIsSubmitting(true);
        try {
            await updateProfile(data);
            toast.success("Profile updated successfully!");
            onClose();
        } catch (error) {
            console.error(error);
            toast.error("Failed to update profile");
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 bg-black/80 z-[70] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in">
            <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full p-8 relative">
                <h2 className="text-2xl font-black text-gray-900 mb-2">Complete Your Profile 📝</h2>
                <p className="text-gray-500 mb-6">Please provide your details to ensure smooth delivery and communication.</p>

                <FormProvider {...methods}>
                    <form onSubmit={methods.handleSubmit(onSubmit)} className="space-y-4">
                        <Input
                            name="name"
                            label="Full Name"
                            placeholder="John Doe"
                        />
                        <Input
                            name="email"
                            label="Email Address"
                            type="email"
                            placeholder="john@example.com"
                        />
                        <Input
                            name="phone"
                            label="Phone Number"
                            placeholder="+254..."
                            format="phone"
                            readOnly={!!user.phone && user.phone.length > 5} // Read-only if phone auth was used
                        />
                        <Input
                            name="address"
                            label="Default Delivery Address"
                            placeholder="Where should we deliver?"
                            required={false}
                        />
                        <div className="pt-4">
                            <button
                                type="submit"
                                disabled={isSubmitting}
                                className="w-full py-4 bg-melagri-primary text-white rounded-2xl font-bold shadow-lg shadow-melagri-primary/20 hover:scale-[1.02] transition-all disabled:opacity-70 disabled:cursor-not-allowed flex justify-center items-center gap-2"
                            >
                                {isSubmitting ? 'Saving...' : 'Save & Continue'}
                            </button>
                        </div>
                    </form>
                </FormProvider>
            </div>
        </div>
    );
}

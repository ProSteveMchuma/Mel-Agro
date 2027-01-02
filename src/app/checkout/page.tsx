"use client";

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useCart } from '@/context/CartContext';
import { useAuth } from '@/context/AuthContext';
import { useOrders } from '@/context/OrderContext';
import { useProducts } from '@/context/ProductContext';
import Header from '@/components/Header';
import Footer from '@/components/Footer';
import Link from 'next/link';
import Image from 'next/image';
import { toast } from 'react-hot-toast';
import { doc, setDoc, onSnapshot } from 'firebase/firestore';
import { getAuth, updateProfile as updateAuthProfile, signInAnonymously } from 'firebase/auth';
import { db, auth } from '@/lib/firebase';
import { useBehavior } from '@/context/BehaviorContext';
import { getMpesaErrorMessage } from '@/lib/mpesa';
import { authenticatedJsonHeaders } from '@/lib/auth-headers';
import { motion, AnimatePresence } from 'framer-motion';
import dynamic from 'next/dynamic';
import { getDeliveryCost, KENYAN_COUNTIES, OTHER_TOWN, findKenyanTown, composeShippingTown, splitShippingTown, resolvePlaceTown } from '@/lib/delivery';
import { useShippingZones } from '@/hooks/useShippingZones';
import { get, useForm, FormProvider } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { checkoutSchema, CheckoutFormData } from '@/lib/schemas';
import { MPESA_TILL_DISPLAY } from '@/lib/site';
import { PICKUP_STORE } from '@/lib/pickup';
import { CASH_ON_DELIVERY_ENABLED, cashOnDeliveryAllowed } from '@/lib/payment-options';
import { Input } from '@/components/ui/form/Input';
import MpesaReceiptClaim from '@/components/MpesaReceiptClaim';
import { Select } from '@/components/ui/form/Select';
import { Textarea } from '@/components/ui/form/Textarea';
import DeliveryLocationField from '@/components/checkout/DeliveryLocationField';
import { matchKenyanCounty, type GeocodeSuggestion } from '@/lib/geocode';
import type { Order } from '@/types';
import { readStoredEntryPath, readStoredSalePath } from '@/lib/shop-journey';
import { customerCanOpenOrder, rememberOpenableOrder } from '@/lib/customer-orders';

const LocationPicker = dynamic(() => import('../../components/checkout/LocationPicker'), {
    ssr: false,
    loading: () => <div className="h-[300px] w-full bg-gray-100 animate-pulse rounded-xl flex items-center justify-center text-gray-400">Loading Map...</div>
});

const KENYA_COUNTIES = KENYAN_COUNTIES.map(c => ({ value: c, label: c }));

const CONTACT_FIELDS = [
    { name: 'shipping.phone', label: 'Phone number' },
    { name: 'shipping.email', label: 'Email address' },
    { name: 'shipping.fullName', label: 'Full name' },
] as const;

const DELIVERY_FIELDS = [
    { name: 'shipping.deliveryTown', label: 'Delivery location' },
    { name: 'shipping.county', label: 'County' },
    { name: 'shipping.town', label: 'Town, estate, or area' },
    { name: 'shipping.address', label: 'Exact location and directions' },
    { name: 'shipping.recipientPhone', label: 'Delivery phone' },
] as const;

export default function CheckoutPage() {
    const router = useRouter();
    const { cartItems, cartTotal, clearCart, removeFromCart, updateQuantity } = useCart();
    const { user, updateProfile } = useAuth();
    const isGuest = !user || user.isAnonymous;
    const { orders: userOrders } = useOrders();
    const { trackAction } = useBehavior();
    const { products: catalog } = useProducts();

    const [currentStep, setCurrentStep] = useState(1); // 1: Shipping, 2: Payment, 3: Review
    const [isProcessing, setIsProcessing] = useState(false);
    const [usePoints, setUsePoints] = useState(false);
    const [couponInput, setCouponInput] = useState('');
    const [appliedCoupon, setAppliedCoupon] = useState<{ id: string; code: string; type: string; value: number; amount: number } | null>(null);
    const [couponLoading, setCouponLoading] = useState(false);
    const [showMap, setShowMap] = useState(false);
    const [showOtherPayments, setShowOtherPayments] = useState(false);
    const [quickCheckoutDismissed, setQuickCheckoutDismissed] = useState(false);
    const [paymentFailure, setPaymentFailure] = useState<{ orderId: string; message: string } | null>(null);
    /** Set only after the saved order belongs to this signed-in customer. */
    const [placedOrder, setPlacedOrder] = useState<Order | null>(null);
    const [showValidationErrors, setShowValidationErrors] = useState(false);

    // Name-capture gate — phone-OTP signups land here without a real name
    const needsName = !!user && !user.isAnonymous && (!user.name || user.name === 'User');
    const [profileName, setProfileName] = useState('');
    const [savingName, setSavingName] = useState(false);
    const [profileError, setProfileError] = useState('');

    // STK Push wait — populated after STK fires, cleared when callback resolves.
    // Drives the "Sent to your phone" progress panel + early-cancel button.
    const [stkWait, setStkWait] = useState<{ totalSec: number; sentAt: number } | null>(null);
    const [stkRemaining, setStkRemaining] = useState(0);
    const stkCancelRef = useRef<(() => void) | null>(null);

    const handleSaveProfileName = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = profileName.trim().replace(/\s+/g, ' ');
        if (trimmed.length < 2) {
            setProfileError('Please enter your name (at least 2 characters)');
            return;
        }
        if (trimmed.length > 80) {
            setProfileError('Name is too long. Please use 80 characters or fewer.');
            return;
        }
        if (!user?.uid) {
            setProfileError('Session expired — please sign in again.');
            return;
        }
        setSavingName(true);
        setProfileError('');
        try {
            // Update Auth displayName so future onAuthStateChanged events see the right name.
            const fbUser = getAuth().currentUser;
            if (fbUser) {
                try { await updateAuthProfile(fbUser, { displayName: trimmed }); }
                catch (e) { console.warn('Auth displayName update failed (non-fatal):', e); }
            }
            await setDoc(doc(db, 'users', user.uid), {
                name: trimmed,
                updatedAt: new Date().toISOString(),
            }, { merge: true });
            // AuthContext now listens via onSnapshot, so user.name updates within ~100ms
            // and the modal auto-closes. Just clear the local input.
            setProfileName('');
        } catch (err: any) {
            console.error('Profile name save failed:', err);
            setProfileError(err?.message || 'Could not save your name. Please try again.');
        } finally {
            setSavingName(false);
        }
    };

    // Initialize React Hook Form
    const methods = useForm<CheckoutFormData>({
        resolver: zodResolver(checkoutSchema),
        defaultValues: {
            shipping: {
                fullName: '',
                email: '',
                phone: '',
                deliveryTown: '',
                county: 'Nairobi',
                town: '',
                address: '',
                recipientPhone: '',
                locationConfirmed: false,
                lat: -1.2921,
                lng: 36.8219
            },
            shippingMethod: 'standard',
            paymentMethod: 'mpesa'
        },
        mode: 'onChange',
        shouldFocusError: true,
    });

    const { watch, setValue, trigger, handleSubmit, reset } = methods;
    const shippingData = watch('shipping');
    const shippingMethod = watch('shippingMethod');
    const paymentMethod = watch('paymentMethod');
    const deliveryTown = shippingData.deliveryTown || '';
    const pickedTown = deliveryTown && deliveryTown !== OTHER_TOWN ? findKenyanTown(deliveryTown) : undefined;
    const displayTown = composeShippingTown(deliveryTown, shippingData.town);

    // The picked town decides the county, which still drives the delivery fee.
    useEffect(() => {
        if (pickedTown && shippingData.county !== pickedTown.county) {
            setValue('shipping.county', pickedTown.county, { shouldValidate: true });
        }
    }, [pickedTown, shippingData.county, setValue]);

    const locationConfirmed = Boolean(shippingData.locationConfirmed);
    const countyKnown = Boolean(shippingData.county && KENYAN_COUNTIES.includes(shippingData.county));
    // Only ask for county / town by hand when we couldn't work them out.
    const showCountyField = deliveryTown === OTHER_TOWN && (!locationConfirmed || !countyKnown);
    const showTownNameField = deliveryTown === OTHER_TOWN && !locationConfirmed;

    const chooseListedTown = (town: string) => {
        const match = findKenyanTown(town);
        if (!match) return;
        setValue('shipping.deliveryTown', match.town, { shouldValidate: true });
        setValue('shipping.county', match.county, { shouldValidate: true });
        setValue('shipping.town', '', { shouldValidate: true });
        setValue('shipping.locationConfirmed', false);
    };

    const chooseNotListed = () => {
        setValue('shipping.deliveryTown', OTHER_TOWN, { shouldValidate: true });
        setValue('shipping.county', '', { shouldValidate: false });
        setValue('shipping.town', '', { shouldValidate: false });
        setValue('shipping.locationConfirmed', false);
        window.setTimeout(() => document.getElementById('shipping.county')?.focus(), 50);
    };

    /** A map search result, GPS fix or dragged pin: work out town, county and fee from it. */
    const applyMapPlace = (place: GeocodeSuggestion, opts?: { toastMessage?: string; showMap?: boolean }) => {
        if (opts?.showMap) setShowMap(true);
        setValue('shipping.lat', place.lat);
        setValue('shipping.lng', place.lng);
        setValue('shipping.locationConfirmed', true);

        const resolved = resolvePlaceTown({
            town: place.town,
            locality: place.locality,
            label: place.label,
            county: matchKenyanCounty(place.county),
        });
        setValue('shipping.deliveryTown', resolved.deliveryTown, { shouldValidate: true });
        setValue('shipping.county', resolved.county || '', { shouldValidate: Boolean(resolved.county) });
        setValue('shipping.town', resolved.area, { shouldValidate: true });

        const where = composeShippingTown(resolved.deliveryTown, resolved.area) || resolved.county;
        toast.success(opts?.toastMessage || (where ? `Delivering to ${where}` : 'Location pinned. Please choose your county.'), {
            id: 'map-toast',
        });
    };

    const stepFields = shippingMethod === 'pickup'
        ? CONTACT_FIELDS
        : [...CONTACT_FIELDS, ...DELIVERY_FIELDS];

    const validationErrors = showValidationErrors
        ? stepFields.flatMap(field => {
            const error = get(methods.formState.errors, field.name);
            return error ? [{ ...field, message: error.message || `${field.label} is required` }] : [];
        })
        : [];

    const revealShippingErrors = () => {
        const invalidFields = stepFields.flatMap(field => {
            const error = methods.getFieldState(field.name).error;
            return error ? [{ ...field, message: error.message || `${field.label} is required` }] : [];
        });

        setShowValidationErrors(true);
        setCurrentStep(1);

        const firstInvalid = invalidFields[0];
        if (firstInvalid) {
            window.setTimeout(() => {
                methods.setFocus(firstInvalid.name);
                document.getElementById(firstInvalid.name)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 50);
        }
    };

    // Redirect away if cart is empty (defense in depth for the submit guard).
    // A saved order that is still unpaid must keep this page — clearing the cart
    // used to send the customer to an empty cart and hide the order.
    useEffect(() => {
        if (isProcessing || paymentFailure || stkWait || placedOrder) return;
        if (cartItems.length === 0) {
            router.replace('/cart');
        }
    }, [cartItems.length, isProcessing, paymentFailure, stkWait, placedOrder, router]);

    useEffect(() => {
        if (currentStep === 1) trackAction('checkout_start');
        if (currentStep >= 2) trackAction('checkout_step', { step: 'payment' });
        if (currentStep >= 3) trackAction('checkout_step', { step: 'review' });
        // trackAction is recreated each render; step number is the real trigger.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentStep]);

    // Stock revalidation — re-check the catalog for any cart items now under-stocked or removed.
    // The cart can sit idle for days; ProductContext is streamed via onSnapshot so this stays fresh.
    const stockIssues = (() => {
        if (catalog.length === 0) return [] as Array<{ cartItem: any; available: number; reason: 'oos' | 'low' | 'gone' }>;
        const out: Array<{ cartItem: any; available: number; reason: 'oos' | 'low' | 'gone' }> = [];
        for (const item of cartItems) {
            const product: any = catalog.find(p => String(p.id) === String(item.id));
            if (!product) {
                out.push({ cartItem: item, available: 0, reason: 'gone' });
                continue;
            }
            let available = Number(product.stockQuantity) || 0;
            if ((item as any).selectedVariant?.id && Array.isArray(product.variants)) {
                const v = product.variants.find((x: any) => x.id === (item as any).selectedVariant.id);
                if (!v) {
                    out.push({ cartItem: item, available: 0, reason: 'gone' });
                    continue;
                }
                const vStock = Number(v.stockQuantity ?? v.stock);
                if (Number.isFinite(vStock)) available = vStock;
            }
            if (available <= 0) out.push({ cartItem: item, available: 0, reason: 'oos' });
            else if (available < item.quantity) out.push({ cartItem: item, available, reason: 'low' });
        }
        return out;
    })();

    // One-tap reorder — show a shortcut for returning customers when their cart is OK and
    // their last order is paid. Pre-fill is already done by the user-sync useEffect.
    const lastPaidOrder = userOrders.find(o => (o as any).paymentStatus === 'Paid');
    const primarySavedAddress = (() => {
        const saved = (user?.savedAddresses || []) as Array<{ id: string; label: string; county: string; city: string; details: string; isPrimary?: boolean }>;
        return saved.find(a => a.isPrimary) || saved[saved.length - 1] || null;
    })();
    const quickAddressPreview = primarySavedAddress
        ? `${primarySavedAddress.label}: ${primarySavedAddress.details}${primarySavedAddress.city ? `, ${primarySavedAddress.city}` : ''}${primarySavedAddress.county ? `, ${primarySavedAddress.county}` : ''}`
        : (lastPaidOrder as any)?.shippingAddress?.details
            ? `${(lastPaidOrder as any).shippingAddress.details}${(lastPaidOrder as any).shippingAddress?.county ? `, ${(lastPaidOrder as any).shippingAddress.county}` : ''}`
            : [shippingData.address, displayTown, shippingData.county].filter(Boolean).join(', ') || 'Saved delivery details';
    const quickPaymentMethod = (() => {
        const valid = ['mpesa', 'manual_mpesa', 'cod'] as const;
        const preferred = (user as any)?.preferredPaymentMethod;
        if (preferred && (valid as readonly string[]).includes(preferred) && (preferred !== 'cod' || CASH_ON_DELIVERY_ENABLED)) return preferred;
        const fromOrder = String((lastPaidOrder as any)?.paymentMethod || '').toLowerCase();
        if (fromOrder.includes('express') || fromOrder === 'mpesa') return 'mpesa';
        if (fromOrder.includes('till') || fromOrder.includes('manual') || fromOrder.includes('buy goods')) return 'manual_mpesa';
        if ((fromOrder.includes('cod') || fromOrder.includes('cash')) && CASH_ON_DELIVERY_ENABLED) return 'cod';
        if (paymentMethod === 'cod' && !CASH_ON_DELIVERY_ENABLED) return 'mpesa';
        return paymentMethod || 'mpesa';
    })();
    const paymentMethodLabel = (method: string) => {
        if (method === 'mpesa') return 'M-Pesa Express';
        if (method === 'manual_mpesa') return 'Buy Goods (Till)';
        if (method === 'cod') return 'Cash on Delivery';
        return method;
    };
    const showQuickCheckout =
        currentStep === 1 &&
        !quickCheckoutDismissed &&
        !isGuest &&
        !!lastPaidOrder &&
        !!user?.name && user.name !== 'User' &&
        stockIssues.length === 0 &&
        (!!primarySavedAddress || !!(lastPaidOrder as any)?.shippingAddress?.details || !!shippingData.address);

    const handleQuickCheckout = async () => {
        const ok = await trigger('shipping', { shouldFocus: false });
        if (!ok) {
            revealShippingErrors();
            toast.error("Please correct the highlighted delivery details.");
            return;
        }
        setValue('paymentMethod', quickPaymentMethod as 'mpesa' | 'manual_mpesa' | 'cod');
        setShowValidationErrors(false);
        trackAction('quick_checkout_used', { lastOrderId: lastPaidOrder?.id, paymentMethod: quickPaymentMethod });
        setCurrentStep(3);
    };

    // Payment-failure recovery actions — surfaced inline at Step 3 when M-Pesa fails
    const handleFailureRetry = async () => {
        if (!paymentFailure) return;
        setIsProcessing(true);
        const t = toast.loading("Re-sending M-Pesa prompt...");
        try {
            const idToken = await getAuth().currentUser?.getIdToken();
            const res = await fetch('/api/payment/mpesa/retry', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
                },
                body: JSON.stringify({ orderId: paymentFailure.orderId, phoneNumber: shippingData.phone }),
            });
            const data = await res.json();
            if (data.success) {
                toast.success("STK Push sent — check your phone, then complete from your dashboard.", { id: t, duration: 7000 });
                if (placedOrder && customerCanOpenOrder(placedOrder, getAuth().currentUser?.uid)) {
                    rememberOpenableOrder(placedOrder as unknown as Record<string, unknown>);
                    clearCart({ status: 'converted', lastOrderId: placedOrder.id });
                }
                router.push(`/dashboard/user?tab=orders&orderId=${paymentFailure.orderId}`);
            } else {
                toast.error(data.message || "Couldn't re-send the prompt.", { id: t });
                setIsProcessing(false);
            }
        } catch (e: any) {
            toast.error(e?.message || "Retry failed", { id: t });
            setIsProcessing(false);
        }
    };

    const handleFailureSwitchToTill = () => {
        toast("This order is already saved. Enter the M-Pesa receipt below, or open the order to pay Buy Goods there.", { duration: 6000 });
    };

    const handleFailureSwitchToCod = () => {
        if (!paymentFailure) return;
        if (placedOrder) rememberOpenableOrder(placedOrder as unknown as Record<string, unknown>);
        toast("Cancel this unpaid order from your orders, then come back — your cart is still here for cash on delivery.", { duration: 7000 });
        router.push(`/dashboard/user?tab=orders&orderId=${paymentFailure.orderId}`);
    };

    const handlePayLater = () => {
        if (!paymentFailure) return;
        const ownerUid = getAuth().currentUser?.uid;
        if (placedOrder && customerCanOpenOrder(placedOrder, ownerUid)) {
            rememberOpenableOrder(placedOrder as unknown as Record<string, unknown>);
            clearCart({ status: 'converted', lastOrderId: placedOrder.id });
        }
        toast("Order saved as unpaid. Resume payment from your orders.", { duration: 5000 });
        router.push(`/dashboard/user?tab=orders&orderId=${paymentFailure.orderId}`);
    };

    // Sync shipping data with user profile when user loads.
    // Prefer the most recently saved address (auto-saved on first order) over raw profile fields,
    // and default the payment method to whatever the user used last.
    useEffect(() => {
        if (!user) return;
        const saved = (user.savedAddresses || []) as any[];
        const primary = saved.find(a => a.isPrimary) || saved[saved.length - 1];

        const cleanName = user.name && user.name !== 'User' ? user.name : '';
        // Storefront checkout only offers M-Pesa Express, Buy Goods (Till), and COD.
        const validPaymentMethods = ['mpesa', 'manual_mpesa', 'cod'] as const;
        const preferred = (user as any).preferredPaymentMethod;
        const initialPaymentMethod = (preferred && validPaymentMethods.includes(preferred) && (preferred !== 'cod' || CASH_ON_DELIVERY_ENABLED)) ? preferred : 'mpesa';

        const prefillCounty = primary?.county || user.county || 'Nairobi';
        const splitTown = splitShippingTown(primary?.city || user.city || '', primary?.county || user.county);
        // A saved town we can't match is left blank for the customer to pick, rather than "not listed" + a guessed county.
        const prefillTown = splitTown.deliveryTown === OTHER_TOWN ? { deliveryTown: '', area: '' } : splitTown;

        reset({
            shipping: {
                fullName: cleanName,
                email: user.email || '',
                phone: user.phone || '',
                deliveryTown: prefillTown.deliveryTown,
                county: prefillCounty,
                town: prefillTown.area,
                address: primary?.details || user.address || '',
                recipientPhone: '',
                locationConfirmed: Boolean(prefillTown.deliveryTown) && primary?.lat != null && primary?.lng != null,
                lat: primary?.lat ?? -1.2921,
                lng: primary?.lng ?? 36.8219,
            },
            shippingMethod: 'standard',
            paymentMethod: initialPaymentMethod,
        });
    }, [user, reset]);

    // Calculate dynamic shipping using live admin-managed zones
    const { zones: liveZones } = useShippingZones();
    const deliveryInfo = getDeliveryCost(shippingData.county || 'Nairobi', cartTotal, liveZones);
    const shippingCost = shippingMethod === 'standard' ? deliveryInfo.cost : 0;

    const discountFromPoints = usePoints ? Math.min(cartTotal, user?.loyaltyPoints || 0) : 0;
    const couponDiscount = appliedCoupon?.amount || 0;
    const total = Math.max(0, cartTotal + shippingCost - discountFromPoints - couponDiscount);
    // Cash on delivery is paused; it only stays available when nothing is left to pay.
    const codAvailable = cashOnDeliveryAllowed(total);
    useEffect(() => {
        if (paymentMethod === 'cod' && !codAvailable) setValue('paymentMethod', 'mpesa');
    }, [paymentMethod, codAvailable, setValue]);

    const handleApplyCoupon = async () => {
        if (!couponInput.trim()) return;
        setCouponLoading(true);
        try {
            const idToken = await getAuth().currentUser?.getIdToken();
            const res = await fetch('/api/discounts/validate', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
                },
                body: JSON.stringify({ code: couponInput.trim().toUpperCase(), cartTotal }),
            });
            const data = await res.json();
            if (data.success && data.discount) {
                setAppliedCoupon(data.discount);
                toast.success(data.message || 'Promo code applied');
                setCouponInput('');
            } else {
                toast.error(data.message || 'Invalid promo code');
            }
        } catch (e: any) {
            toast.error(e?.message || 'Failed to validate code');
        } finally {
            setCouponLoading(false);
        }
    };

    const handleRemoveCoupon = () => {
        setAppliedCoupon(null);
        setCouponInput('');
    };

    const handleNextStep = async () => {
        if (currentStep === 1) {
            // Validate contact always; address only for delivery (schema superRefine).
            const isValid = await trigger(['shipping', 'shippingMethod'], { shouldFocus: false });
            if (!isValid) {
                revealShippingErrors();
                toast.error(shippingMethod === 'pickup'
                    ? 'Please complete your contact details for collection.'
                    : 'Please correct the highlighted delivery details.');
                trackAction('checkout_validation_frustration', { errors: ['missing_fields'] });
                return;
            }
            setShowValidationErrors(false);
        }

        trackAction('checkout_step', { step: currentStep === 1 ? 'payment' : 'review' });
        trackAction('checkout_step_advance', { from: currentStep, to: currentStep + 1 });
        if (currentStep < 3) setCurrentStep(currentStep + 1);
    };

    const handlePrevStep = () => {
        if (currentStep > 1) setCurrentStep(currentStep - 1);
    };

    const handleInvalidSubmit = () => {
        revealShippingErrors();
        toast.error('Please correct the highlighted fields before placing your order.');
    };

    const onSubmit = async (formData: CheckoutFormData) => {
        // Orders keep a single `town` string: fold the picked town and the
        // optional estate/area together, and drop the UI-only field.
        const { deliveryTown: pickedDeliveryTown, ...shippingFields } = formData.shipping;
        const data: CheckoutFormData = formData.shippingMethod === 'standard'
            ? { ...formData, shipping: { ...shippingFields, town: composeShippingTown(pickedDeliveryTown, shippingFields.town) } }
            : { ...formData, shipping: shippingFields };
        let activeUser = user;
        if (!activeUser) {
            setIsProcessing(true);
            const loadingToast = toast.loading("Processing guest checkout...");
            try {
                const credential = await signInAnonymously(auth);
                // Pre-populate Firestore document with the guest details
                await setDoc(doc(db, 'users', credential.user.uid), {
                    name: data.shipping.fullName.trim(),
                    email: data.shipping.email || '',
                    phone: data.shipping.phone || '',
                    address: data.shipping.address || '',
                    city: data.shipping.town || '',
                    county: data.shipping.county || '',
                    role: 'user',
                    createdAt: new Date().toISOString()
                });
                activeUser = {
                    uid: credential.user.uid,
                    name: data.shipping.fullName.trim(),
                    email: data.shipping.email || '',
                    role: 'user',
                    phone: data.shipping.phone,
                    isAnonymous: true
                };
                toast.dismiss(loadingToast);
            } catch (err: any) {
                console.error("Anonymous authentication failed:", err);
                toast.error("Failed to process guest checkout. Please try logging in.", { id: loadingToast });
                setIsProcessing(false);
                return;
            }
        } else {
            setIsProcessing(true);
        }

        if (cartItems.length === 0) {
            toast.error("Your cart is empty.");
            router.push('/products');
            setIsProcessing(false);
            return;
        }

        const requiresPayment = ['mpesa', 'manual_mpesa', 'card'].includes(data.paymentMethod);
        if (requiresPayment && total <= 0) {
            toast.error("Order total must be greater than zero for this payment method.");
            setIsProcessing(false);
            return;
        }
        if (total < 0) {
            toast.error("Order total cannot be negative — adjust loyalty points.");
            setIsProcessing(false);
            return;
        }

        try {
            // Pin one verified identity token for the complete checkout. Anonymous
            // auth state can update while AuthContext establishes its session; a
            // second optional token lookup used to drop the Authorization header
            // between guest order creation and M-Pesa initiation.
            const checkoutIdToken = await getAuth().currentUser?.getIdToken(true);
            if (!checkoutIdToken) throw new Error('Your checkout session expired. Please try again.');
            const ownerUid = getAuth().currentUser?.uid || null;
            if (placedOrder && customerCanOpenOrder(placedOrder, ownerUid)) {
                toast.error('This order is already saved. Open it below, or cancel it from your orders before placing another.');
                setIsProcessing(false);
                return;
            }

            // Prices, delivery fees, discounts, loyalty points and stock are all
            // calculated and committed by the server. The browser only submits intent.
            const createResponse = await fetch('/api/orders/create', {
                method: 'POST',
                headers: authenticatedJsonHeaders(checkoutIdToken),
                body: JSON.stringify({
                    items: cartItems.map(item => ({
                        id: String(item.id),
                        quantity: item.quantity,
                        ...(item.selectedVariant?.id ? { variantId: String(item.selectedVariant.id) } : {}),
                    })),
                    shipping: data.shipping,
                    shippingMethod: data.shippingMethod,
                    paymentMethod: data.paymentMethod,
                    transactionCode: data.transactionCode,
                    couponCode: appliedCoupon?.code,
                    redeemPoints: usePoints,
                    entryPath: readStoredEntryPath() || undefined,
                    salePath: readStoredSalePath() || undefined,
                }),
            });
            const createResult = await createResponse.json();
            if (!createResponse.ok || !createResult.success || !createResult.order) {
                throw new Error(createResult.message || 'We could not place your order. Please review your cart and try again.');
            }

            const newOrder = createResult.order as Order;
            const authoritativeTotal = Number(newOrder.total);
            const savedForThisCustomer = customerCanOpenOrder(newOrder, ownerUid);
            if (!savedForThisCustomer) {
                toast.error('We saved an order, but this account cannot open it. Your cart is unchanged.');
                setIsProcessing(false);
                return;
            }
            setPlacedOrder(newOrder);
            rememberOpenableOrder(newOrder as unknown as Record<string, unknown>);

            if (data.paymentMethod === 'mpesa') {

                const loadingToast = toast.loading("Initiating M-Pesa prompt...");

                const response = await fetch('/api/payment/mpesa', {
                    method: 'POST',
                    headers: authenticatedJsonHeaders(checkoutIdToken),
                    body: JSON.stringify({
                        orderId: newOrder.id,
                        phoneNumber: data.shipping.phone,
                        amount: authoritativeTotal // Display-only; the API always uses the stored order total.
                    })
                });

                const resData = await response.json();

                if (!resData.success) {
                    const failMessage = resData.message || 'Failed to initiate M-Pesa.';
                    toast.error(failMessage, { id: loadingToast });
                    setPaymentFailure({ orderId: newOrder.id, message: failMessage });
                    setIsProcessing(false);
                    return;
                }

                toast.success("Sent! Check your phone to pay.", { id: loadingToast });

                // Show the progress panel + start the visible countdown
                const TOTAL_WAIT_SEC = 120;
                setStkWait({ totalSec: TOTAL_WAIT_SEC, sentAt: Date.now() });
                setStkRemaining(TOTAL_WAIT_SEC);

                const orderRef = doc(db, 'orders', newOrder.id);
                let resolved = false;
                let pollTimer: ReturnType<typeof setInterval> | null = null;
                let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
                let countdownTimer: ReturnType<typeof setInterval> | null = null;

                const friendly = (msg: string, code?: string | number): string => {
                    const c = String(code ?? '').toLowerCase();
                    if (c === '1032' || /cancel/i.test(msg)) {
                        return "No problem — looks like the prompt wasn't completed. Pick how you'd like to pay:";
                    }
                    return msg;
                };

                const finish = (status: 'paid' | 'failed' | 'timeout', msg?: string, code?: string | number) => {
                    if (resolved) return;
                    resolved = true;
                    if (pollTimer) clearInterval(pollTimer);
                    if (timeoutTimer) clearTimeout(timeoutTimer);
                    if (countdownTimer) clearInterval(countdownTimer);
                    setStkWait(null);
                    stkCancelRef.current = null;
                    unsubscribe();

                    if (status === 'paid') {
                        toast.success("Payment Received! Order #" + newOrder.id.slice(0, 5));
                        rememberOpenableOrder({ ...newOrder, paymentStatus: 'Paid' } as unknown as Record<string, unknown>);
                        clearCart({ status: 'converted', lastOrderId: newOrder.id });
                        router.push(`/checkout/success?orderId=${newOrder.id}`);
                    } else if (status === 'failed') {
                        const friendlyMsg = friendly(msg || 'Unknown error', code);
                        toast.error(friendlyMsg, { duration: 5000 });
                        setPaymentFailure({ orderId: newOrder.id, message: friendlyMsg });
                        setIsProcessing(false);
                    } else {
                        // Timeout — keep the user on this page with the same recovery options.
                        const timeoutMsg = "Payment check timed out — your order is saved. Pick how you'd like to pay:";
                        toast(timeoutMsg, { duration: 6000 });
                        setPaymentFailure({ orderId: newOrder.id, message: timeoutMsg });
                        setIsProcessing(false);
                    }
                };

                // Expose an early-cancel handler the progress panel can call
                stkCancelRef.current = () => finish('failed', "No problem — let's try a different way", '1032');

                // Visible countdown — drives the progress panel
                countdownTimer = setInterval(() => {
                    setStkRemaining(prev => Math.max(0, prev - 1));
                }, 1000);

                const startPolling = () => {
                    if (pollTimer) return;
                    pollTimer = setInterval(async () => {
                        if (resolved) return;
                        try {
                            const tok = await getAuth().currentUser?.getIdToken().catch(() => checkoutIdToken) || checkoutIdToken;
                            const r = await fetch('/api/payment/mpesa/query', {
                                method: 'POST',
                                headers: authenticatedJsonHeaders(tok),
                                body: JSON.stringify({ orderId: newOrder.id }),
                            });
                            const j = await r.json();
                            if (j.paid || j.paymentStatus === 'Paid') finish('paid');
                            else if (j.paymentStatus === 'Failed') finish('failed', j.message);
                        } catch {
                            // ignore transient errors
                        }
                    }, 5000);
                };

                const unsubscribe = onSnapshot(orderRef, (snapshot) => {
                    const updatedOrder = snapshot.data();
                    if (updatedOrder?.paymentStatus === 'Paid') {
                        finish('paid');
                    } else if (updatedOrder?.paymentStatus === 'Failed') {
                        const code = updatedOrder.paymentFailureCode || updatedOrder.paymentFailureReason;
                        const errorMsg = updatedOrder.paymentFailureMessage ||
                            getMpesaErrorMessage(code || 'Unknown');
                        finish('failed', errorMsg, code);
                    }
                }, (err) => {
                    console.error('Order listener error, falling back to polling:', err);
                    if (!resolved) startPolling();
                });

                setTimeout(() => { if (!resolved) startPolling(); }, 30000);

                timeoutTimer = setTimeout(() => finish('timeout'), 120000);

                return;
            }

            // COD and Buy Goods (receipt already claimed during create) land here.
            // The order is already attached to this account, and success opens it.
            trackAction('checkout_complete', { orderId: newOrder.id });
            clearCart({ status: 'converted', lastOrderId: newOrder.id });
            toast.success("Order placed successfully!");
            router.push(`/checkout/success?orderId=${newOrder.id}`);

        } catch (error: any) {
            console.error("Order Failure Details:", error);
            toast.error("Failed to place order. " + (error.message || "Please try again."));
            setIsProcessing(false);
        }
    };

    const steps = [
        { id: 1, label: 'Delivery', icon: '📦' },
        { id: 2, label: 'Payment', icon: '💳' },
        { id: 3, label: 'Review', icon: '✓' }
    ];

    return (
        <FormProvider {...methods}>
            <div className="min-h-screen flex flex-col bg-gray-50 font-sans">
                <link
                    rel="stylesheet"
                    href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"
                    integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY="
                    crossOrigin=""
                />
                <Header />

                <main className="flex-grow py-8 px-4">
                    <div className="max-w-6xl mx-auto">
                        {/* Breadcrumb */}
                        <div className="mb-8">
                            <nav className="flex items-center gap-2 text-sm text-gray-600">
                                <Link href="/cart" className="hover:text-melagri-primary transition-colors">Cart</Link>
                                <span className="text-gray-400">/</span>
                                <span className="text-melagri-primary font-semibold">Secure Checkout</span>
                            </nav>
                        </div>

                        {/* Stock issues banner — re-validates at entry */}
                        {stockIssues.length > 0 && (
                            <div className="mb-8 bg-amber-50 border-2 border-amber-200 rounded-2xl p-5">
                                <div className="flex items-start gap-3 mb-4">
                                    <span className="text-2xl">⚠️</span>
                                    <div>
                                        <p className="font-black text-amber-900 text-sm uppercase tracking-tight">Some items in your cart need attention</p>
                                        <p className="text-xs text-amber-800 mt-0.5">Stock changed since you last visited. Update quantities or remove items to continue.</p>
                                    </div>
                                </div>
                                <ul className="space-y-2">
                                    {stockIssues.map(({ cartItem, available, reason }) => (
                                        <li key={cartItem.cartItemId || cartItem.id} className="bg-white rounded-xl p-3 flex items-center justify-between gap-3 flex-wrap">
                                            <div className="flex-1 min-w-0">
                                                <p className="font-bold text-gray-900 text-sm truncate">
                                                    {cartItem.name}
                                                    {cartItem.selectedVariant && <span className="text-gray-500 font-medium"> ({cartItem.selectedVariant.name})</span>}
                                                </p>
                                                <p className="text-xs text-amber-700 mt-0.5">
                                                    {reason === 'gone' && 'No longer available in our catalogue.'}
                                                    {reason === 'oos' && `Out of stock. You have ${cartItem.quantity} in cart.`}
                                                    {reason === 'low' && `Only ${available} in stock — you have ${cartItem.quantity} in cart.`}
                                                </p>
                                            </div>
                                            <div className="flex gap-2">
                                                {reason === 'low' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => updateQuantity(cartItem.cartItemId || String(cartItem.id), available)}
                                                        className="px-3 py-1.5 bg-amber-600 text-white text-xs font-bold rounded-lg hover:bg-amber-700 transition-colors"
                                                    >
                                                        Update to {available}
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => removeFromCart(cartItem.cartItemId || String(cartItem.id))}
                                                    className="px-3 py-1.5 bg-white border border-gray-200 text-gray-700 text-xs font-bold rounded-lg hover:bg-red-50 hover:text-red-600 hover:border-red-200 transition-colors"
                                                >
                                                    Remove
                                                </button>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {/* One-tap reorder for returning customers */}
                        {showQuickCheckout && (
                            <div className="mb-8 bg-gradient-to-r from-melagri-primary to-green-600 rounded-2xl p-6 text-white relative overflow-hidden shadow-xl shadow-green-500/10">
                                <div className="absolute -top-12 -right-12 w-32 h-32 bg-white/10 rounded-full" />
                                <div className="absolute -bottom-8 -right-8 w-24 h-24 bg-white/5 rounded-full" />
                                <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2 mb-2">
                                            <span className="text-xl">⚡</span>
                                            <span className="text-[10px] font-black uppercase tracking-widest bg-white/20 px-2 py-0.5 rounded-full">Welcome back, {user?.name?.split(' ')[0]}</span>
                                        </div>
                                        <p className="font-black text-lg leading-tight">Same address & payment as last time?</p>
                                        <p className="text-xs text-white/80 mt-1 truncate">
                                            {quickAddressPreview}
                                            {' · '}
                                            {paymentMethodLabel(quickPaymentMethod)}
                                        </p>
                                    </div>
                                    <div className="flex flex-col sm:flex-row gap-2 shrink-0">
                                        <button
                                            type="button"
                                            onClick={handleQuickCheckout}
                                            className="px-6 py-3 bg-white text-melagri-primary font-black uppercase text-xs tracking-widest rounded-xl hover:bg-green-50 transition-all shadow-lg"
                                        >
                                            Quick Checkout →
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setQuickCheckoutDismissed(true)}
                                            className="px-4 py-2 text-xs font-bold text-white/70 hover:text-white underline whitespace-nowrap"
                                        >
                                            Edit details
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Step Indicators — circles + labels on sm+, circles only on narrow phones */}
                        <div className="mb-8 sm:mb-12">
                            <ol className="flex items-center justify-between gap-1 sm:gap-2">
                                {steps.map((step, idx) => (
                                    <li key={step.id} className="flex flex-1 items-center min-w-0">
                                        <div className="flex flex-col items-center gap-1.5 min-w-0 w-full sm:flex-row sm:gap-3">
                                            <div
                                                className={`w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-full flex items-center justify-center text-sm font-bold transition-all ${currentStep >= step.id
                                                    ? 'bg-melagri-primary text-white'
                                                    : 'bg-gray-200 text-gray-500'
                                                    }`}
                                                aria-current={currentStep === step.id ? 'step' : undefined}
                                            >
                                                {currentStep > step.id ? '✓' : step.id}
                                            </div>
                                            <p
                                                className={`text-[10px] sm:text-sm font-semibold text-center sm:text-left truncate max-w-full transition-all ${currentStep >= step.id ? 'text-melagri-primary' : 'text-gray-500'
                                                    }`}
                                            >
                                                {step.label}
                                            </p>
                                        </div>
                                        {idx < steps.length - 1 ? (
                                            <div
                                                className={`hidden sm:block h-1 w-full max-w-12 mx-1 rounded transition-all ${currentStep > step.id ? 'bg-melagri-primary' : 'bg-gray-200'
                                                    }`}
                                                aria-hidden="true"
                                            />
                                        ) : null}
                                    </li>
                                ))}
                            </ol>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
                            {/* Main Content */}
                            <div className="lg:col-span-2 relative">
                                <AnimatePresence mode="wait">
                                    {/* Step 1: Shipping */}
                                    {currentStep === 1 && (
                                        <motion.div
                                            key="step1"
                                            initial={{ opacity: 0, x: 20 }}
                                            animate={{ opacity: 1, x: 0 }}
                                            exit={{ opacity: 0, x: -20 }}
                                            className="bg-white rounded-2xl p-4 sm:p-8 border border-gray-200 shadow-sm"
                                        >
                                            <h2 className="text-2xl font-bold mb-2 text-gray-900">How should we get this to you?</h2>
                                            <p className="mb-8 text-sm text-gray-500">Choose delivery or collection first — we only ask for the details that apply.</p>

                                            {validationErrors.length > 0 && (
                                                <div role="alert" aria-live="assertive" className="mb-8 rounded-2xl border-2 border-red-300 bg-red-50 p-5 text-red-900 shadow-sm">
                                                    <div className="flex items-start gap-3">
                                                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-red-600 text-sm font-black text-white">!</span>
                                                        <div>
                                                            <h3 className="font-black">Please complete the highlighted details</h3>
                                                            <p className="mt-1 text-sm text-red-700">Select an item below to go directly to that field.</p>
                                                            <ul className="mt-3 space-y-2">
                                                                {validationErrors.map(error => (
                                                                    <li key={error.name}>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                methods.setFocus(error.name);
                                                                                document.getElementById(error.name)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                                                            }}
                                                                            className="text-left text-sm font-bold underline decoration-red-300 underline-offset-2 hover:text-red-700"
                                                                        >
                                                                            {error.label}: {error.message}
                                                                        </button>
                                                                    </li>
                                                                ))}
                                                            </ul>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}

                                            {/* Delivery or collection — asked first */}
                                            <div className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setValue('shippingMethod', 'standard', { shouldValidate: true, shouldDirty: true })}
                                                    className={`rounded-2xl border-2 p-5 text-left transition-all ${shippingMethod === 'standard'
                                                        ? 'border-melagri-primary bg-melagri-primary/5 shadow-sm ring-2 ring-melagri-primary/20'
                                                        : 'border-gray-200 hover:border-gray-300'
                                                        }`}
                                                >
                                                    <p className="font-black text-gray-900">Deliver to me</p>
                                                    <p className="mt-1 text-sm text-gray-500">{deliveryInfo.etaText} — {deliveryInfo.zoneName}</p>
                                                    <p className="mt-3 text-sm font-bold text-melagri-primary">
                                                        {deliveryInfo.cost === 0 ? 'FREE shipping' : `From KES ${deliveryInfo.cost.toLocaleString()}`}
                                                    </p>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setValue('shippingMethod', 'pickup', { shouldValidate: true, shouldDirty: true })}
                                                    className={`rounded-2xl border-2 p-5 text-left transition-all ${shippingMethod === 'pickup'
                                                        ? 'border-melagri-primary bg-melagri-primary/5 shadow-sm ring-2 ring-melagri-primary/20'
                                                        : 'border-gray-200 hover:border-gray-300'
                                                        }`}
                                                >
                                                    <p className="font-black text-gray-900">Collect / Pickup</p>
                                                    <p className="mt-1 text-sm text-gray-500">Machakos only · {PICKUP_STORE.etaText}</p>
                                                    <p className="mt-3 text-sm font-bold text-melagri-primary">FREE</p>
                                                </button>
                                            </div>

                                            {isGuest && (
                                                <div className="mb-6 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
                                                    <p>
                                                        Checking out as a guest — no account needed.
                                                        {' '}
                                                        <Link href="/auth/login?callbackUrl=/checkout" className="font-bold text-melagri-primary hover:underline">
                                                            Sign in
                                                        </Link>
                                                        {' '}for saved addresses &amp; points after you order.
                                                    </p>
                                                </div>
                                            )}

                                            <div className="space-y-6">
                                                <h3 className="text-lg font-bold text-gray-900">Contact details</h3>
                                                <Input
                                                    name="shipping.fullName"
                                                    label="Full Name"
                                                    placeholder="e.g. Wanjiku Mwangi"
                                                    required
                                                />
                                                <Input
                                                    name="shipping.phone"
                                                    type="tel"
                                                    label="Phone Number (+254)"
                                                    placeholder="0712 345 678"
                                                    format="phone"
                                                    required
                                                />
                                                <Input
                                                    name="shipping.email"
                                                    type="email"
                                                    label="Email Address (Optional)"
                                                    placeholder="john@example.com"
                                                />
                                            </div>

                                            {shippingMethod === 'pickup' ? (
                                                <div className="mt-8 rounded-2xl border border-green-100 bg-green-50/60 p-6">
                                                    <p className="text-xs font-black uppercase tracking-widest text-green-700">Collection point · Machakos only</p>
                                                    <h3 className="mt-2 text-lg font-black text-gray-900">{PICKUP_STORE.name}</h3>
                                                    <p className="mt-1 text-sm font-semibold text-gray-800">{PICKUP_STORE.label}</p>
                                                    <p className="mt-3 text-sm text-gray-600">{PICKUP_STORE.etaText}. We will SMS you when your order is ready.</p>
                                                    <p className="mt-2 text-xs font-semibold text-green-800">{PICKUP_STORE.availabilityNote}.</p>
                                                </div>
                                            ) : (
                                                <div className="mt-8 space-y-6 border-t border-gray-100 pt-8">
                                                    <h3 className="text-lg font-bold text-gray-900">Delivery address</h3>

                                                    {user?.savedAddresses && user.savedAddresses.length > 0 && (
                                                        <div className="p-6 bg-gray-50 rounded-2xl border border-gray-100">
                                                            <p className="text-xs font-black text-gray-400 uppercase tracking-widest mb-4">Quick Select: Saved Addresses</p>
                                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                                {user.savedAddresses.map(addr => (
                                                                    <button
                                                                        type="button"
                                                                        key={addr.id}
                                                                        onClick={() => {
                                                                            const savedTown = splitShippingTown(addr.city, addr.county);
                                                                            setValue('shipping.deliveryTown', savedTown.deliveryTown, { shouldValidate: true });
                                                                            setValue('shipping.county', addr.county, { shouldValidate: true });
                                                                            setValue('shipping.town', savedTown.area, { shouldValidate: true });
                                                                            setValue('shipping.locationConfirmed', false);
                                                                            setValue('shipping.address', addr.details, { shouldValidate: true });
                                                                            toast.success(`Loaded "${addr.label}"`);
                                                                        }}
                                                                        className="text-left p-3 bg-white rounded-xl border border-gray-100 hover:border-melagri-primary hover:shadow-md transition-all group"
                                                                    >
                                                                        <p className="font-bold text-gray-900 text-sm group-hover:text-melagri-primary">{addr.label}</p>
                                                                        <p className="text-[10px] text-gray-400 line-clamp-1">{addr.details}</p>
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        </div>
                                                    )}

                                                    <DeliveryLocationField
                                                        zones={liveZones}
                                                        orderTotal={cartTotal}
                                                        onTown={chooseListedTown}
                                                        onPlace={(place, source) => applyMapPlace(place, { showMap: source === 'gps' })}
                                                        onNotListed={chooseNotListed}
                                                    />

                                                    {showCountyField && (
                                                        <Select
                                                            name="shipping.county"
                                                            label="County"
                                                            options={[{ value: '', label: 'Select your county' }, ...KENYA_COUNTIES]}
                                                            required
                                                        />
                                                    )}

                                                    {showTownNameField && (
                                                        <Input
                                                            name="shipping.town"
                                                            label="Town or village"
                                                            placeholder="e.g. Kinangop"
                                                            required
                                                        />
                                                    )}

                                                    <Textarea
                                                        name="shipping.address"
                                                        label="Exact location and directions for the rider"
                                                        placeholder="e.g. Green gate opposite Kabati Primary, 2nd house on the left. Call when you reach the stage."
                                                        rows={3}
                                                        required
                                                    />

                                                    <Input
                                                        name="shipping.recipientPhone"
                                                        type="tel"
                                                        label="Phone for delivery (optional)"
                                                        placeholder="If someone else will receive the order"
                                                        format="phone"
                                                    />

                                                    <div className="mt-2">
                                                        {!showMap ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => setShowMap(true)}
                                                                className="w-full flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-gray-200 hover:border-melagri-primary hover:bg-green-50/50 rounded-2xl text-sm font-bold text-gray-500 hover:text-melagri-primary transition-all"
                                                            >
                                                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" /></svg>
                                                                <span>Show on map</span>
                                                            </button>
                                                        ) : (
                                                            <>
                                                                <div className="flex items-center justify-between mb-4">
                                                                    <label className="block text-sm font-semibold text-gray-900">Delivery location on map</label>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setShowMap(false)}
                                                                        className="text-xs font-bold text-gray-400 hover:text-gray-700 underline"
                                                                    >
                                                                        Hide map
                                                                    </button>
                                                                </div>
                                                                <LocationPicker
                                                                    lat={shippingData.lat}
                                                                    lng={shippingData.lng}
                                                                    onLocationSelect={(lat, lng, address) => {
                                                                        applyMapPlace({
                                                                            id: `pin-${lat},${lng}`,
                                                                            label: [address?.town, address?.county].filter(Boolean).join(', '),
                                                                            lat,
                                                                            lng,
                                                                            county: address?.county,
                                                                            town: address?.town,
                                                                            locality: address?.locality,
                                                                        });
                                                                    }}
                                                                    initialLat={shippingData.lat}
                                                                    initialLng={shippingData.lng}
                                                                />
                                                                <p className="text-[10px] text-gray-400 mt-2 italic">Drag the pin to your gate. The town and fee update automatically.</p>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            )}

                                            {/* Navigation */}
                                            <div className="mt-8 flex justify-end">
                                                <button
                                                    onClick={handleNextStep}
                                                    type="button"
                                                    className="bg-melagri-primary hover:bg-melagri-secondary text-white px-8 py-3 rounded-lg font-semibold transition-colors"
                                                >
                                                    Continue to Payment →
                                                </button>
                                            </div>
                                        </motion.div>
                                    )}

                                    {/* Step 2: Payment */}
                                    {currentStep === 2 && (
                                        <motion.div
                                            key="step2"
                                            initial={{ opacity: 0, x: 20 }}
                                            animate={{ opacity: 1, x: 0 }}
                                            exit={{ opacity: 0, x: -20 }}
                                            className="bg-white rounded-2xl p-4 sm:p-8 border border-gray-200 shadow-sm"
                                        >
                                            <h2 className="text-2xl font-bold mb-2 text-gray-900">Payment</h2>
                                            <p className="mb-8 text-sm text-gray-500">Most farmers pay with M-Pesa Express — a prompt on your phone.</p>

                                            <div className="space-y-4">
                                                {/* M-Pesa Express — primary */}
                                                <div
                                                    onClick={() => setValue('paymentMethod', 'mpesa')}
                                                    className={`relative cursor-pointer rounded-2xl border-2 p-6 transition-all duration-200 ${paymentMethod === 'mpesa'
                                                        ? 'border-[#22c55e] bg-green-50/50 shadow-sm ring-2 ring-[#22c55e]/20'
                                                        : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                                                        }`}
                                                >
                                                    {paymentMethod === 'mpesa' && (
                                                        <div className="absolute top-3 right-3 text-[#22c55e]">
                                                            <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
                                                        </div>
                                                    )}
                                                    <div className="mb-3">
                                                        <span className="bg-[#22c55e] text-white text-[10px] font-bold px-2 py-1 rounded-md uppercase tracking-wide">Recommended</span>
                                                    </div>
                                                    <div className="flex items-center gap-3 mb-2">
                                                        <div className="w-10 h-10 bg-white rounded-lg flex items-center justify-center p-1 border border-gray-100 shadow-sm">
                                                            <span className="font-black text-[#22c55e] tracking-tighter text-xs">M-PESA</span>
                                                        </div>
                                                        <span className="font-bold text-gray-900">M-Pesa Express</span>
                                                    </div>
                                                    <p className="text-sm text-gray-500 font-medium">We send a prompt to your phone — enter your PIN to pay.</p>
                                                </div>

                                                {(showOtherPayments || paymentMethod === 'manual_mpesa' || paymentMethod === 'cod') ? (
                                                    <div className="space-y-3">
                                                        <button
                                                            type="button"
                                                            onClick={() => setShowOtherPayments(false)}
                                                            className="text-xs font-bold text-gray-400 hover:text-gray-700"
                                                        >
                                                            Hide other ways to pay
                                                        </button>
                                                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                                            {/* Buy Goods (Till) */}
                                                            <div
                                                                onClick={() => setValue('paymentMethod', 'manual_mpesa')}
                                                                className={`relative cursor-pointer rounded-2xl border-2 p-5 transition-all duration-200 ${paymentMethod === 'manual_mpesa'
                                                                    ? 'border-[#22c55e] bg-green-50/50 shadow-sm ring-2 ring-[#22c55e]/20'
                                                                    : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                                                                    }`}
                                                            >
                                                                {paymentMethod === 'manual_mpesa' && (
                                                                    <div className="absolute top-3 right-3 text-[#22c55e]">
                                                                        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
                                                                    </div>
                                                                )}
                                                                <div className="flex items-center gap-3 mb-2">
                                                                    <div className="w-9 h-9 bg-white rounded-lg flex items-center justify-center border border-gray-100 text-green-600 font-black text-xs">
                                                                        P
                                                                    </div>
                                                                    <span className="font-bold text-gray-900 text-sm">Buy Goods (Till)</span>
                                                                </div>
                                                                <p className="text-xs text-gray-500 font-medium">Pay manually via M-Pesa menu.</p>
                                                            </div>

                                                            {/* Cash on Delivery (paused unless the order total is zero) */}
                                                            {codAvailable && (
                                                            <div
                                                                onClick={() => setValue('paymentMethod', 'cod')}
                                                                className={`relative cursor-pointer rounded-2xl border-2 p-5 transition-all duration-200 ${paymentMethod === 'cod'
                                                                    ? 'border-gray-800 bg-gray-100 shadow-sm ring-2 ring-gray-800/20'
                                                                    : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                                                                    }`}
                                                            >
                                                                {paymentMethod === 'cod' && (
                                                                    <div className="absolute top-3 right-3 text-gray-800">
                                                                        <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" /></svg>
                                                                    </div>
                                                                )}
                                                                <div className="flex items-center gap-3 mb-2">
                                                                    <div className="w-9 h-9 bg-white rounded-lg flex items-center justify-center border border-gray-100 text-gray-600">
                                                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
                                                                    </div>
                                                                    <span className="font-bold text-gray-900 text-sm">Cash on Delivery</span>
                                                                </div>
                                                                <p className="text-xs text-gray-500 font-medium">
                                                                    {shippingMethod === 'pickup'
                                                                        ? 'Pay when you collect.'
                                                                        : 'Pay when we deliver.'}
                                                                </p>
                                                            </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowOtherPayments(true)}
                                                        className="w-full rounded-2xl border border-dashed border-gray-200 px-4 py-3 text-left text-sm font-bold text-gray-500 hover:border-gray-300 hover:text-gray-700 transition-colors"
                                                    >
                                                        {codAvailable ? 'Other ways to pay → Buy Goods (Till) or Cash on Delivery' : 'Other ways to pay → Buy Goods (Till)'}
                                                    </button>
                                                )}
                                            </div>

                                            {/* Selected Payment Details */}
                                            <div className="mt-8 animate-in fade-in slide-in-from-top-2 duration-300">
                                                {paymentMethod === 'mpesa' && (
                                                    <div className="bg-[#f0f9f1] p-6 rounded-2xl border border-green-100 animate-in fade-in slide-in-from-top-2">
                                                        <h3 className="font-bold text-gray-900 flex items-center gap-2 mb-2">
                                                            <span className="text-xl">📱</span> Confirm M-Pesa Number
                                                        </h3>
                                                        <p className="text-sm text-gray-600 mb-4">
                                                            We will send an M-Pesa prompt to this number to complete your purchase.
                                                        </p>
                                                        <div className="flex gap-3">
                                                            <div className="bg-white px-4 py-3 border border-gray-200 rounded-xl font-bold text-gray-900 flex-grow max-w-xs flex items-center gap-3">
                                                                <span className="text-gray-400 font-medium">+254</span>
                                                                {shippingData.phone || 'Enter phone in Step 1'}
                                                            </div>
                                                            <button
                                                                type="button"
                                                                onClick={() => setCurrentStep(1)}
                                                                className="text-sm font-bold text-[#22c55e] hover:underline px-4"
                                                            >
                                                                Edit
                                                            </button>
                                                        </div>
                                                    </div>
                                                )}

                                                {paymentMethod === 'manual_mpesa' && (
                                                    <div className="bg-[#f0f9f1] p-6 rounded-2xl border border-green-100 animate-in fade-in slide-in-from-top-2">
                                                        <h3 className="font-bold text-gray-900 flex items-center gap-2 mb-4">
                                                            <span className="text-xl">📲</span> Pay via M-Pesa Buy Goods
                                                        </h3>
                                                        <p className="text-xs text-gray-500 mb-3">Lipa na M-Pesa → Buy Goods and Services → Enter Till Number</p>
                                                        <div className="bg-white p-4 rounded-xl border border-gray-200 mb-4 space-y-3">
                                                            <div className="flex justify-between items-center border-b border-gray-100 pb-2">
                                                                <span className="text-gray-500 text-sm font-medium">Till No.</span>
                                                                <span className="font-black text-xl text-gray-900 tracking-wider">{MPESA_TILL_DISPLAY}</span>
                                                            </div>
                                                            <div className="flex justify-between items-center">
                                                                <span className="text-gray-500 text-sm font-medium">Amount</span>
                                                                <span className="font-black text-xl text-melagri-primary">KES {total.toLocaleString()}</span>
                                                            </div>
                                                        </div>

                                                        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 mb-4 flex items-start gap-2">
                                                            <span className="text-emerald-600 text-sm mt-0.5">⚡</span>
                                                            <p className="text-xs text-emerald-800 leading-relaxed">
                                                                <span className="font-bold">Pay to the till, then paste the M-Pesa code from your SMS below.</span> We check the code with Safaricom and confirm your order automatically.
                                                            </p>
                                                        </div>

                                                        <div className="space-y-2">
                                                            <label className="block text-sm font-bold text-gray-900">M-Pesa Transaction Code <span className="text-gray-400 font-normal">(recommended)</span></label>
                                                            <Input
                                                                name="transactionCode"
                                                                placeholder="e.g. QHG45..."
                                                                className="uppercase tracking-widest font-mono"
                                                                format="uppercase"
                                                            />
                                                            <p className="text-xs text-gray-500">The code looks like QHG45ABC12. If you skip it, we still try to match your payment by phone number and amount.</p>
                                                        </div>
                                                    </div>
                                                )}

                                                {paymentMethod === 'cod' && (
                                                    <div className="bg-gray-100 p-6 rounded-2xl border border-gray-200">
                                                        <h3 className="font-bold text-gray-900 flex items-center gap-2 mb-2">
                                                            <span className="text-xl">🤝</span> Cash on Delivery
                                                        </h3>
                                                        <p className="text-sm text-gray-600">
                                                            Pay when you receive your order or when you pick it up. Please have the exact amount ready or use M-Pesa on delivery.
                                                        </p>
                                                    </div>
                                                )}
                                            </div>

                                            <div className="mt-8 flex gap-4">
                                                <button
                                                    onClick={handlePrevStep}
                                                    type="button"
                                                    className="w-1/3 border-2 border-gray-100 text-gray-600 px-6 py-4 rounded-xl font-bold hover:bg-gray-50 hover:text-gray-900 transition-all text-sm uppercase tracking-wide"
                                                >
                                                    ← Back
                                                </button>
                                                <button
                                                    onClick={handleNextStep}
                                                    type="button"
                                                    className="flex-grow bg-[#22c55e] hover:bg-green-600 text-white px-6 py-4 rounded-xl font-bold transition-all shadow-lg shadow-[#22c55e]/20 text-sm uppercase tracking-widest"
                                                >
                                                    Review Order →
                                                </button>
                                            </div>
                                        </motion.div>
                                    )}

                                    {/* Step 3: Review */}
                                    {currentStep === 3 && (
                                        <motion.div
                                            key="step3"
                                            initial={{ opacity: 0, x: 20 }}
                                            animate={{ opacity: 1, x: 0 }}
                                            exit={{ opacity: 0, x: -20 }}
                                            className="bg-white rounded-2xl p-4 sm:p-8 border border-gray-200 shadow-sm"
                                        >
                                            <h2 className="text-2xl font-bold mb-8 text-gray-900">Review Your Order</h2>

                                            <div className="space-y-8">
                                                {/* Contact & address */}
                                                <div className="pb-8 border-b">
                                                    <div className="flex items-start justify-between mb-4">
                                                        <h3 className="font-bold text-gray-900">
                                                            {shippingMethod === 'pickup' ? 'Collection details' : 'Delivery address'}
                                                        </h3>
                                                        <button
                                                            type="button"
                                                            className="text-melagri-primary hover:underline text-sm font-semibold"
                                                            onClick={() => setCurrentStep(1)}
                                                        >
                                                            Edit
                                                        </button>
                                                    </div>
                                                    <p className="text-gray-900 font-semibold">{shippingData.fullName}</p>
                                                    <p className="text-gray-600">{shippingData.phone}</p>
                                                    {shippingMethod === 'pickup' ? (
                                                        <>
                                                            <p className="mt-3 text-gray-900 font-semibold">{PICKUP_STORE.label}</p>
                                                            <p className="text-gray-600 text-sm">{PICKUP_STORE.availabilityNote}</p>
                                                            <p className="text-gray-600 text-sm">{PICKUP_STORE.etaText}</p>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <p className="text-gray-600">{shippingData.address}</p>
                                                            <p className="text-gray-600">{displayTown}, {shippingData.county}</p>
                                                        </>
                                                    )}
                                                </div>

                                                {/* Delivery method */}
                                                <div className="pb-8 border-b">
                                                    <div className="flex items-start justify-between mb-4">
                                                        <h3 className="font-bold text-gray-900">Delivery method</h3>
                                                        <button
                                                            type="button"
                                                            className="text-melagri-primary hover:underline text-sm font-semibold"
                                                            onClick={() => setCurrentStep(1)}
                                                        >
                                                            Edit
                                                        </button>
                                                    </div>
                                                    <p className="text-gray-900 font-semibold">{shippingMethod === 'standard' ? `Delivery — ${deliveryInfo.etaText}` : 'Collect in Machakos'}</p>
                                                </div>

                                                {/* Payment Method */}
                                                <div className="pb-8 border-b">
                                                    <div className="flex items-start justify-between mb-4">
                                                        <h3 className="font-bold text-gray-900">Payment Method</h3>
                                                        <button
                                                            type="button"
                                                            className="text-melagri-primary hover:underline text-sm font-semibold"
                                                            onClick={() => setCurrentStep(2)}
                                                        >
                                                            Edit
                                                        </button>
                                                    </div>
                                                    <p className="text-gray-900 font-semibold">
                                                        {paymentMethodLabel(paymentMethod)}
                                                    </p>
                                                    <p className="text-gray-600 text-sm">
                                                        {paymentMethod === 'mpesa' && 'Paying via M-Pesa Express (Phone)'}
                                                        {paymentMethod === 'manual_mpesa' && 'Paying via Buy Goods (Till)'}
                                                        {paymentMethod === 'cod' && 'Pay on Delivery / Collection'}
                                                    </p>
                                                </div>

                                                {/* Order Items */}
                                                <div>
                                                    <h3 className="font-bold text-gray-900 mb-4">Order Items ({cartItems.length})</h3>
                                                    <div className="space-y-3">
                                                        {cartItems.map(item => (
                                                            <div key={item.selectedVariant ? `${item.id}-${item.selectedVariant.id}` : String(item.id)} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                                                                <div className="flex-1">
                                                                    <p className="font-semibold text-gray-900">{item.name}</p>
                                                                    {item.selectedVariant && (
                                                                        <p className="text-xs text-melagri-primary font-bold uppercase tracking-widest mt-0.5">
                                                                            Size/Weight: {item.selectedVariant.name}
                                                                        </p>
                                                                    )}
                                                                    <p className="text-sm text-gray-500">Quantity: {item.quantity}</p>
                                                                </div>
                                                                <p className="font-bold text-gray-900">KES {(item.price * item.quantity).toLocaleString()}</p>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            </div>

                                            {/* STK Push wait — shown while we're waiting for the callback */}
                                            {stkWait && !paymentFailure && (
                                                <div className="mt-8 bg-emerald-50 border-2 border-emerald-200 rounded-2xl p-6">
                                                    <div className="flex items-start gap-3 mb-4">
                                                        <span className="text-2xl">📱</span>
                                                        <div className="flex-1">
                                                            <p className="font-black text-emerald-900 text-sm uppercase tracking-tight">Sent to your phone</p>
                                                            <p className="text-sm text-emerald-800 mt-1">
                                                                Open the M-Pesa prompt on <span className="font-mono font-bold">{shippingData.phone}</span>, enter your PIN, and confirm.
                                                            </p>
                                                            <p className="text-xs text-emerald-700 mt-2 font-medium">
                                                                Checking… {Math.floor(stkRemaining / 60)}:{String(stkRemaining % 60).padStart(2, '0')} remaining
                                                            </p>
                                                        </div>
                                                    </div>
                                                    <div className="w-full bg-emerald-100 rounded-full h-2 overflow-hidden mb-4">
                                                        <div
                                                            className="bg-emerald-500 h-full transition-all duration-1000"
                                                            style={{ width: `${(stkRemaining / stkWait.totalSec) * 100}%` }}
                                                        />
                                                    </div>
                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                        <button
                                                            type="button"
                                                            onClick={() => stkCancelRef.current?.()}
                                                            className="px-4 py-3 bg-white text-gray-900 border-2 border-gray-200 font-black uppercase text-xs tracking-widest rounded-xl hover:bg-gray-50 transition-all flex items-center justify-center gap-2"
                                                        >
                                                            <span>📵</span> Didn&apos;t get the prompt?
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => stkCancelRef.current?.()}
                                                            className="px-4 py-3 bg-white text-gray-500 border-2 border-gray-100 font-bold uppercase text-xs tracking-widest rounded-xl hover:bg-gray-50 transition-all flex items-center justify-center gap-2"
                                                        >
                                                            <span>✕</span> Cancel & try another way
                                                        </button>
                                                    </div>
                                                    <p className="text-[11px] text-emerald-700 mt-4 text-center font-medium">
                                                        💡 Phone locked or no prompt? Tap &ldquo;Didn&apos;t get the prompt?&rdquo; to switch to {codAvailable ? 'Buy Goods or Cash on Delivery' : 'Buy Goods'}.
                                                    </p>
                                                </div>
                                            )}

                                            {/* Payment failure recovery — shows when an M-Pesa attempt failed on this order */}
                                            {paymentFailure && (
                                                <div className="mt-8 bg-red-50 border-2 border-red-200 rounded-2xl p-6">
                                                    <div className="flex items-start gap-3 mb-4">
                                                        <span className="text-2xl">⚠️</span>
                                                        <div className="flex-1">
                                                            <p className="font-black text-red-900 text-sm uppercase tracking-tight">M-Pesa payment didn&apos;t go through</p>
                                                            <p className="text-sm text-red-700 mt-1">{paymentFailure.message}</p>
                                                            <p className="text-xs text-red-600 mt-2">Your order is saved and your cart is still here. Open the order to pay, or pick another way below.</p>
                                                        </div>
                                                    </div>
                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                        <button
                                                            type="button"
                                                            onClick={handleFailureRetry}
                                                            disabled={isProcessing}
                                                            className="px-4 py-3 bg-melagri-primary text-white font-black uppercase text-xs tracking-widest rounded-xl hover:bg-melagri-secondary transition-all disabled:opacity-60 flex items-center justify-center gap-2"
                                                        >
                                                            <span>↻</span> Retry M-Pesa Prompt
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={handleFailureSwitchToTill}
                                                            disabled={isProcessing}
                                                            className="px-4 py-3 bg-white text-gray-900 border-2 border-gray-200 font-black uppercase text-xs tracking-widest rounded-xl hover:bg-gray-50 transition-all disabled:opacity-60 flex items-center justify-center gap-2"
                                                        >
                                                            <span>📲</span> Pay via Buy Goods (Till)
                                                        </button>
                                                        {CASH_ON_DELIVERY_ENABLED && (
                                                        <button
                                                            type="button"
                                                            onClick={handleFailureSwitchToCod}
                                                            disabled={isProcessing}
                                                            className="px-4 py-3 bg-white text-gray-900 border-2 border-gray-200 font-black uppercase text-xs tracking-widest rounded-xl hover:bg-gray-50 transition-all disabled:opacity-60 flex items-center justify-center gap-2"
                                                        >
                                                            <span>💵</span> Cash on Delivery
                                                        </button>
                                                        )}
                                                        <button
                                                            type="button"
                                                            onClick={handlePayLater}
                                                            disabled={isProcessing}
                                                            className="px-4 py-3 bg-white text-gray-500 border-2 border-gray-100 font-bold uppercase text-xs tracking-widest rounded-xl hover:bg-gray-50 transition-all disabled:opacity-60 flex items-center justify-center gap-2"
                                                        >
                                                            <span>⏱</span> Pay Later
                                                        </button>
                                                    </div>
                                                    <MpesaReceiptClaim
                                                        orderId={paymentFailure.orderId}
                                                        onPaid={() => {
                                                            if (placedOrder && customerCanOpenOrder(placedOrder, getAuth().currentUser?.uid)) {
                                                                rememberOpenableOrder({ ...placedOrder, paymentStatus: 'Paid' } as unknown as Record<string, unknown>);
                                                                clearCart({ status: 'converted', lastOrderId: placedOrder.id });
                                                            }
                                                            setPaymentFailure(null);
                                                            router.push(`/checkout/success?orderId=${paymentFailure.orderId}`);
                                                        }}
                                                    />
                                                </div>
                                            )}

                                            <div className="mt-8 flex gap-4">
                                                <button
                                                    onClick={handlePrevStep}
                                                    disabled={isProcessing}
                                                    type="button"
                                                    className="flex-1 border-2 border-gray-300 text-gray-900 px-6 py-3 rounded-lg font-semibold hover:bg-gray-50 transition-colors disabled:opacity-50"
                                                >
                                                    ← Back
                                                </button>
                                                <button
                                                    onClick={placedOrder && !isProcessing ? handlePayLater : handleSubmit(onSubmit, handleInvalidSubmit)}
                                                    disabled={isProcessing}
                                                    type="button"
                                                    className="flex-1 bg-melagri-primary hover:bg-melagri-secondary text-white px-6 py-3 rounded-lg font-semibold transition-colors disabled:opacity-70 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                                                >
                                                    {isProcessing ? (
                                                        <>
                                                            <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                                            </svg>
                                                            Processing...
                                                        </>
                                                    ) : placedOrder ? (
                                                        'Open saved order'
                                                    ) : (
                                                        paymentMethod === 'mpesa' ? 'Send M-Pesa Prompt' :
                                                            paymentMethod === 'manual_mpesa' ? 'Submit Payment for Verification' :
                                                                'Place Cash-on-Delivery Order'
                                                    )}
                                                </button>
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>

                            {/* Order Summary Sidebar */}
                            <div className="lg:col-span-1">
                                <div className="bg-white rounded-2xl p-6 border border-gray-200 sticky top-[120px] h-fit">
                                    <h3 className="font-bold text-gray-900 mb-6 text-lg">Order Summary</h3>

                                    <div className="space-y-3 mb-6 pb-6 border-b">
                                        {(user?.loyaltyPoints || 0) > 0 && (
                                            <div className="bg-emerald-50 rounded-xl p-4 border border-emerald-100 mb-4">
                                                <div className="flex justify-between items-center mb-2">
                                                    <p className="text-xs font-bold text-emerald-800 uppercase tracking-tight">Available Points: {user?.loyaltyPoints}</p>
                                                    <div className="relative inline-block w-8 h-4 align-middle select-none transition duration-200 ease-in">
                                                        <input
                                                            type="checkbox"
                                                            checked={usePoints}
                                                            onChange={(e) => setUsePoints(e.target.checked)}
                                                            className="toggle-checkbox absolute block w-4 h-4 rounded-full bg-white border-4 appearance-none cursor-pointer"
                                                            style={{ right: usePoints ? '0' : 'auto', borderColor: usePoints ? '#059669' : '#d1d5db' }}
                                                        />
                                                        <label className={`toggle-label block overflow-hidden h-4 rounded-full cursor-pointer ${usePoints ? 'bg-emerald-300' : 'bg-gray-300'}`}></label>
                                                    </div>
                                                </div>
                                                <p className="text-[10px] text-emerald-700 font-medium">
                                                    1 point = KES 1. Redeem up to KES {Math.min(cartTotal, user?.loyaltyPoints || 0).toLocaleString()} on this order.
                                                </p>
                                            </div>
                                        )}

                                        {user && !user.isAnonymous ? (
                                            <label className="mb-4 flex items-start gap-3 rounded-xl border border-gray-100 bg-gray-50 px-3 py-3 text-xs text-gray-700">
                                                <input
                                                    type="checkbox"
                                                    className="mt-0.5 h-4 w-4 accent-emerald-600"
                                                    checked={user.cartRecoveryConsent === true}
                                                    onChange={(event) => {
                                                        void updateProfile({ cartRecoveryConsent: event.target.checked });
                                                    }}
                                                />
                                                <span>
                                                    <span className="font-bold text-gray-900">Cart reminders</span>
                                                    {' '}— allow Mel-Agri to send up to 3 WhatsApp reminders if you leave items (72 hours apart). Not general marketing.
                                                </span>
                                            </label>
                                        ) : null}
                                        {cartItems.map(item => (
                                            <div key={item.selectedVariant ? `${item.id}-${item.selectedVariant.id}` : String(item.id)} className="flex gap-3">
                                                <Image
                                                    src={item.image}
                                                    alt={item.name}
                                                    width={64}
                                                    height={64}
                                                    unoptimized
                                                    className="w-16 h-16 rounded object-cover bg-gray-100"
                                                />
                                                <div className="flex-1">
                                                    <p className="text-sm font-semibold text-gray-900 line-clamp-2">{item.name}</p>
                                                    {item.selectedVariant && (
                                                        <p className="text-[10px] font-bold text-melagri-primary uppercase tracking-tighter mt-1">
                                                            {item.selectedVariant.name}
                                                        </p>
                                                    )}
                                                    <p className="text-xs text-gray-500 mt-1">Qty: {item.quantity}</p>
                                                    <p className="text-sm font-bold text-melagri-primary mt-1">KES {(item.price * item.quantity).toLocaleString()}</p>
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    <div className="mb-4 pb-4 border-b border-gray-100">
                                        <p className="text-xs font-black text-gray-400 uppercase tracking-widest mb-2">Promo Code</p>
                                        {appliedCoupon ? (
                                            <div className="flex items-center justify-between bg-green-50 border border-green-100 rounded-xl px-3 py-2">
                                                <div className="text-xs">
                                                    <span className="font-black text-green-700">{appliedCoupon.code}</span>
                                                    <span className="text-green-600 ml-2">-KES {appliedCoupon.amount.toLocaleString()}</span>
                                                </div>
                                                <button type="button" onClick={handleRemoveCoupon} className="text-gray-400 hover:text-red-500" title="Remove">
                                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="flex gap-2">
                                                <input
                                                    type="text"
                                                    value={couponInput}
                                                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleApplyCoupon(); } }}
                                                    placeholder="Enter code"
                                                    className="flex-1 px-3 py-2 text-sm font-mono uppercase tracking-wider rounded-lg border border-gray-200 focus:border-melagri-primary focus:ring-2 focus:ring-melagri-primary/10 outline-none"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={handleApplyCoupon}
                                                    disabled={couponLoading || !couponInput.trim()}
                                                    className="px-4 py-2 bg-gray-900 text-white text-xs font-bold rounded-lg hover:bg-black transition-all disabled:opacity-50"
                                                >
                                                    {couponLoading ? '...' : 'Apply'}
                                                </button>
                                            </div>
                                        )}
                                    </div>

                                    <div className="space-y-3 text-sm">
                                        <div className="flex justify-between text-gray-600">
                                            <span>Subtotal</span>
                                            <span className="font-semibold">KES {cartTotal.toLocaleString()}</span>
                                        </div>
                                        <div className="flex justify-between text-gray-600">
                                            <span>Shipping</span>
                                            <span className="font-semibold">{shippingCost === 0 ? "FREE" : `KES ${shippingCost.toLocaleString()}`}</span>
                                        </div>
                                        {appliedCoupon && (
                                            <div className="flex justify-between text-green-600 font-semibold">
                                                <span>Promo ({appliedCoupon.code})</span>
                                                <span>- KES {appliedCoupon.amount.toLocaleString()}</span>
                                            </div>
                                        )}
                                        {discountFromPoints > 0 && (
                                            <div className="flex justify-between text-purple-600 font-semibold">
                                                <span>Loyalty Points</span>
                                                <span>- KES {discountFromPoints.toLocaleString()}</span>
                                            </div>
                                        )}
                                        {shippingMethod === 'standard' && (
                                            <div className="flex justify-end -mt-2">
                                                <p className="text-[10px] text-gray-400 italic">{deliveryInfo.reason}</p>
                                            </div>
                                        )}
                                        <div className="flex justify-between text-gray-600 border-t pt-3">
                                            <span>Tax (16% VAT)</span>
                                            <span className="font-semibold">Included</span>
                                        </div>
                                        <div className="pt-3 flex justify-between text-lg font-bold text-melagri-primary border-t border-gray-100">
                                            <span>Total</span>
                                            <span>KES {total.toLocaleString()}</span>
                                        </div>
                                    </div>
                                </div>

                            </div>
                        </div>
                    </div>
                </main>

                {/* Name-capture modal — blocks checkout until phone-only users add their name */}
                {needsName && (
                    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[100] flex items-center justify-center p-4 animate-in fade-in">
                        <div className="bg-white rounded-3xl shadow-2xl max-w-md w-full p-8 relative animate-in slide-in-from-bottom-8">
                            <div className="text-center mb-6">
                                <div className="inline-flex w-14 h-14 bg-melagri-primary/10 text-melagri-primary rounded-2xl items-center justify-center text-2xl mb-3">👋</div>
                                <h2 className="text-xl font-black text-gray-900">One last thing — what should we call you?</h2>
                                <p className="text-sm text-gray-500 mt-2">We&apos;ll use this on your receipt and order updates. Just your name — takes a second.</p>
                            </div>

                            {profileError && (
                                <div className="bg-red-50 border-l-4 border-red-500 p-3 rounded-md mb-4">
                                    <p className="text-sm text-red-700">{profileError}</p>
                                </div>
                            )}

                            <form onSubmit={handleSaveProfileName} className="space-y-5">
                                <div>
                                    <label htmlFor="profile-name" className="block text-xs font-black text-gray-400 uppercase tracking-widest mb-2">Full name</label>
                                    <input
                                        id="profile-name"
                                        type="text"
                                        autoFocus
                                        autoComplete="name"
                                        required
                                        minLength={2}
                                        maxLength={80}
                                        placeholder="e.g. Wanjiku Mwangi"
                                        value={profileName}
                                        onChange={(e) => setProfileName(e.target.value)}
                                        className="w-full px-4 py-3 rounded-xl border border-gray-200 focus:border-melagri-primary focus:ring-2 focus:ring-melagri-primary/20 outline-none text-base font-medium"
                                    />
                                </div>
                                <button
                                    type="submit"
                                    disabled={savingName || profileName.trim().length < 2}
                                    className="w-full py-3.5 bg-melagri-primary text-white rounded-xl font-bold hover:bg-melagri-secondary transition-all disabled:opacity-60 disabled:cursor-not-allowed text-sm"
                                >
                                    {savingName ? 'Saving...' : 'Save & Continue'}
                                </button>
                            </form>

                            <p className="text-xs text-gray-400 text-center mt-4">
                                You&apos;re signed in as <span className="font-mono font-bold">{user?.phone || user?.email}</span>
                            </p>
                        </div>
                    </div>
                )}

                <Footer />
            </div>
        </FormProvider>
    );
}


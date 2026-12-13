import { NextResponse } from 'next/server';
import { isValidMpesaReceipt, normalizeMpesaReceipt } from '@/lib/mpesa';
import { resolveClaimedReceipt } from '@/lib/receipt-claim-server';
import { z } from 'zod';
import * as admin from 'firebase-admin';
import { adminDb } from '@/lib/firebase-admin';
import { requirePermission, requireUser } from '@/lib/auth-server';
import { normalizeKenyanPhone } from '@/lib/account-upgrade';
import { WHATSAPP_STAFF_ORDER } from '@/lib/whatsapp-order';
import { getDeliveryCost, KENYAN_COUNTIES } from '@/lib/delivery';
import { PICKUP_STORE } from '@/lib/pickup';
import { getZonesServer } from '@/lib/delivery-server';
import { applyOrderConfirmationSms, CommunicationTemplates } from '@/lib/communication-templates';
import { withActionUrls, withActionUrlsSync } from '@/lib/order-access';
import { orderPhoneKey } from '@/lib/phone-match';
import { notifyCustomer } from '@/lib/customer-notifications';
import { sendStaffOrderAlert } from '@/lib/staff-order-alert-server';
import { enforceRateLimit } from '@/lib/request-guard';
import { revalidateStorefrontCatalogue } from '@/lib/revalidate-catalogue';
import { normalizeAnalyticsPath } from '@/lib/commerce-ops';
import { isListingPath } from '@/lib/shop-journey';
import { cashOnDeliveryAllowed } from '@/lib/payment-options';
import { findStockShortage, stockAfterOrder } from '@/lib/checkout-stock';

const lineItemSchema = z.object({
    id: z.union([z.string(), z.number()]).transform(String),
    quantity: z.number().int().min(1).max(100),
    variantId: z.string().trim().min(1).max(120).optional(),
});

const createOrderSchema = z.object({
    items: z.array(lineItemSchema).min(1).max(50),
    shipping: z.object({
        fullName: z.string().trim().min(2).max(80),
        email: z.union([z.string().trim().email(), z.literal('')]).optional(),
        phone: z.string().trim()
            .transform(value => value.replace(/[\s()-]/g, ''))
            .pipe(z.string().regex(/^(?:\+254|0)[17]\d{8}$/, 'Use a valid Kenyan phone number')),
        county: z.string().trim().optional(),
        town: z.string().trim().optional(),
        address: z.string().trim().max(500).optional(),
        recipientPhone: z.union([
            z.literal(''),
            z.string().trim()
                .transform(value => value.replace(/[\s()-]/g, ''))
                .pipe(z.string().regex(/^(?:\+254|0)[17]\d{8}$/, 'Use a valid Kenyan phone number for delivery')),
        ]).optional(),
        locationConfirmed: z.boolean().optional(),
        lat: z.number().min(-5).max(6).optional(),
        lng: z.number().min(33).max(43).optional(),
    }),
    shippingMethod: z.enum(['standard', 'pickup']),
    paymentMethod: z.enum(['mpesa', 'manual_mpesa', 'card', 'cod', 'whatsapp']),
    transactionCode: z.string().trim().max(30).optional(),
    couponCode: z.string().trim().max(50).optional(),
    redeemPoints: z.boolean().default(false),
    entryPath: z.string().trim().max(200).optional(),
    salePath: z.string().trim().max(200).optional(),
}).superRefine((value, ctx) => {
    const uniqueLines = new Set<string>();
    for (const item of value.items) {
        const key = `${item.id}:${item.variantId || ''}`;
        if (uniqueLines.has(key)) {
            ctx.addIssue({ code: 'custom', path: ['items'], message: 'Duplicate cart lines are not allowed' });
            break;
        }
        uniqueLines.add(key);
    }

    if (value.shippingMethod === 'standard') {
        if (!value.shipping.county || !KENYAN_COUNTIES.includes(value.shipping.county)) {
            ctx.addIssue({ code: 'custom', path: ['shipping', 'county'], message: 'Select a valid county' });
        }
        if (!value.shipping.town || value.shipping.town.length < 2) {
            ctx.addIssue({ code: 'custom', path: ['shipping', 'town'], message: 'Town is required' });
        }
        if (!value.shipping.address || value.shipping.address.length < 5) {
            ctx.addIssue({ code: 'custom', path: ['shipping', 'address'], message: 'Please provide a valid address' });
        }
    }
});

class OrderCreationError extends Error {
    constructor(message: string, readonly status = 400, readonly code = 'INVALID_ORDER') {
        super(message);
    }
}

function numberOrZero(value: unknown): number {
    const result = Number(value);
    return Number.isFinite(result) ? result : 0;
}

function paymentDetails(method: z.infer<typeof createOrderSchema>['paymentMethod'], transactionCode?: string) {
    switch (method) {
        case 'manual_mpesa':
            return {
                paymentMethod: transactionCode ? `M-Pesa Till (${transactionCode})` : 'M-Pesa Till (Auto-detect)',
                paymentStatus: 'Pending Verification',
                status: 'Pending Payment',
            };
        case 'card':
            return { paymentMethod: 'Card (Paystack)', paymentStatus: 'Unpaid', status: 'Pending Payment' };
        case 'cod':
            return { paymentMethod: 'Cash on Delivery', paymentStatus: 'Unpaid', status: 'Processing' };
        case 'whatsapp':
            return { paymentMethod: 'WhatsApp Order', paymentStatus: 'Pending WhatsApp', status: 'Processing' };
        default:
            return { paymentMethod: 'M-Pesa', paymentStatus: 'Unpaid', status: 'Pending Payment' };
    }
}

export async function POST(request: Request) {
    const limited = enforceRateLimit(request, 'order-create', 10, 10 * 60_000);
    if (limited) return limited;

    const authenticated = await requireUser(request);
    if (!authenticated.ok || !authenticated.uid) {
        return NextResponse.json({ success: false, message: authenticated.message || 'Unauthorized' }, { status: 401 });
    }

    let orderCommitted = false;
    let staffMeta: {
        customerId: string;
        actorId: string;
        actorEmail: string | null;
        clientRequestId: string | null;
        whatsappPhone: string | null;
        lockRef: FirebaseFirestore.DocumentReference | null;
    } | null = null;

    try {
        const body = await request.json().catch(() => null);

        if (body && typeof body === 'object' && (body as { orderChannel?: string }).orderChannel === 'whatsapp') {
            const actor = await requirePermission(request, 'orders.manage');
            if (!actor.ok || !actor.uid) {
                return NextResponse.json({ success: false, message: actor.message || 'Orders access required' }, { status: 403 });
            }
            const customerId = String((body as { customerId?: string }).customerId || '').trim();
            if (!customerId || customerId.length > 128) {
                return NextResponse.json({ success: false, message: 'Choose a customer before creating the order.' }, { status: 400 });
            }
            const customerSnap = await adminDb.collection('users').doc(customerId).get();
            if (!customerSnap.exists) {
                return NextResponse.json({ success: false, message: 'Customer not found.' }, { status: 404 });
            }
            if (customerSnap.data()?.status === 'suspended') {
                return NextResponse.json({ success: false, message: 'This account is suspended.' }, { status: 409 });
            }
            const clientRequestId = String((body as { clientRequestId?: string }).clientRequestId || '').trim();
            if (!/^[A-Za-z0-9_-]{8,80}$/.test(clientRequestId)) {
                return NextResponse.json({ success: false, message: 'Missing order request id.' }, { status: 400 });
            }
            const lockRef = adminDb.collection('staffOrderRequests').doc(clientRequestId);
            try {
                await lockRef.create({
                    status: 'pending',
                    actorId: actor.uid,
                    customerId,
                    createdAt: new Date().toISOString(),
                });
            } catch (lockError: any) {
                const code = lockError?.code;
                const already = code === 6 || code === 'already-exists' || code === 'ALREADY_EXISTS';
                if (!already) throw lockError;
                const lock = await lockRef.get();
                const existingId = String(lock.data()?.orderId || '');
                if (existingId) {
                    const existing = await adminDb.collection('orders').doc(existingId).get();
                    if (existing.exists) {
                        return NextResponse.json({
                            success: true,
                            duplicate: true,
                            order: { id: existing.id, ...existing.data() },
                        });
                    }
                }
                return NextResponse.json({ success: false, message: 'This order is already being created.' }, { status: 409 });
            }
            const rawWhatsapp = String((body as { whatsappPhone?: string }).whatsappPhone || '').trim();
            let whatsappPhone: string | null = null;
            if (rawWhatsapp) {
                try {
                    whatsappPhone = normalizeKenyanPhone(rawWhatsapp);
                } catch {
                    whatsappPhone = null;
                }
            }
            (body as { paymentMethod?: string }).paymentMethod = 'mpesa';
            (body as { redeemPoints?: boolean }).redeemPoints = false;
            delete (body as { couponCode?: string }).couponCode;
            delete (body as { transactionCode?: string }).transactionCode;
            staffMeta = {
                customerId,
                actorId: actor.uid,
                actorEmail: actor.email || null,
                clientRequestId,
                whatsappPhone,
                lockRef,
            };
        }

        const parsed = createOrderSchema.safeParse(body);
        if (!parsed.success) {
            if (staffMeta?.lockRef) await staffMeta.lockRef.delete().catch(() => undefined);
            return NextResponse.json({
                success: false,
                code: 'VALIDATION_ERROR',
                message: parsed.error.issues[0]?.message || 'Please check your order details',
                fields: parsed.error.flatten().fieldErrors,
            }, { status: 400 });
        }

        const input = parsed.data;
        const uid = staffMeta?.customerId || authenticated.uid;
        const normalizedCoupon = input.couponCode?.toUpperCase() || '';
        const zones = await getZonesServer();

        let discountRef: FirebaseFirestore.DocumentReference | null = null;
        if (normalizedCoupon) {
            const discountQuery = await adminDb.collection('discounts')
                .where('code', '==', normalizedCoupon)
                .limit(1)
                .get();
            if (discountQuery.empty) {
                throw new OrderCreationError('This promo code is invalid', 409, 'COUPON_INVALID');
            }
            discountRef = discountQuery.docs[0].ref;

            // Backwards compatibility for usage records created before deterministic IDs.
            const previousUsage = await adminDb.collection('discountUsage')
                .where('userId', '==', uid)
                .where('code', '==', normalizedCoupon)
                .limit(1)
                .get();
            if (!previousUsage.empty) {
                throw new OrderCreationError('You have already used this promo code', 409, 'COUPON_USED');
            }
        }

        const orderRef = adminDb.collection('orders').doc();
        const userRef = adminDb.collection('users').doc(uid);
        const productIds = [...new Set(input.items.map(item => item.id))];
        const productRefs = productIds.map(id => adminDb.collection('products').doc(id));
        const usageRef = discountRef
            ? adminDb.collection('discountUsage').doc(`${uid}_${discountRef.id}`)
            : null;
        const now = new Date();
        const date = now.toISOString();

        const order = await adminDb.runTransaction(async transaction => {
            // Firestore transactions require all reads to complete before any writes.
            const [userSnap, ...productSnaps] = await transaction.getAll(userRef, ...productRefs);
            const discountSnap = discountRef ? await transaction.get(discountRef) : null;
            const usageSnap = usageRef ? await transaction.get(usageRef) : null;

            const products = new Map(productSnaps.map(snapshot => [snapshot.id, snapshot]));
            const orderItems = input.items.map(item => {
                const snapshot = products.get(item.id);
                if (!snapshot?.exists) {
                    throw new OrderCreationError('An item in your cart is no longer available', 409, 'PRODUCT_UNAVAILABLE');
                }

                const product: any = snapshot.data();
                if (product.inStock === false) {
                    throw new OrderCreationError(`${product.name || 'This product'} is out of stock`, 409, 'OUT_OF_STOCK');
                }

                const shortage = findStockShortage(product, input.items.filter(line => line.id === item.id));
                if (shortage?.kind === 'variant_missing') {
                    throw new OrderCreationError(`The selected option for ${product.name || 'this product'} is no longer available`, 409, 'VARIANT_UNAVAILABLE');
                }
                if (shortage?.kind === 'variant') {
                    throw new OrderCreationError(`Only ${shortage.available} unit(s) of ${product.name || 'this product'} (${shortage.variantName}) are available`, 409, 'INSUFFICIENT_STOCK');
                }
                if (shortage?.kind === 'product') {
                    throw new OrderCreationError(`Only ${shortage.available} unit(s) of ${product.name || 'this product'} are available`, 409, 'INSUFFICIENT_STOCK');
                }

                let selectedVariant: any = undefined;
                let unitPrice = numberOrZero(product.price);
                if (item.variantId) {
                    selectedVariant = Array.isArray(product.variants)
                        ? product.variants.find((variant: any) => String(variant.id) === item.variantId)
                        : undefined;
                    if (!selectedVariant) {
                        throw new OrderCreationError(`The selected option for ${product.name || 'this product'} is no longer available`, 409, 'VARIANT_UNAVAILABLE');
                    }
                    unitPrice = selectedVariant.price == null ? unitPrice : numberOrZero(selectedVariant.price);
                }

                if (unitPrice < 0) {
                    throw new OrderCreationError(`${product.name || 'A product'} has an invalid price`, 409, 'INVALID_PRICE');
                }

                return {
                    id: snapshot.id,
                    name: String(product.name || 'Product'),
                    price: unitPrice,
                    quantity: item.quantity,
                    image: product.image || null,
                    ...(selectedVariant ? {
                        selectedVariant: {
                            id: String(selectedVariant.id),
                            name: String(selectedVariant.name || 'Option'),
                            price: unitPrice,
                            stockQuantity: numberOrZero(selectedVariant.stockQuantity ?? selectedVariant.stock),
                            ...(selectedVariant.sku ? { sku: String(selectedVariant.sku) } : {}),
                            ...(selectedVariant.weight != null ? { weight: Number(selectedVariant.weight) } : {}),
                            ...(selectedVariant.image ? { image: String(selectedVariant.image) } : {}),
                        },
                    } : {}),
                };
            });

            const subtotal = Math.round(orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0));
            const shippingInfo = input.shippingMethod === 'pickup'
                ? { cost: 0, zoneName: 'Store Pickup', etaText: 'Ready for collection', etaMinDays: 0, etaMaxDays: 0 }
                : getDeliveryCost(input.shipping.county || '', subtotal, zones);

            const userData: any = userSnap.exists ? userSnap.data() : {};
            const availablePoints = Math.max(0, Math.floor(numberOrZero(userData.loyaltyPoints)));
            const pointsRedeemed = input.redeemPoints ? Math.min(subtotal, availablePoints) : 0;

            let couponDiscount = 0;
            let couponId: string | null = null;
            if (discountSnap && discountRef && usageRef) {
                if (!discountSnap.exists) {
                    throw new OrderCreationError('This promo code is invalid', 409, 'COUPON_INVALID');
                }
                if (usageSnap?.exists) {
                    throw new OrderCreationError('You have already used this promo code', 409, 'COUPON_USED');
                }

                const discount: any = discountSnap.data();
                const expiryMs = discount.expiresAt?.toMillis
                    ? discount.expiresAt.toMillis()
                    : new Date(discount.expiresAt).getTime();
                if (!discount.isActive || (Number.isFinite(expiryMs) && expiryMs < now.getTime())) {
                    throw new OrderCreationError('This promo code has expired or is inactive', 409, 'COUPON_INACTIVE');
                }
                const minimum = Math.max(0, numberOrZero(discount.minOrderValue));
                if (subtotal < minimum) {
                    throw new OrderCreationError(`Minimum order of KES ${minimum.toLocaleString()} required for this code`, 409, 'COUPON_MINIMUM');
                }
                const usedCount = Math.max(0, numberOrZero(discount.usedCount));
                const usageLimit = discount.usageLimit == null ? null : numberOrZero(discount.usageLimit);
                if (usageLimit !== null && usedCount >= usageLimit) {
                    throw new OrderCreationError('This promo code has reached its usage limit', 409, 'COUPON_LIMIT');
                }

                if (discount.type === 'PERCENTAGE') {
                    const percent = Math.min(100, Math.max(0, numberOrZero(discount.value)));
                    couponDiscount = Math.round((subtotal * percent) / 100);
                } else if (discount.type === 'FIXED_AMOUNT') {
                    couponDiscount = Math.min(subtotal, Math.max(0, numberOrZero(discount.value)));
                } else {
                    throw new OrderCreationError('This promo code is misconfigured', 409, 'COUPON_INVALID');
                }
                couponId = discountRef.id;
            }

            const total = Math.max(0, Math.round(subtotal + shippingInfo.cost - pointsRedeemed - couponDiscount));
            if (['mpesa', 'manual_mpesa', 'card'].includes(input.paymentMethod) && total <= 0) {
                throw new OrderCreationError('Choose Cash on Delivery when discounts cover the full order', 409, 'PAYMENT_TOTAL_ZERO');
            }
            if (input.paymentMethod === 'cod' && !cashOnDeliveryAllowed(total)) {
                throw new OrderCreationError('Cash on delivery is not available right now. Please pay with M-Pesa.', 409, 'COD_DISABLED');
            }

            const payment = paymentDetails(input.paymentMethod, input.transactionCode);
            const typedReceipt = input.paymentMethod === 'manual_mpesa' ? normalizeMpesaReceipt(input.transactionCode) : '';
            const claimedReceipt = isValidMpesaReceipt(typedReceipt) ? typedReceipt : '';
            const shipping = input.shippingMethod === 'pickup'
                ? {
                    ...input.shipping,
                    county: PICKUP_STORE.county,
                    town: PICKUP_STORE.town,
                    address: PICKUP_STORE.address,
                    lat: undefined,
                    lng: undefined,
                }
                : {
                    ...input.shipping,
                    county: input.shipping.county || '',
                    town: input.shipping.town || '',
                    address: input.shipping.address || '',
                };
            const shippingAddress = {
                county: shipping.county,
                details: `${shipping.address}, ${shipping.town}`,
                method: input.shippingMethod,
                ...(shipping.lat != null ? { lat: shipping.lat } : {}),
                ...(shipping.lng != null ? { lng: shipping.lng } : {}),
                ...(input.shippingMethod === 'standard' && shipping.recipientPhone ? { recipientPhone: shipping.recipientPhone } : {}),
                ...(input.shippingMethod === 'standard' && shipping.locationConfirmed ? { locationConfirmed: true } : {}),
            };
            const entryPath = normalizeAnalyticsPath(input.entryPath);
            const saleCandidate = normalizeAnalyticsPath(input.salePath);
            const salePath = isListingPath(saleCandidate) ? saleCandidate : null;
            const reservationMinutes = ['mpesa', 'card'].includes(input.paymentMethod) ? 30 : 24 * 60;
            const inventoryCommitted = input.paymentMethod === 'cod';
            const reservationExpiresAt = new Date(now.getTime() + reservationMinutes * 60_000).toISOString();

            const createdOrder = {
                id: orderRef.id,
                userId: uid,
                userName: input.shipping.fullName,
                userEmail: staffMeta
                    ? (userData.email || input.shipping.email || '')
                    : (input.shipping.email || authenticated.email || ''),
                phone: input.shipping.phone,
                phoneKey: orderPhoneKey(input.shipping.phone) || null,
                ...(staffMeta ? {
                    orderChannel: WHATSAPP_STAFF_ORDER.orderChannel,
                    whatsappPhone: staffMeta.whatsappPhone || input.shipping.phone,
                    createdByStaffId: staffMeta.actorId,
                    createdByStaffEmail: staffMeta.actorEmail,
                    clientRequestId: staffMeta.clientRequestId,
                } : {}),
                items: orderItems,
                subtotal,
                shippingCost: shippingInfo.cost,
                shippingMethod: input.shippingMethod,
                shippingZone: shippingInfo.zoneName,
                discountAmount: pointsRedeemed + couponDiscount,
                pointsRedeemed,
                couponDiscount,
                couponCode: normalizedCoupon || null,
                couponId,
                total,
                shippingAddress,
                paymentMethod: staffMeta ? WHATSAPP_STAFF_ORDER.paymentMethod : payment.paymentMethod,
                paymentStatus: staffMeta ? WHATSAPP_STAFF_ORDER.paymentStatus : payment.paymentStatus,
                status: staffMeta ? WHATSAPP_STAFF_ORDER.status : payment.status,
                ...(claimedReceipt ? { claimedMpesaReceipt: claimedReceipt, claimedReceiptBy: uid, claimedReceiptAt: date } : {}),
                notificationPreferences: ['sms'],
                date,
                createdAt: date,
                statusHistory: [{
                    status: staffMeta ? WHATSAPP_STAFF_ORDER.status : payment.status,
                    at: date,
                    by: staffMeta?.actorEmail || 'checkout',
                }],
                stockReservationStatus: inventoryCommitted ? 'committed' : 'active',
                ...(inventoryCommitted ? {} : { stockReservationExpiresAt: reservationExpiresAt }),
                ...(entryPath ? { entryPath } : {}),
                ...(salePath ? { salePath } : {}),
            };

            transaction.set(orderRef, createdOrder);
            const placedTemplate = payment.status === 'Pending Payment'
                ? CommunicationTemplates.getAwaitingPayment(withActionUrlsSync({ ...createdOrder, id: orderRef.id } as any))
                : CommunicationTemplates.getOrderConfirmation(withActionUrlsSync({ ...createdOrder, id: orderRef.id } as any));
            transaction.set(adminDb.collection('notifications').doc(), {
                userId: uid,
                message: placedTemplate.smsBody,
                date,
                read: false,
                type: 'order',
                orderId: orderRef.id,
            });

            for (const productId of productIds) {
                const snapshot = products.get(productId)!;
                const product: any = snapshot.data();
                const { previousStock, nextStock, totalQuantity: quantity, variants, inStock } =
                    stockAfterOrder(product, input.items.filter(item => item.id === productId));

                transaction.update(snapshot.ref, {
                    stockQuantity: nextStock,
                    inStock,
                    ...(variants ? { variants } : {}),
                });
                transaction.set(adminDb.collection('inventory_history').doc(), {
                    productId,
                    productName: String(product.name || 'Product'),
                    previousStock,
                    newStock: nextStock,
                    change: -quantity,
                    updatedBy: staffMeta ? 'Staff (WhatsApp order)' : 'System (Secure Checkout)',
                    updatedAt: date,
                    orderId: orderRef.id,
                });
            }

            if (discountRef && usageRef) {
                transaction.update(discountRef, { usedCount: admin.firestore.FieldValue.increment(1) });
                transaction.create(usageRef, {
                    userId: uid,
                    discountId: discountRef.id,
                    code: normalizedCoupon,
                    orderId: orderRef.id,
                    amount: couponDiscount,
                    usedAt: date,
                });
            }

            const existingAddresses = Array.isArray(userData.savedAddresses) ? userData.savedAddresses : [];
            const shouldSaveAddress = input.shippingMethod === 'standard';
            const addressKey = `${shipping.county.toLowerCase()}|${shippingAddress.details.toLowerCase()}`;
            const addressExists = existingAddresses.some((address: any) =>
                `${String(address.county || '').toLowerCase()}|${String(address.details || '').toLowerCase()}` === addressKey
            );
            const savedAddresses = (!shouldSaveAddress || addressExists) ? existingAddresses : [...existingAddresses, {
                id: `addr_${orderRef.id}`,
                label: existingAddresses.length === 0 ? 'Default' : `Address ${existingAddresses.length + 1}`,
                county: shipping.county,
                city: shipping.town,
                details: shippingAddress.details,
                ...(shipping.lat != null ? { lat: shipping.lat } : {}),
                ...(shipping.lng != null ? { lng: shipping.lng } : {}),
                isPrimary: existingAddresses.length === 0,
                savedAt: date,
            }];
            if (staffMeta?.lockRef) {
                transaction.set(staffMeta.lockRef, {
                    status: 'created',
                    orderId: orderRef.id,
                    customerId: uid,
                    updatedAt: date,
                }, { merge: true });
            }

            transaction.set(userRef, {
                name: userData.name || input.shipping.fullName,
                email: staffMeta
                    ? (userData.email || input.shipping.email || '')
                    : (userData.email || input.shipping.email || authenticated.email || ''),
                phone: staffMeta && userData.phone ? userData.phone : input.shipping.phone,
                ...(input.shippingMethod === 'standard' ? {
                    address: shipping.address,
                    city: shipping.town,
                    county: shipping.county,
                } : {}),
                role: userData.role || 'user',
                loyaltyPoints: availablePoints - pointsRedeemed,
                savedAddresses,
                preferredPaymentMethod: input.paymentMethod,
                lastOrderAt: date,
                updatedAt: date,
                ...(!userSnap.exists ? { createdAt: date } : {}),
            }, { merge: true });

            return createdOrder;
        });
        orderCommitted = true;

        if (staffMeta) {
            try {
                await adminDb.collection('adminAuditLog').add({
                    action: 'whatsapp_order_created',
                    actorId: staffMeta.actorId,
                    actorEmail: staffMeta.actorEmail,
                    targetId: order.id,
                    after: {
                        userId: order.userId,
                        total: order.total,
                        phone: order.phone,
                        orderChannel: WHATSAPP_STAFF_ORDER.orderChannel,
                    },
                    createdAt: order.date,
                });
            } catch (auditError) {
                console.warn('WhatsApp order audit failed (non-fatal):', auditError);
            }
        }

        // The customer typed their M-Pesa code at checkout: confirm it now if
        // Safaricom already told us about that payment, or start checking it.
        const checkoutReceipt = String((order as { claimedMpesaReceipt?: string }).claimedMpesaReceipt || '');
        if (checkoutReceipt) {
            try {
                const result = await resolveClaimedReceipt({
                    orderId: order.id,
                    order,
                    receipt: checkoutReceipt,
                    actorId: order.userId || null,
                    recordedBy: 'Customer checkout code',
                    resolvedVia: 'CHECKOUT_RECEIPT_CODE',
                });
                if (result.outcome === 'paid') {
                    Object.assign(order, { paymentStatus: 'Paid', status: 'Processing', mpesaReceiptNumber: checkoutReceipt });
                }
            } catch (claimError) {
                console.warn('Checkout M-Pesa code check failed (non-fatal):', claimError);
            }
        }

        if (!staffMeta) {
            try {
                const awaitingPayment = order.status === 'Pending Payment';
                const linked = await withActionUrls(order as any);
                const confirmation = awaitingPayment
                    ? CommunicationTemplates.getAwaitingPayment(linked)
                    : CommunicationTemplates.getOrderConfirmation(linked);
                let template: string | undefined;
                if (!awaitingPayment) {
                    try {
                        const settingsSnap = await adminDb.collection('settings').doc('notifications').get();
                        template = settingsSnap.data()?.orderConfirmationTemplate;
                    } catch (settingsError) {
                        console.warn('Order confirmation template unavailable:', settingsError);
                    }
                }
                const confirmationSms = awaitingPayment ? confirmation.smsBody : applyOrderConfirmationSms(linked, template);
                await notifyCustomer({
                    userId: order.userId,
                    phone: order.phone,
                    message: confirmationSms,
                    orderId: order.id,
                    skipDashboard: true,
                });
            } catch (notificationError) {
                console.warn('Order confirmation notification failed (non-fatal):', notificationError);
            }
        }

        await sendStaffOrderAlert(order.id, order);

        revalidateStorefrontCatalogue();
        return NextResponse.json({ success: true, order }, { status: 201 });
    } catch (error: any) {
        if (!orderCommitted && staffMeta?.lockRef) await staffMeta.lockRef.delete().catch(() => undefined);
        const known = error instanceof OrderCreationError;
        console.error('Secure order creation failed:', error);
        return NextResponse.json({
            success: false,
            code: known ? error.code : 'ORDER_CREATE_FAILED',
            message: known ? error.message : 'We could not place your order. Please try again.',
        }, { status: known ? error.status : 500 });
    }
}

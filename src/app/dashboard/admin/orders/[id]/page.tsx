"use client";
import { useOrders } from "@/context/OrderContext";
import { useAuth } from "@/context/AuthContext";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { toast } from "react-hot-toast";
import { skipImageOptimizer } from "@/lib/product-image";
import { getAuth } from "firebase/auth";
import { doc, getDoc } from "firebase/firestore";
import { db } from "@/lib/firebase";
import {
    fulfillmentStepsFor,
    isPickupOrder,
    nextFulfillmentStatus,
    PICKUP_STORE,
    staffFulfillmentLabel,
    staffStepLabel,
} from "@/lib/pickup";
import { hasAdminPermission } from "@/lib/admin-permissions";
import { mpesaControlVisibility, paymentPromptAccess, stkRetryBody } from "@/lib/whatsapp-order";
import { canRecordWhatWentOut, dispatchLineLabel, lineBalances, nairobiPlacedLabel, orderTimeline, outstandingQuantity, partialBlocksCompletion, partSent } from "@/lib/order-admin";
import { googleMapsLink } from '@/lib/maps-link';

async function authedFetch(url: string, body: any) {
    const token = await getAuth().currentUser?.getIdToken();
    return fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
    });
}

export default function AdminOrderDetailsPage() {
    const { orders, updateOrderPaymentStatus, updateReturnStatus } = useOrders();
    const { user } = useAuth();
    const params = useParams();
    const router = useRouter();
    const canPrompt = paymentPromptAccess(user?.role, user?.adminPermissions).canPrompt;
    const canRecordPayment = hasAdminPermission(user?.role, user?.adminPermissions, 'payments.manage');
    const [order, setOrder] = useState<any>(null);
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const [isDispatchModalOpen, setIsDispatchModalOpen] = useState(false);
    const [isVerifyModalOpen, setIsVerifyModalOpen] = useState(false);
    const [isReverseModalOpen, setIsReverseModalOpen] = useState(false);
    const [isReminderModalOpen, setIsReminderModalOpen] = useState(false);
    const [reminderChannels, setReminderChannels] = useState<{ sms: boolean; email: boolean }>({ sms: true, email: false });
    const [promptPhone, setPromptPhone] = useState('');
    const [promptFeedback, setPromptFeedback] = useState<{ stkOk: boolean; stkMessage: string; smsMessage: string; smsOk: boolean } | null>(null);
    const seenOrderId = useRef('');
    const autoPrompted = useRef(false);
    const [verifyCode, setVerifyCode] = useState('');
    const [reverseRemarks, setReverseRemarks] = useState('');
    const [mpesaActionLoading, setMpesaActionLoading] = useState<string | null>(null);
    const [returnActionLoading, setReturnActionLoading] = useState<string | null>(null);
    const [returnReviewNote, setReturnReviewNote] = useState('');
    const [trackingInfo, setTrackingInfo] = useState({ carrier: '', trackingNumber: '' });
    const [staffNote, setStaffNote] = useState('');
    const [partialQty, setPartialQty] = useState<Record<string, string>>({});
    const [paymentRecord, setPaymentRecord] = useState({
        amount: 0,
        reference: '',
        date: new Date().toISOString().split('T')[0],
        method: 'Cash'
    });

    // The live order feed only holds the 500 newest orders. Older ones (often archived)
    // are read directly so they can still be opened, viewed and restored.
    const [fetchedOrder, setFetchedOrder] = useState<any>(null);
    const fetchedOrderFor = useRef<string | null>(null);
    useEffect(() => {
        const id = typeof params.id === 'string' ? params.id : null;
        if (!id || orders.some(o => o.id === id) || fetchedOrderFor.current === id) return;
        fetchedOrderFor.current = id;
        getDoc(doc(db, 'orders', id))
            .then((snap) => { if (snap.exists()) setFetchedOrder({ id: snap.id, ...snap.data() }); })
            .catch((error) => console.warn('Could not load order directly:', error));
    }, [params.id, orders]);

    useEffect(() => {
        if (params.id) {
            const foundOrder = orders.find(o => o.id === params.id) || (fetchedOrder?.id === params.id ? fetchedOrder : null);
            if (foundOrder) {
                setOrder(foundOrder);
                setPaymentRecord(prev => ({ ...prev, amount: foundOrder.total }));
                if (seenOrderId.current !== foundOrder.id) {
                    seenOrderId.current = foundOrder.id;
                    setPromptPhone(foundOrder.phone || '');
                    setPromptFeedback(null);
                    setStaffNote(foundOrder.internalNotes || '');
                    setPartialQty({});
                }
            }
        }
    }, [params.id, orders, fetchedOrder]);

    const handleRecordPayment = async () => {
        if (!canRecordPayment) {
            toast.error("Your staff profile cannot record payments. Ask a super-admin for payments access.");
            return;
        }
        const reference = paymentRecord.reference.trim();
        if (reference.length < 3) {
            toast.error("Please enter a payment reference (e.g. Receipt # or Name)");
            return;
        }
        const amount = Number(paymentRecord.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            toast.error("Enter a valid settlement amount greater than zero.");
            return;
        }
        try {
            // HTML date inputs are YYYY-MM-DD; API also accepts full ISO datetimes.
            const date = /^\d{4}-\d{2}-\d{2}$/.test(paymentRecord.date)
                ? `${paymentRecord.date}T12:00:00.000Z`
                : paymentRecord.date;
            await updateOrderPaymentStatus(order.id, 'Paid', {
                ...paymentRecord,
                amount,
                reference,
                date,
            });
            toast.success("Payment recorded successfully");
            setIsPaymentModalOpen(false);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to record payment");
        }
    };

    const sendPaymentPrompt = async (phoneRaw?: string) => {
        if (!order || !canPrompt) return;
        let body: { orderId: string; phoneNumber: string };
        try {
            body = stkRetryBody(order.id, phoneRaw || promptPhone || order.phone || '');
        } catch {
            toast.error('Enter a valid Kenyan phone number (e.g. 0712 345 678).');
            return;
        }
        setMpesaActionLoading('prompt');
        const notice = toast.loading('Sending M-Pesa prompt...');
        let stkOk = false;
        let stkMessage = '';
        try {
            const res = await authedFetch('/api/payment/mpesa/retry', body);
            const data = await res.json();
            stkOk = Boolean(data.success);
            stkMessage = data.message || (stkOk ? 'Check the phone and enter the M-Pesa PIN' : 'M-Pesa prompt failed');
            if (res.status === 409) {
                toast.error(data.message || 'Already paid', { id: notice });
                setPromptFeedback({ stkOk: false, stkMessage: data.message || 'Already paid', smsMessage: '', smsOk: false });
                setMpesaActionLoading(null);
                return;
            }
        } catch (error: any) {
            stkMessage = error?.message || 'M-Pesa prompt failed';
        }

        let sms: any = null;
        let smsMessage = '';
        let smsOk = false;
        try {
            const res = await authedFetch('/api/admin/orders/payment-sms', {
                orderId: order.id,
                phoneNumber: body.phoneNumber,
            });
            sms = await res.json();
            smsOk = Boolean(sms.success);
            smsMessage = sms.message || (smsOk ? 'Pay link sent by SMS' : 'Pay-link SMS failed');
            if (res.status === 409) {
                toast.error(sms.message || 'Already paid', { id: notice });
                setMpesaActionLoading(null);
                return;
            }
        } catch (error: any) {
            smsMessage = error?.message || 'Pay-link SMS could not be sent';
        }

        setPromptFeedback({ stkOk, stkMessage, smsMessage, smsOk });
        if (stkOk && smsOk) {
            toast.success('Check the phone and enter the M-Pesa PIN. Pay link sent by SMS.', { id: notice, duration: 6000 });
        } else if (stkOk) {
            toast.success(`Check the phone and enter the M-Pesa PIN. ${smsMessage || 'Pay-link SMS failed.'}`, { id: notice, duration: 7000 });
        } else {
            toast.error(`${stkMessage || 'M-Pesa prompt failed'}${smsMessage ? ` ${smsMessage}` : ''}`, { id: notice, duration: 7000 });
        }
        setMpesaActionLoading(null);
    };

    const handleRetrySTK = async () => {
        await sendPaymentPrompt();
    };

    const sendPromptRef = useRef(sendPaymentPrompt);
    sendPromptRef.current = sendPaymentPrompt;
    useEffect(() => {
        if (!order?.id || autoPrompted.current) return;
        if (typeof window === 'undefined') return;
        if (new URLSearchParams(window.location.search).get('prompt') !== '1') return;
        if (order.paymentStatus === 'Paid' || order.paymentStatus === 'Refunded') return;
        const key = `wa-prompted:${order.id}`;
        if (sessionStorage.getItem(key)) {
            autoPrompted.current = true;
            return;
        }
        sessionStorage.setItem(key, '1');
        autoPrompted.current = true;
        void sendPromptRef.current(order.phone || '');
    }, [order?.id, order?.paymentStatus, order?.phone]);

    const openVerifyModal = () => {
        if (!order) return;
        const codeFromOrder = order.claimedMpesaReceipt || (order.paymentMethod || '').match(/\(([A-Za-z0-9]{8,12})\)/)?.[1] || '';
        setVerifyCode(String(codeFromOrder).toUpperCase());
        setIsVerifyModalOpen(true);
    };

    const verifyOpened = useRef(false);
    useEffect(() => {
        if (!order?.id || verifyOpened.current || !canRecordPayment) return;
        if (typeof window === 'undefined') return;
        if (new URLSearchParams(window.location.search).get('verify') !== '1') return;
        verifyOpened.current = true;
        if (order.paymentStatus === 'Paid' || order.paymentStatus === 'Refunded') return;
        openVerifyModal();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [order?.id, order?.paymentStatus, canRecordPayment]);

    const handleQueryStatus = async () => {
        if (!order) return;
        setMpesaActionLoading('query');
        const t = toast.loading("Querying Safaricom for status...");
        try {
            const res = await authedFetch('/api/payment/mpesa/query', { orderId: order.id });
            const data = await res.json();
            if (data.paid) {
                toast.success("Payment confirmed!", { id: t });
            } else if (data.success) {
                toast(`Status: ${data.paymentStatus} — ${data.message}`, { id: t, duration: 5000 });
            } else {
                toast.error(data.message || "Query failed", { id: t });
            }
        } catch (e: any) {
            toast.error(e?.message || "Query failed", { id: t });
        } finally {
            setMpesaActionLoading(null);
        }
    };

    const handleVerifyManual = async (action: 'approve' | 'reject' | 'auto-verify') => {
        if (!order) return;
        if ((action === 'approve' || action === 'auto-verify') && !verifyCode.trim()) {
            toast.error("Enter the M-Pesa transaction code");
            return;
        }
        setMpesaActionLoading('verify');
        const t = toast.loading(
            action === 'approve' ? "Verifying..." :
            action === 'auto-verify' ? "Querying Safaricom..." :
            "Rejecting..."
        );
        try {
            const res = await authedFetch('/api/payment/mpesa/verify-manual', {
                orderId: order.id,
                transactionCode: verifyCode.trim().toUpperCase(),
                action,
            });
            const data = await res.json();
            if (data.success) {
                toast.success(data.message, { id: t, duration: action === 'auto-verify' ? 7000 : 4000 });
                setIsVerifyModalOpen(false);
                setVerifyCode('');
            } else if (data.configurationRequired) {
                toast.error(data.message, { id: t, duration: 8000 });
            } else {
                toast.error(data.message || "Verification failed", { id: t });
            }
        } catch (e: any) {
            toast.error(e?.message || "Verification failed", { id: t });
        } finally {
            setMpesaActionLoading(null);
        }
    };

    const handleSendReminder = async () => {
        if (!order) return;
        const channels = (Object.keys(reminderChannels) as Array<keyof typeof reminderChannels>).filter(c => reminderChannels[c]);
        if (channels.length === 0) {
            toast.error("Select at least one channel");
            return;
        }
        setMpesaActionLoading('reminder');
        const t = toast.loading("Sending reminder...");
        try {
            const res = await authedFetch('/api/admin/orders/send-payment-reminder', {
                orderId: order.id,
                channels,
            });
            const data = await res.json();
            if (data.success) {
                toast.success(data.message, { id: t, duration: 5000 });
                setIsReminderModalOpen(false);
            } else {
                const reasons = data.results
                    ? Object.entries(data.results).map(([c, r]: any) => `${c}: ${r.reason || 'failed'}`).join(' • ')
                    : '';
                toast.error(`${data.message || 'Reminder failed'}${reasons ? ` — ${reasons}` : ''}`, { id: t, duration: 7000 });
            }
        } catch (e: any) {
            toast.error(e?.message || 'Reminder failed', { id: t });
        } finally {
            setMpesaActionLoading(null);
        }
    };

    const handleResendStaffAlert = async () => {
        if (!order || !canPrompt) return;
        setMpesaActionLoading('staff-alert');
        const t = toast.loading('Sending staff alert...');
        try {
            const res = await authedFetch('/api/admin/orders/staff-alert', { orderId: order.id });
            const data = await res.json();
            if (data.success) toast.success(data.message, { id: t });
            else toast.error(data.message || 'Staff alert failed', { id: t, duration: 7000 });
        } catch (e: any) {
            toast.error(e?.message || 'Staff alert failed', { id: t });
        } finally {
            setMpesaActionLoading(null);
        }
    };

    const handleResendPaymentSms = async () => {
        if (!order) return;
        setMpesaActionLoading('resend-sms');
        const t = toast.loading('Sending payment SMS...');
        try {
            const res = await authedFetch('/api/admin/orders/resend-payment-sms', { orderId: order.id });
            const data = await res.json();
            if (data.success) toast.success(data.message, { id: t });
            else toast.error(data.message || 'SMS failed', { id: t, duration: 7000 });
        } catch (e: any) {
            toast.error(e?.message || 'SMS failed', { id: t });
        } finally {
            setMpesaActionLoading(null);
        }
    };

    const handleReverse = async () => {
        if (!order) return;
        // Confirmation already happens in the styled modal that opens this handler — no native confirm needed.
        setMpesaActionLoading('reverse');
        const t = toast.loading("Initiating reversal with Safaricom...");
        try {
            const res = await authedFetch('/api/payment/mpesa/reverse', {
                orderId: order.id,
                remarks: reverseRemarks || undefined,
            });
            const data = await res.json();
            if (data.success) {
                toast.success(data.message, { id: t, duration: 6000 });
                setIsReverseModalOpen(false);
                setReverseRemarks('');
            } else if (data.configurationRequired) {
                toast.error("Reversal not configured. See README_ENV.md for setup.", { id: t, duration: 8000 });
            } else {
                toast.error(data.message || "Reversal failed", { id: t });
            }
        } catch (e: any) {
            toast.error(e?.message || "Reversal failed", { id: t });
        } finally {
            setMpesaActionLoading(null);
        }
    };

    const postJson = async (url: string, body: Record<string, unknown>) => {
        const res = await authedFetch(url, body);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.success === false) throw new Error(data.message || 'Could not update the order');
        return data;
    };

    const moveFulfillment = async (status: string, tracking?: { carrier: string; trackingNumber: string }) => {
        if (!order) return;
        await postJson('/api/admin/fulfillment', {
            action: 'status',
            orderId: order.id,
            status,
            ...(tracking ? { tracking } : {}),
        });
        setOrder({ ...order, status, ...(tracking ? { tracking } : {}) });
    };

    const handleDispatch = async () => {
        if (!order) return;
        const pickup = isPickupOrder(order);
        const next = nextFulfillmentStatus(order) || (pickup ? 'Ready for Collection' : 'Shipped');

        if (!pickup && next === 'Shipped') {
            if (!trackingInfo.carrier || !trackingInfo.trackingNumber) {
                toast.error("Please enter carrier and tracking number.");
                return;
            }
        }

        const t = toast.loading(pickup ? 'Marking ready for collection…' : 'Marking as shipped…');
        try {
            await moveFulfillment(
                next,
                !pickup && next === 'Shipped'
                    ? { carrier: trackingInfo.carrier, trackingNumber: trackingInfo.trackingNumber }
                    : undefined,
            );
            setIsDispatchModalOpen(false);
            toast.success(pickup ? 'Ready for Machakos collection' : 'Order marked as shipped', { id: t });
        } catch (err: any) {
            toast.error(err?.message || 'Could not update order', { id: t });
        }
    };

    const handleFinish = async (status: 'Collected' | 'Delivered') => {
        if (!order) return;
        const t = toast.loading(status === 'Collected' ? 'Confirming collection…' : 'Confirming delivery…');
        try {
            await moveFulfillment(status);
            toast.success(status === 'Collected' ? 'Order collected' : 'Order delivered', { id: t });
        } catch (err: any) {
            toast.error(err?.message || 'Could not update order', { id: t });
        }
    };

    const handleStartPacking = async () => {
        if (!order) return;
        const t = toast.loading('Starting packing…');
        try {
            await postJson('/api/admin/orders', { action: 'start_processing', orderId: order.id });
            setOrder({ ...order, status: 'Processing' });
            toast.success('Packing started', { id: t });
        } catch (err: any) {
            toast.error(err?.message || 'Could not start packing', { id: t });
        }
    };

    const handleCancelOrder = async () => {
        if (!order) return;
        if (!window.confirm('Cancel this unpaid order? Reserved stock goes back on the shelf.')) return;
        const t = toast.loading('Cancelling order…');
        try {
            await postJson('/api/orders/cancel', { orderId: order.id });
            setOrder({ ...order, status: 'Cancelled' });
            toast.success('Order cancelled', { id: t });
        } catch (err: any) {
            toast.error(err?.message || 'Could not cancel order', { id: t });
        }
    };

    const handleToggleArchive = async () => {
        if (!order) return;
        const archive = !order.archived;
        const t = toast.loading(archive ? 'Archiving order…' : 'Restoring order…');
        try {
            await postJson('/api/admin/orders', { action: archive ? 'archive' : 'unarchive', orderId: order.id });
            setOrder({ ...order, archived: archive, archivedAt: archive ? new Date().toISOString() : null });
            toast.success(archive ? 'Order archived. It is hidden from the order list but nothing was deleted.' : 'Order restored to the order list', { id: t });
        } catch (err: any) {
            toast.error(err?.message || 'Could not update the order', { id: t });
        }
    };

    if (!order) {
        return <div className="p-8 text-center text-gray-500">Loading order details...</div>;
    }

    const pickup = isPickupOrder(order);
    const steps = [...fulfillmentStepsFor(order)];
    const currentStepIndex = Math.max(0, steps.indexOf(order.status));
    const isCancelled = order.status === 'Cancelled';
    const blocked = partialBlocksCompletion(order);
    const canCancel = order.paymentStatus !== 'Paid' && ['Pending Payment', 'Processing'].includes(order.status);
    const canStartPacking = order.paymentStatus === 'Paid' && order.status === 'Pending Payment';
    const balances = lineBalances(order);
    const timeline = orderTimeline(order);

    return (
        <div className="relative space-y-6 pb-28 md:pb-20">
            <button onClick={() => router.back()} className="text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-melagri-primary flex items-center gap-2 mb-8 transition-colors">
                <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M15 19l-7-7 7-7"></path></svg>
                Back to Pulse
            </button>

            {order.paymentStatus === 'Pending Verification' && (
                <div className="flex flex-col gap-4 rounded-3xl border border-amber-200 bg-amber-50 p-5 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <p className="text-sm font-black text-amber-900">Payment waiting for verification</p>
                        <p className="mt-1 text-xs text-amber-800">
                            {order.claimedMpesaReceipt
                                ? <>Customer sent M-Pesa code <span className="font-mono font-black">{order.claimedMpesaReceipt}</span> for KES {Number(order.total || 0).toLocaleString()}. Check it against the till SMS or statement, then approve.</>
                                : <>No M-Pesa code on this order yet. Find the payment for KES {Number(order.total || 0).toLocaleString()} on the till statement and enter its code.</>}
                        </p>
                        {order.paymentVerificationWarning ? (
                            <p className="mt-1 text-xs font-bold text-red-700">{order.paymentVerificationWarning}</p>
                        ) : null}
                    </div>
                    {canRecordPayment ? (
                        <button
                            type="button"
                            onClick={openVerifyModal}
                            className="min-h-11 shrink-0 rounded-2xl bg-amber-500 px-6 py-3 text-[10px] font-black uppercase tracking-widest text-white shadow-lg shadow-amber-500/20 hover:bg-amber-600 active:scale-95"
                        >
                            ✓ Verify payment
                        </button>
                    ) : (
                        <p className="text-[10px] font-bold uppercase tracking-widest text-amber-800">Ask an admin with payment access to verify</p>
                    )}
                </div>
            )}

            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-end gap-6 mb-12">
                <div>
                    <div className="flex items-center gap-3 mb-2">
                        <span className="px-2 py-0.5 bg-gray-100 text-[10px] font-black text-gray-500 rounded-md uppercase tracking-widest border border-gray-200">Order ID</span>
                        <h1 className="text-3xl font-black text-gray-900 tracking-tighter uppercase">#{order.id.slice(0, 8)}</h1>
                        {order.archived ? (
                            <span className="px-2 py-0.5 bg-gray-900 text-[10px] font-black text-white rounded-md uppercase tracking-widest">Archived</span>
                        ) : null}
                        {order.orderChannel === 'whatsapp' ? (
                            <span className="px-2 py-0.5 bg-green-50 text-[10px] font-black text-green-700 rounded-md uppercase tracking-widest border border-green-200">WhatsApp</span>
                        ) : null}
                    </div>
                    <p className="text-gray-400 text-xs font-bold uppercase tracking-widest">Placed {nairobiPlacedLabel(order.date)} Nairobi</p>
                    {order.staffOrderAlert?.ok ? (
                        <p className="mt-2 text-[10px] font-bold uppercase tracking-widest text-green-700">Staff alert sent</p>
                    ) : canPrompt ? (
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                            <p className="text-[10px] font-bold uppercase tracking-widest text-amber-700">{order.staffOrderAlert?.reason || 'Staff alert was not sent'}</p>
                            <button
                                type="button"
                                onClick={handleResendStaffAlert}
                                disabled={mpesaActionLoading === 'staff-alert'}
                                className="text-[10px] font-black uppercase tracking-widest text-melagri-primary underline disabled:opacity-60"
                            >
                                {mpesaActionLoading === 'staff-alert' ? 'Sending…' : 'Resend staff alert'}
                            </button>
                        </div>
                    ) : null}
                </div>
                <div className="flex flex-wrap gap-3">
                    <Link
                        href={`/orders/${order.id}/receipt`}
                        target="_blank"
                        className="px-6 py-3 bg-white border border-gray-200 text-gray-900 rounded-xl hover:bg-gray-50 text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 flex items-center gap-2 shadow-sm"
                    >
                        <span>🖨️</span> Receipt
                    </Link>
                    <Link
                        href={`/orders/${order.id}/invoice`}
                        target="_blank"
                        className="px-6 py-3 bg-gray-900 text-white rounded-xl hover:bg-black text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 flex items-center gap-2 shadow-lg shadow-gray-900/10"
                    >
                        <span>📄</span> Invoice
                    </Link>
                    <Link
                        href={`/orders/${order.id}/delivery-note`}
                        target="_blank"
                        className="px-6 py-3 bg-white border border-gray-200 text-gray-900 rounded-xl hover:bg-gray-50 text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 flex items-center gap-2 shadow-sm"
                    >
                        <span>{pickup ? '🏪' : '🚚'}</span> {pickup ? 'Collection Slip' : 'Delivery Note'}
                    </Link>
                    <button
                        type="button"
                        onClick={handleToggleArchive}
                        className="px-6 py-3 bg-white border border-gray-200 text-gray-900 rounded-xl hover:bg-gray-50 text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 flex items-center gap-2 shadow-sm"
                    >
                        <span>🗄️</span> {order.archived ? 'Restore order' : 'Archive order'}
                    </button>
                </div>
            </div>

            <div className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 p-3 shadow-[0_-8px_30px_rgba(15,23,42,.12)] backdrop-blur md:hidden">
                <div className="mx-auto flex max-w-lg items-center gap-2">
                    <Link href={`tel:${order.phone || ''}`} aria-disabled={!order.phone} className={`flex min-h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-gray-200 text-lg ${order.phone ? 'text-gray-700' : 'pointer-events-none opacity-40'}`} aria-label="Call customer">☎</Link>
                    {canStartPacking && (
                        <button type="button" onClick={handleStartPacking} className="min-h-12 flex-1 rounded-xl bg-green-700 px-4 text-sm font-black text-white">
                            Start packing
                        </button>
                    )}
                    {order.status === 'Processing' && !blocked && (
                        <button type="button" onClick={() => setIsDispatchModalOpen(true)} className="min-h-12 flex-1 rounded-xl bg-green-700 px-4 text-sm font-black text-white">
                            {pickup ? 'Ready for collection' : 'Dispatch order'}
                        </button>
                    )}
                    {!blocked && (order.status === 'Ready for Collection' || (pickup && order.status === 'Shipped')) && (
                        <button
                            type="button"
                            onClick={() => {
                                if (!window.confirm('Confirm the customer collected this order?')) return;
                                void handleFinish('Collected');
                            }}
                            className="min-h-12 flex-1 rounded-xl bg-green-700 px-4 text-sm font-black text-white"
                        >
                            Confirm collected
                        </button>
                    )}
                    {!pickup && !blocked && order.status === 'Shipped' && (
                        <button
                            type="button"
                            onClick={() => {
                                if (!window.confirm('Confirm this order was delivered?')) return;
                                void handleFinish('Delivered');
                            }}
                            className="min-h-12 flex-1 rounded-xl bg-green-700 px-4 text-sm font-black text-white"
                        >
                            Confirm delivered
                        </button>
                    )}
                    {canCancel && (
                        <button type="button" onClick={handleCancelOrder} className="min-h-12 flex-1 rounded-xl border border-red-200 px-4 text-sm font-black text-red-700">
                            Cancel order
                        </button>
                    )}
                    {(order.status === 'Pending Payment' || order.paymentStatus !== 'Paid') && (
                        <button type="button" onClick={() => setIsReminderModalOpen(true)} className="min-h-12 flex-1 rounded-xl bg-amber-600 px-4 text-sm font-black text-white">
                            Payment reminder
                        </button>
                    )}
                    {(order.status === 'Delivered' || order.status === 'Collected') && order.paymentStatus === 'Paid' && (
                        <Link href={`/orders/${order.id}/receipt`} className="flex min-h-12 flex-1 items-center justify-center rounded-xl bg-gray-950 px-4 text-sm font-black text-white">
                            Open receipt
                        </Link>
                    )}
                </div>
            </div>

            {/* Order Timeline */}
            {!isCancelled && (
                <div className="bg-white p-10 rounded-[2.5rem] shadow-sm border border-gray-100 mb-8">
                    <div className="relative flex items-center justify-between w-full max-w-4xl mx-auto">
                        <div className="absolute left-0 top-1/2 transform -translate-y-1/2 w-full h-0.5 bg-gray-100 -z-0"></div>
                        <div className={`absolute left-0 top-1/2 transform -translate-y-1/2 h-0.5 bg-melagri-primary transition-all duration-700 -z-0`} style={{ width: `${(currentStepIndex / (steps.length - 1)) * 100}%` }}></div>

                        {steps.map((step, index) => {
                            const isCompleted = index <= currentStepIndex;
                            const isCurrent = index === currentStepIndex;
                            return (
                                <div key={step} className="relative z-10 flex flex-col items-center bg-white px-4">
                                    <div className={`w-10 h-10 rounded-full flex items-center justify-center border-2 transition-all duration-500 ${isCompleted ? 'bg-melagri-primary border-melagri-primary text-white shadow-lg shadow-green-500/20' : 'bg-white border-gray-200 text-gray-300'}`}>
                                        {isCompleted ? (
                                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M5 13l4 4L19 7"></path></svg>
                                        ) : (
                                            <span className="text-xs font-black">{index + 1}</span>
                                        )}
                                    </div>
                                    <span className={`mt-3 text-[10px] font-black uppercase tracking-[0.2em] ${isCurrent ? 'text-melagri-primary' : 'text-gray-400'}`}>{staffStepLabel(step, order)}</span>
                                </div>
                            );
                        })}
                    </div>
                    {timeline.length > 0 && (
                        <ol className="mx-auto mt-8 max-w-4xl space-y-2 border-t border-gray-50 pt-6">
                            {timeline.map((row) => (
                                <li key={`${row.label}-${row.at}`} className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                                    <span className="font-black uppercase tracking-widest text-gray-500">{row.label}</span>
                                    <span className="font-semibold text-gray-700">{nairobiPlacedLabel(row.at)}{row.by ? ` · ${row.by}` : ''}</span>
                                </li>
                            ))}
                        </ol>
                    )}
                    {!pickup && order.status === 'Shipped' && (
                        <p className="mx-auto mt-6 max-w-4xl text-sm font-semibold text-blue-900">
                            Dispatched. The courier is on the way. Mark delivered only when the customer has the goods.
                            {blocked ? ` ${outstandingQuantity(order)} still to send.` : ''}
                        </p>
                    )}
                    {pickup && (order.status === 'Ready for Collection' || order.status === 'Shipped') && (
                        <p className="mx-auto mt-6 max-w-4xl text-sm font-semibold text-amber-950">
                            Ready for collection. Mark collected only when the customer has the goods.
                            {blocked ? ` ${outstandingQuantity(order)} still to send.` : ''}
                        </p>
                    )}
                </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                {/* Order Items */}
                <div className="md:col-span-2 space-y-8">
                    <div className="bg-white rounded-[2.5rem] shadow-sm border border-gray-100 overflow-hidden">
                        <div className="p-8 border-b border-gray-50 flex justify-between items-center">
                            <h2 className="text-sm font-black text-gray-900 uppercase tracking-widest">Order Payload</h2>
                            <span className="bg-gray-100 px-3 py-1 rounded-full text-[10px] font-black text-gray-500 uppercase">{order.items.length} Units</span>
                        </div>
                        <div className="p-8">
                            <div className="space-y-6">
                                {order.items.map((item: any) => {
                                    const photo = [item.selectedVariant?.image, item.image].find(
                                        (value: unknown) => typeof value === "string" && value.trim().length > 0
                                    ) as string | undefined;
                                    return (
                                    <div key={item.id} className="flex items-center gap-6 p-4 rounded-2xl hover:bg-gray-50 transition-colors border border-transparent hover:border-gray-100">
                                        <div className="relative flex h-16 w-16 flex-shrink-0 items-center justify-center overflow-hidden rounded-xl bg-gray-100 text-xl">
                                            {photo ? (
                                                <Image src={photo} alt={item.name || ""} fill unoptimized={skipImageOptimizer(photo)} className="object-cover" />
                                            ) : (
                                                "📦"
                                            )}
                                        </div>
                                        <div className="flex-1">
                                            <p className="font-bold text-gray-900">{item.name}</p>
                                            <p className="text-xs text-gray-400 font-bold uppercase tracking-widest mt-1">Ref: {String(item.id).slice(0, 8)}</p>
                                        </div>
                                        <div className="text-center px-4">
                                            <p className="text-[10px] font-black text-gray-400 uppercase mb-1">Qty</p>
                                            <p className="font-black text-gray-900">{item.quantity}</p>
                                            {(() => {
                                                const row = balances.find((balance) => balance.productId === String(item.id) && balance.variantId === String(item.selectedVariant?.id || ''));
                                                if (!row || !(order.deliveries || []).length) return null;
                                                return <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-gray-400">{dispatchLineLabel(row, pickup)}</p>;
                                            })()}
                                        </div>
                                        <div className="text-right">
                                            <p className="text-[10px] font-black text-gray-400 uppercase mb-1">Total</p>
                                            <p className="font-black text-gray-900">KES {(item.price * item.quantity).toLocaleString()}</p>
                                        </div>
                                    </div>
                                    );
                                })}
                            </div>
                            <div className="mt-12 pt-8 border-t border-gray-50 flex justify-end">
                                <div className="w-full max-w-xs space-y-4">
                                    <div className="flex justify-between text-gray-400 font-bold text-xs uppercase tracking-widest">
                                        <span>Subtotal</span>
                                        <span className="text-gray-900">KES {(order.total - (order.shippingCost || 0)).toLocaleString()}</span>
                                    </div>
                                    <div className="flex justify-between text-gray-400 font-bold text-xs uppercase tracking-widest">
                                        <span>Shipping</span>
                                        <span className="text-gray-900">KES {(order.shippingCost || 0).toLocaleString()}</span>
                                    </div>
                                    <div className="flex justify-between items-end pt-4 border-t border-gray-100">
                                        <span className="text-[10px] font-black text-gray-900 uppercase tracking-[0.2em]">Net Total</span>
                                        <span className="text-3xl font-black text-melagri-primary tracking-tighter">KES {order.total.toLocaleString()}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="bg-white rounded-[2.5rem] shadow-sm border border-gray-100 p-8">
                        <h2 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-6">What went out</h2>
                        {(order.deliveries || []).length === 0 ? (
                            <p className="text-sm text-gray-500">Nothing has been sent in parts. The whole order still moves together.</p>
                        ) : (
                            <ul className="space-y-4">
                                {(order.deliveries || []).map((delivery: any, index: number) => (
                                    <li key={`${delivery.at || index}`} className="rounded-2xl border border-gray-100 p-4">
                                        <p className="text-[10px] font-black uppercase tracking-widest text-gray-400">
                                            {delivery.method === 'shortfall' ? 'Shortfall closed' : delivery.method === 'pickup' ? 'Collection batch' : 'Courier batch'} · {nairobiPlacedLabel(delivery.at)}
                                            {delivery.by ? ` · ${delivery.by}` : ''}
                                        </p>
                                        <p className="mt-2 text-sm font-semibold text-gray-800">
                                            {(delivery.lines || []).map((line: any) => `${line.quantity} ${line.name || 'item'}`).join(', ')}
                                        </p>
                                        {delivery.tracking?.trackingNumber ? (
                                            <p className="mt-1 text-xs text-gray-500">{delivery.tracking.carrier} · {delivery.tracking.trackingNumber}</p>
                                        ) : null}
                                    </li>
                                ))}
                            </ul>
                        )}
                        {order.paymentStatus === 'Paid' && canRecordWhatWentOut(order) && balances.some((row) => row.remaining > 0) && (
                            <div className="mt-6 space-y-3 border-t border-gray-50 pt-6">
                                {balances.filter((row) => row.remaining > 0).map((row) => (
                                    <label key={`${row.productId}::${row.variantId}`} className="block text-sm">
                                        <span className="font-bold text-gray-900">{row.name}</span>
                                        <span className="ml-2 text-xs text-gray-400">{row.remaining} still to send</span>
                                        <input
                                            type="number"
                                            min={0}
                                            max={row.remaining}
                                            value={partialQty[`${row.productId}::${row.variantId}`] || ''}
                                            onChange={(event) => setPartialQty((current) => ({ ...current, [`${row.productId}::${row.variantId}`]: event.target.value }))}
                                            placeholder={`Up to ${row.remaining}`}
                                            className="mt-1 w-full rounded-xl border border-gray-100 bg-gray-50 p-3 text-sm outline-none focus:border-melagri-primary focus:bg-white"
                                        />
                                    </label>
                                ))}
                                {!pickup && (
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        <input value={trackingInfo.carrier} onChange={(event) => setTrackingInfo((current) => ({ ...current, carrier: event.target.value }))} placeholder="Carrier" className="rounded-xl border border-gray-100 bg-gray-50 p-3 text-sm" />
                                        <input value={trackingInfo.trackingNumber} onChange={(event) => setTrackingInfo((current) => ({ ...current, trackingNumber: event.target.value }))} placeholder="Tracking" className="rounded-xl border border-gray-100 bg-gray-50 p-3 text-sm" />
                                    </div>
                                )}
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            const lines = balances
                                                .filter((row) => row.remaining > 0)
                                                .map((row) => ({
                                                    productId: row.productId,
                                                    ...(row.variantId ? { variantId: row.variantId } : {}),
                                                    quantity: Math.floor(Number(partialQty[`${row.productId}::${row.variantId}`] || 0)),
                                                }))
                                                .filter((line) => line.quantity > 0);
                                            if (!lines.length) {
                                                toast.error('Enter a quantity for at least one line.');
                                                return;
                                            }
                                            const t = toast.loading('Recording what went out…');
                                            try {
                                                const data = await postJson('/api/admin/fulfillment', {
                                                    action: 'partial',
                                                    orderId: order.id,
                                                    lines,
                                                    ...(!pickup ? { tracking: { carrier: trackingInfo.carrier.trim(), trackingNumber: trackingInfo.trackingNumber.trim() } } : {}),
                                                });
                                                setPartialQty({});
                                                toast.success(data.message || 'Recorded what went out', { id: t });
                                            } catch (err: any) {
                                                toast.error(err?.message || 'Could not record the send', { id: t });
                                            }
                                        }}
                                        className="rounded-xl bg-gray-950 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-white"
                                    >
                                        Record what went out
                                    </button>
                                    {partSent(order) && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                if (!window.confirm('Close the unsent units? Those units go back on the shelf. This does not refund the customer.')) return;
                                                const t = toast.loading('Closing the shortfall…');
                                                try {
                                                    const data = await postJson('/api/admin/fulfillment', { action: 'shortfall', orderId: order.id });
                                                    toast.success(data.message || 'Shortfall closed', { id: t });
                                                } catch (err: any) {
                                                    toast.error(err?.message || 'Could not close the shortfall', { id: t });
                                                }
                                            }}
                                            className="rounded-xl border border-gray-200 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-gray-700"
                                        >
                                            Close shortfall
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    <div className="bg-white rounded-[2.5rem] shadow-sm border border-gray-100 p-8">
                        <h2 className="text-sm font-black text-gray-900 uppercase tracking-widest mb-4">Internal note</h2>
                        {(order.internalHistory || []).length > 0 && (
                            <ul className="mb-4 space-y-2">
                                {(order.internalHistory || []).map((entry: any, index: number) => (
                                    <li key={`${entry.date || index}`} className="text-sm text-gray-700">
                                        <span className="block text-[10px] font-black uppercase tracking-widest text-gray-400">{nairobiPlacedLabel(entry.date)}{entry.author ? ` · ${entry.author}` : ''}</span>
                                        {entry.note}
                                    </li>
                                ))}
                            </ul>
                        )}
                        <textarea
                            value={staffNote}
                            onChange={(event) => setStaffNote(event.target.value)}
                            rows={3}
                            placeholder="Visible to staff only"
                            className="w-full rounded-xl border border-gray-100 bg-gray-50 p-3 text-sm outline-none focus:border-melagri-primary focus:bg-white"
                        />
                        <button
                            type="button"
                            disabled={!staffNote.trim()}
                            onClick={async () => {
                                const note = staffNote.trim();
                                const t = toast.loading('Saving note…');
                                try {
                                    await postJson('/api/admin/fulfillment', { action: 'note', orderId: order.id, note });
                                    setOrder({
                                        ...order,
                                        internalNotes: note,
                                        internalHistory: [...(order.internalHistory || []), { date: new Date().toISOString(), note, author: user?.email || 'Staff' }],
                                    });
                                    toast.success('Note saved', { id: t });
                                } catch (err: any) {
                                    toast.error(err?.message || 'Could not save the note', { id: t });
                                }
                            }}
                            className="mt-3 rounded-xl border border-gray-200 px-4 py-3 text-[10px] font-black uppercase tracking-widest text-gray-800 disabled:opacity-50"
                        >
                            Save note
                        </button>
                    </div>
                </div>

                {/* Sidebar Info */}
                <div className="space-y-8">
                    {/* Status & Control Card */}
                    <div className="bg-white p-8 rounded-[2.5rem] shadow-sm border border-gray-100">
                        <h2 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-6">Execution Status</h2>
                        <div className="mb-8">
                            <span className={`inline-flex max-w-full px-4 py-2 rounded-xl text-xs font-black leading-snug ${
                                order.status === 'Delivered' || order.status === 'Collected' ? 'bg-green-100 text-green-700' :
                                order.status === 'Shipped' || order.status === 'Ready for Collection' ? 'bg-blue-100 text-blue-800' :
                                order.status === 'Processing' ? 'bg-yellow-100 text-yellow-700' :
                                'bg-red-100 text-red-700'
                            }`}>
                                {staffFulfillmentLabel(order.status, order)}
                            </span>
                            {partSent(order) && (
                                <span className="ml-2 px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest bg-violet-100 text-violet-800">Part sent</span>
                            )}
                            {pickup && (
                                <p className="mt-3 text-[10px] font-bold uppercase tracking-widest text-gray-400">
                                    Machakos collection · {PICKUP_STORE.label}
                                </p>
                            )}
                        </div>

                        <div className="space-y-3">
                            {canStartPacking && (
                                <button
                                    type="button"
                                    onClick={handleStartPacking}
                                    className="w-full bg-melagri-primary text-white py-4 rounded-2xl hover:bg-melagri-secondary transition-all font-black uppercase text-[10px] tracking-widest shadow-lg shadow-green-500/10 active:scale-95"
                                >
                                    Start packing
                                </button>
                            )}
                            {order.status === 'Processing' && !blocked && (
                                <button
                                    onClick={() => setIsDispatchModalOpen(true)}
                                    className="w-full bg-melagri-primary text-white py-4 rounded-2xl hover:bg-melagri-secondary transition-all font-black uppercase text-[10px] tracking-widest shadow-lg shadow-green-500/10 active:scale-95"
                                >
                                    {pickup ? 'Mark Ready for Collection' : 'Dispatch Order'}
                                </button>
                            )}

                            {!blocked && (order.status === 'Ready for Collection' || (pickup && order.status === 'Shipped')) && (
                                <button
                                    onClick={() => {
                                        if (!window.confirm('Confirm the customer collected this order?')) return;
                                        void handleFinish('Collected');
                                    }}
                                    className="w-full bg-green-600 text-white py-4 rounded-2xl hover:bg-green-700 transition-all font-black uppercase text-[10px] tracking-widest shadow-lg shadow-green-600/10 active:scale-95"
                                >
                                    Mark as Collected
                                </button>
                            )}

                            {!pickup && !blocked && order.status === 'Shipped' && (
                                <button
                                    onClick={() => {
                                        if (!window.confirm('Confirm this order was delivered?')) return;
                                        void handleFinish('Delivered');
                                    }}
                                    className="w-full bg-green-600 text-white py-4 rounded-2xl hover:bg-green-700 transition-all font-black uppercase text-[10px] tracking-widest shadow-lg shadow-green-600/10 active:scale-95"
                                >
                                    Mark as Delivered
                                </button>
                            )}
                            {blocked && (
                                <p className="text-xs font-semibold text-amber-800">{outstandingQuantity(order)} still to send. Record what went out, or close the shortfall, before marking this finished.</p>
                            )}
                            {!pickup && order.status === 'Shipped' && !blocked && (
                                <p className="text-xs font-semibold text-blue-900">Courier is on the way. Mark delivered only when the customer has the goods.</p>
                            )}
                            {canCancel && (
                                <button
                                    type="button"
                                    onClick={handleCancelOrder}
                                    className="w-full border border-red-200 text-red-700 py-4 rounded-2xl font-black uppercase text-[10px] tracking-widest"
                                >
                                    Cancel unpaid order
                                </button>
                            )}
                        </div>
                    </div>

                    {order.returnStatus && (
                        <div className="bg-white p-8 rounded-[2.5rem] shadow-sm border border-gray-100">
                            <div className="flex items-center justify-between mb-6">
                                <h2 className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Return Request</h2>
                                <Link href="/dashboard/admin/returns" className="text-[10px] font-black text-melagri-primary uppercase tracking-widest hover:underline">
                                    Returns desk →
                                </Link>
                            </div>
                            <div className="mb-4">
                                <span className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest ${
                                    order.returnStatus === 'Approved' ? 'bg-green-100 text-green-700' :
                                    order.returnStatus === 'Rejected' ? 'bg-red-100 text-red-700' :
                                    'bg-amber-100 text-amber-700'
                                }`}>
                                    {order.returnStatus}
                                </span>
                            </div>
                            <p className="text-sm text-gray-700 leading-relaxed mb-4">{order.returnReason || 'No reason provided'}</p>
                            {order.returnRequestedAt && (
                                <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-6">
                                    Requested {new Date(order.returnRequestedAt).toLocaleString()}
                                </p>
                            )}
                            {order.returnStatus === 'Requested' ? (
                                <div className="space-y-3">
                                    <textarea
                                        value={returnReviewNote}
                                        onChange={(e) => setReturnReviewNote(e.target.value)}
                                        maxLength={1000}
                                        rows={3}
                                        placeholder="Optional review note…"
                                        className="w-full rounded-xl border border-gray-100 bg-gray-50 p-3 text-sm outline-none focus:border-melagri-primary focus:bg-white"
                                    />
                                    <button
                                        type="button"
                                        disabled={!!returnActionLoading}
                                        onClick={async () => {
                                            if (!window.confirm('Approve this return request?')) return;
                                            setReturnActionLoading('approve');
                                            const t = toast.loading('Approving return…');
                                            try {
                                                await updateReturnStatus(order.id, 'Approved', returnReviewNote);
                                                setOrder({ ...order, returnStatus: 'Approved', returnReviewNote: returnReviewNote || order.returnReviewNote });
                                                toast.success('Return approved', { id: t });
                                            } catch (err: any) {
                                                toast.error(err?.message || 'Could not approve return', { id: t });
                                            } finally {
                                                setReturnActionLoading(null);
                                            }
                                        }}
                                        className="w-full bg-green-600 text-white py-4 rounded-2xl hover:bg-green-700 transition-all font-black uppercase text-[10px] tracking-widest disabled:opacity-60"
                                    >
                                        Approve Return
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!!returnActionLoading}
                                        onClick={async () => {
                                            if (!window.confirm('Reject this return request?')) return;
                                            setReturnActionLoading('reject');
                                            const t = toast.loading('Rejecting return…');
                                            try {
                                                await updateReturnStatus(order.id, 'Rejected', returnReviewNote);
                                                setOrder({ ...order, returnStatus: 'Rejected', returnReviewNote: returnReviewNote || order.returnReviewNote });
                                                toast.success('Return rejected', { id: t });
                                            } catch (err: any) {
                                                toast.error(err?.message || 'Could not reject return', { id: t });
                                            } finally {
                                                setReturnActionLoading(null);
                                            }
                                        }}
                                        className="w-full bg-red-50 text-red-700 border border-red-100 py-4 rounded-2xl hover:bg-red-100 transition-all font-black uppercase text-[10px] tracking-widest disabled:opacity-60"
                                    >
                                        Reject Return
                                    </button>
                                </div>
                            ) : order.returnReviewNote ? (
                                <p className="text-xs text-gray-500">{order.returnReviewNote}</p>
                            ) : null}
                        </div>
                    )}

                    {/* Customer Intelligence */}
                    <div className="bg-white p-8 rounded-[2.5rem] shadow-sm border border-gray-100">
                        <h2 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-6">Identity</h2>
                        <div className="flex items-center gap-4 mb-6">
                            <div className="w-12 h-12 rounded-2xl bg-gray-100 flex items-center justify-center text-gray-400 font-black text-xl">
                                {order.userEmail?.charAt(0).toUpperCase() || 'U'}
                            </div>
                            <div>
                                <div className="font-black text-gray-900 tracking-tight leading-none mb-1">User Profile</div>
                                <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider truncate max-w-[150px]">{order.userEmail}</div>
                            </div>
                        </div>
                        <Link
                            href={`/dashboard/admin/users/${order.userId}`}
                            className="inline-flex items-center gap-2 text-[10px] font-black text-melagri-primary uppercase tracking-widest hover:underline"
                        >
                            Deep Dive Insight →
                        </Link>
                    </div>

                    {/* Logistics Intelligence */}
                    <div className="bg-white p-8 rounded-[2.5rem] shadow-sm border border-gray-100 relative overflow-hidden">
                        <div className="flex justify-between items-center mb-6">
                            <h2 className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                                {pickup ? 'Collection' : 'Logistics'}
                            </h2>
                            {!pickup && (
                                <button
                                    onClick={() => setIsDispatchModalOpen(true)}
                                    className="text-[10px] font-black text-melagri-primary uppercase hover:underline"
                                >
                                    {order.tracking ? 'Edit' : 'Add'}
                                </button>
                            )}
                        </div>
                        <div className="space-y-6">
                            <div>
                                <p className="text-[10px] font-black text-gray-300 uppercase tracking-widest mb-2">
                                    {pickup ? 'Collection Point' : 'Destination'}
                                </p>
                                {pickup ? (
                                    <>
                                        <p className="text-gray-900 font-bold leading-snug">{PICKUP_STORE.name}</p>
                                        <p className="text-gray-400 text-[10px] font-black uppercase mt-1">{PICKUP_STORE.label}</p>
                                        <p className="text-gray-400 text-[10px] font-bold mt-2">{PICKUP_STORE.etaText}</p>
                                    </>
                                ) : (
                                    <>
                                        <p className="text-gray-900 font-bold leading-snug">{order.shippingAddress?.details || 'N/A'}</p>
                                        <p className="text-gray-400 text-[10px] font-black uppercase mt-1">{order.shippingAddress?.county || 'N/A'}</p>
                                        {order.shippingAddress?.recipientPhone ? (
                                            <p className="text-gray-700 text-xs font-bold mt-2">Receiver: {order.shippingAddress.recipientPhone}</p>
                                        ) : null}
                                        {order.shippingAddress?.details ? (
                                            <a
                                                href={googleMapsLink(order.shippingAddress)}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="mt-2 inline-block text-[10px] font-black uppercase text-melagri-primary hover:underline"
                                            >
                                                {order.shippingAddress.locationConfirmed ? 'Open pin in Google Maps' : 'Search address in Google Maps'}
                                            </a>
                                        ) : null}
                                    </>
                                )}
                            </div>

                            {pickup ? (
                                <div className="mt-6 pt-6 border-t border-gray-50 p-4 rounded-2xl bg-green-50/50">
                                    <p className="text-[10px] font-black text-green-700 uppercase tracking-widest mb-1">
                                        {order.status === 'Collected'
                                            ? 'Collected'
                                            : order.status === 'Ready for Collection' || order.status === 'Shipped'
                                                ? 'Awaiting customer'
                                                : 'Packing for collection'}
                                    </p>
                                    <p className="text-[10px] text-gray-500 font-bold leading-relaxed">
                                        Customer should bring phone or ID matching the order.
                                    </p>
                                </div>
                            ) : order.tracking ? (
                                <div className="mt-6 pt-6 border-t border-gray-50 p-4 rounded-2xl bg-green-50/50">
                                    <div className="flex items-center gap-2 mb-3">
                                        <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
                                        <p className="text-[10px] font-black text-green-700 uppercase tracking-widest">{order.status === 'Delivered' ? 'Delivered' : 'Dispatched · courier on the way'}</p>
                                    </div>
                                    <p className="text-xs text-gray-900 font-black uppercase tracking-tight">{order.tracking.carrier}</p>
                                    <p className="text-[10px] text-green-600 font-mono tracking-widest mt-1 bg-white inline-block px-2 py-1 rounded-md border border-green-100">#{order.tracking.trackingNumber}</p>
                                </div>
                            ) : (
                                <div className="mt-6 pt-6 border-t border-gray-50">
                                    <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Not dispatched yet.</p>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Payment Status Card */}
                    <div className="bg-white p-8 rounded-[2.5rem] shadow-sm border border-gray-100">
                        <h2 className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-6">Financial Settlement</h2>
                        <div className="flex items-center justify-between mb-4">
                            <span className="text-[10px] font-black text-gray-400 uppercase">Channel</span>
                            <span className="font-black text-gray-900 uppercase text-[10px] tracking-widest">{order.paymentMethod || 'STK Push'}</span>
                        </div>
                        <div className="mb-8">
                            <span className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest ${order.paymentStatus === 'Paid' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                                {order.paymentStatus || 'Unpaid'}
                            </span>
                        </div>

                        {order.paymentStatus !== 'Paid' ? (
                            <div className="space-y-2">
                                {canRecordPayment ? (
                                <button
                                    onClick={() => setIsPaymentModalOpen(true)}
                                    className="w-full bg-green-600 text-white py-4 rounded-2xl hover:bg-green-700 transition-all font-black uppercase text-[10px] tracking-widest shadow-lg shadow-green-600/10 active:scale-95"
                                >
                                    Record Payment
                                </button>
                                ) : (
                                <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-center text-[10px] font-bold uppercase tracking-widest text-amber-800">
                                    Operations confirms till payments
                                </p>
                                )}
                                <button
                                    onClick={() => setIsReminderModalOpen(true)}
                                    disabled={mpesaActionLoading === 'reminder'}
                                    className="w-full bg-amber-50 text-amber-700 border border-amber-200 py-3 rounded-2xl hover:bg-amber-100 transition-all font-black uppercase text-[10px] tracking-widest active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2"
                                >
                                    <span>📨</span>
                                    {mpesaActionLoading === 'reminder' ? 'Sending Reminder...' : 'Send Payment Reminder'}
                                </button>
                                {order.lastReminderAt && (
                                    <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest text-center">
                                        Last sent: {new Date(order.lastReminderAt).toLocaleString()}{order.reminderCount > 1 ? ` · ${order.reminderCount}× total` : ''}
                                    </p>
                                )}
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <button
                                    onClick={() => updateOrderPaymentStatus(order.id, 'Unpaid')}
                                    className="w-full bg-gray-50 text-gray-400 py-4 rounded-2xl hover:bg-gray-100 transition-all font-black uppercase text-[10px] tracking-widest active:scale-95"
                                >
                                    Revert to Unpaid
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void handleResendPaymentSms()}
                                    disabled={mpesaActionLoading === 'resend-sms'}
                                    className="w-full bg-emerald-50 text-emerald-800 border border-emerald-200 py-3 rounded-2xl hover:bg-emerald-100 transition-all font-black uppercase text-[10px] tracking-widest active:scale-95 disabled:opacity-60"
                                >
                                    {mpesaActionLoading === 'resend-sms' ? 'Sending SMS...' : 'Resend Payment SMS'}
                                </button>
                            </div>
                        )}

                        {(order.mpesaReceiptNumber || order.transactionId) && (
                            <div className="mt-6 pt-6 border-t border-gray-50 space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-[10px] font-black text-gray-400 uppercase">Receipt</span>
                                    <span className="font-mono text-[10px] font-black text-gray-900 tracking-widest bg-green-50 px-2 py-1 rounded">{order.mpesaReceiptNumber || order.transactionId}</span>
                                </div>
                                {order.mpesaPhoneNumber && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-black text-gray-400 uppercase">Phone</span>
                                        <span className="font-mono text-[10px] text-gray-700">{order.mpesaPhoneNumber}</span>
                                    </div>
                                )}
                                {order.amountPaid && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-black text-gray-400 uppercase">Amount Paid</span>
                                        <span className="font-black text-[10px] text-gray-900">KES {Number(order.amountPaid).toLocaleString()}</span>
                                    </div>
                                )}
                                {order.refundStatus && (
                                    <div className="flex items-center justify-between">
                                        <span className="text-[10px] font-black text-gray-400 uppercase">Refund</span>
                                        <span className={`font-black text-[10px] px-2 py-1 rounded ${order.refundStatus === 'Reversed' ? 'bg-blue-100 text-blue-700' : order.refundStatus === 'Failed' ? 'bg-red-100 text-red-700' : 'bg-yellow-100 text-yellow-700'}`}>{order.refundStatus}</span>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* M-Pesa Controls Card */}
                    {(() => {
                        const { isMpesa, isStk: isStkMpesa } = mpesaControlVisibility(order.paymentMethod);
                        if (!isMpesa) return null;
                        const status = order.paymentStatus;
                        const isUnpaid = status !== 'Paid' && status !== 'Refunded';

                        return (
                            <div className="bg-white p-8 rounded-[2.5rem] shadow-sm border border-gray-100">
                                <div className="flex items-center gap-2 mb-6">
                                    <span className="text-[#22c55e] text-lg">📱</span>
                                    <h2 className="text-[10px] font-black text-gray-400 uppercase tracking-widest">M-Pesa Controls</h2>
                                </div>

                                <div className="space-y-3">
                                    {isStkMpesa && isUnpaid && canPrompt && (
                                        <div className="space-y-2">
                                            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-400">
                                                M-Pesa number
                                                <input
                                                    type="tel"
                                                    value={promptPhone}
                                                    onChange={(event) => setPromptPhone(event.target.value)}
                                                    className="mt-1 w-full min-h-11 rounded-xl border border-gray-200 px-3 text-sm font-semibold normal-case tracking-normal text-gray-900"
                                                />
                                            </label>
                                            <button
                                                onClick={handleRetrySTK}
                                                disabled={mpesaActionLoading === 'prompt'}
                                                className="w-full bg-[#22c55e] text-white py-3.5 rounded-2xl hover:bg-green-600 transition-all font-black uppercase text-[10px] tracking-widest shadow-lg shadow-green-500/10 active:scale-95 disabled:opacity-60 flex items-center justify-center gap-2"
                                            >
                                                {mpesaActionLoading === 'prompt' ? 'Sending...' : (order.retryCount > 0 ? 'Send M-Pesa prompt again' : 'Send M-Pesa prompt')}
                                            </button>
                                            {promptFeedback ? (
                                                <div className={`rounded-xl border p-3 text-xs ${promptFeedback.stkOk ? 'border-green-200 bg-green-50 text-green-900' : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
                                                    <p>{promptFeedback.stkMessage}</p>
                                                    {promptFeedback.smsMessage ? <p className="mt-1">{promptFeedback.smsMessage}</p> : null}
                                                </div>
                                            ) : null}
                                        </div>
                                    )}

                                    {isStkMpesa && (
                                        <button
                                            onClick={handleQueryStatus}
                                            disabled={mpesaActionLoading === 'query'}
                                            className="w-full bg-blue-50 text-blue-700 py-3.5 rounded-2xl hover:bg-blue-100 transition-all font-black uppercase text-[10px] tracking-widest active:scale-95 disabled:opacity-60"
                                        >
                                            {mpesaActionLoading === 'query' ? 'Checking...' : '🔍 Query Safaricom Status'}
                                        </button>
                                    )}

                                    {isMpesa && isUnpaid && canRecordPayment && (
                                        <button
                                            onClick={openVerifyModal}
                                            className="w-full bg-amber-500 text-white py-3.5 rounded-2xl hover:bg-amber-600 transition-all font-black uppercase text-[10px] tracking-widest shadow-lg shadow-amber-500/10 active:scale-95"
                                        >
                                            ✓ Enter / Verify Transaction Code
                                        </button>
                                    )}
                                    {isMpesa && isUnpaid && !canRecordPayment && (
                                        <p className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-center text-[10px] font-bold uppercase tracking-widest text-amber-800">
                                            Operations confirms till payments
                                        </p>
                                    )}

                                    {status === 'Paid' && !order.refundStatus && (order.mpesaReceiptNumber || order.transactionId) && (
                                        <button
                                            onClick={() => setIsReverseModalOpen(true)}
                                            disabled={mpesaActionLoading === 'reverse'}
                                            className="w-full bg-red-50 text-red-700 py-3.5 rounded-2xl hover:bg-red-100 transition-all font-black uppercase text-[10px] tracking-widest active:scale-95 border border-red-100 disabled:opacity-60"
                                        >
                                            {mpesaActionLoading === 'reverse' ? 'Reversing...' : '⟲ Refund / Reverse'}
                                        </button>
                                    )}

                                    {order.retryCount > 0 && (
                                        <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest text-center pt-2">
                                            Retried {order.retryCount}× · Last: {order.paymentInitiatedAt ? new Date(order.paymentInitiatedAt).toLocaleString() : 'N/A'}
                                        </p>
                                    )}
                                    {order.paymentFailureMessage && (
                                        <div className="mt-3 p-3 bg-red-50 border border-red-100 rounded-xl">
                                            <p className="text-[10px] font-black text-red-700 uppercase tracking-widest">Last Failure</p>
                                            <p className="text-xs text-red-600 mt-1">{order.paymentFailureMessage}</p>
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })()}
                </div>
            </div>

            {/* Record Payment Modal */}
            {isPaymentModalOpen && (
                <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in duration-300">
                    <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-10">
                        <div className="flex items-center gap-4 mb-8">
                            <div className="w-12 h-12 bg-green-100 rounded-2xl flex items-center justify-center text-green-600">
                                <span className="text-2xl">💰</span>
                            </div>
                            <div>
                                <h2 className="text-xl font-black text-gray-900 uppercase tracking-tight">Record Payment</h2>
                                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Manual Transaction Override</p>
                            </div>
                        </div>

                        <div className="space-y-6 mb-10">
                            <div>
                                <label className="block text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3">Settlement Amount (KES)</label>
                                <input
                                    type="number"
                                    className="w-full p-4 rounded-2xl bg-gray-50 border border-gray-100 focus:ring-4 focus:ring-green-500/10 focus:bg-white focus:border-green-500 outline-none transition-all font-black text-gray-900 text-lg"
                                    value={paymentRecord.amount}
                                    onChange={(e) => setPaymentRecord({ ...paymentRecord, amount: Number(e.target.value) })}
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3">Method</label>
                                    <select
                                        className="w-full p-4 rounded-2xl bg-gray-50 border border-gray-100 text-[10px] font-black uppercase tracking-widest outline-none"
                                        value={paymentRecord.method}
                                        onChange={(e) => setPaymentRecord({ ...paymentRecord, method: e.target.value })}
                                    >
                                        <option value="Cash">Cash</option>
                                        <option value="Bank Transfer">Bank Transfer</option>
                                        <option value="M-Pesa Manual">M-Pesa Manual</option>
                                        <option value="WhatsApp Confirm">WhatsApp Confirm</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3">Date</label>
                                    <input
                                        type="date"
                                        className="w-full p-4 rounded-2xl bg-gray-50 border border-gray-100 text-[10px] font-black uppercase tracking-widest outline-none"
                                        value={paymentRecord.date}
                                        onChange={(e) => setPaymentRecord({ ...paymentRecord, date: e.target.value })}
                                    />
                                </div>
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3">Ref / Receipt Number</label>
                                <input
                                    type="text"
                                    placeholder="e.g. CAS-9901 or TXN-ID"
                                    className="w-full p-4 rounded-2xl bg-gray-50 border border-gray-100 focus:ring-4 focus:ring-green-500/10 focus:bg-white focus:border-green-500 outline-none transition-all font-mono text-sm tracking-widest"
                                    value={paymentRecord.reference}
                                    onChange={(e) => setPaymentRecord({ ...paymentRecord, reference: e.target.value })}
                                />
                            </div>
                        </div>

                        <div className="flex gap-4">
                            <button
                                onClick={() => setIsPaymentModalOpen(false)}
                                className="flex-1 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-gray-600 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleRecordPayment}
                                className="flex-1 py-5 text-[10px] font-black text-white bg-green-600 hover:bg-green-700 rounded-[1.5rem] transition-all shadow-xl shadow-green-600/20 uppercase tracking-[0.2em] active:scale-95"
                            >
                                Secure Record
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Verify Manual M-Pesa Modal */}
            {isVerifyModalOpen && (
                <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in duration-300">
                    <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-10">
                        <div className="flex items-center gap-4 mb-8">
                            <div className="w-12 h-12 bg-amber-100 rounded-2xl flex items-center justify-center text-amber-600">
                                <span className="text-2xl">📲</span>
                            </div>
                            <div>
                                <h2 className="text-xl font-black text-gray-900 uppercase tracking-tight">Verify Manual M-Pesa</h2>
                                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Customer-submitted Till payment</p>
                            </div>
                        </div>

                        <div className="space-y-4 mb-8">
                            <div className="bg-gray-50 p-4 rounded-2xl border border-gray-100 space-y-2">
                                <div className="flex justify-between text-xs">
                                    <span className="font-black text-gray-400 uppercase">Order</span>
                                    <span className="font-mono font-black text-gray-900">#{order.id.slice(0, 8)}</span>
                                </div>
                                <div className="flex justify-between text-xs">
                                    <span className="font-black text-gray-400 uppercase">Amount</span>
                                    <span className="font-black text-melagri-primary">KES {order.total.toLocaleString()}</span>
                                </div>
                                <div className="flex justify-between text-xs">
                                    <span className="font-black text-gray-400 uppercase">Customer</span>
                                    <span className="font-bold text-gray-900 text-[10px]">{order.userEmail || order.phone}</span>
                                </div>
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3">M-Pesa Receipt Code</label>
                                <input
                                    type="text"
                                    placeholder="e.g. QHG45XYZ"
                                    className="w-full p-4 rounded-2xl bg-gray-50 border border-gray-100 focus:ring-4 focus:ring-amber-500/10 focus:bg-white focus:border-amber-500 outline-none transition-all font-mono text-base tracking-widest uppercase"
                                    value={verifyCode}
                                    onChange={(e) => setVerifyCode(e.target.value.toUpperCase())}
                                />
                                <p className="text-[10px] text-gray-500 mt-2">Cross-check this against the M-Pesa SMS in your registered Till account before approving.</p>
                            </div>
                        </div>

                        <button
                            onClick={() => handleVerifyManual('auto-verify')}
                            disabled={mpesaActionLoading === 'verify' || !verifyCode.trim()}
                            className="w-full py-4 mb-3 text-[10px] font-black text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-[1.5rem] transition-all uppercase tracking-[0.2em] disabled:opacity-60 border border-blue-100"
                        >
                            🔍 Auto-Verify with Safaricom (recommended)
                        </button>
                        <p className="text-[10px] text-gray-400 text-center mb-4">
                            Asks Daraja to confirm the receipt code is real and matches the amount. Auto-marks Paid on success.
                        </p>

                        <div className="flex gap-3">
                            <button
                                onClick={() => { setIsVerifyModalOpen(false); setVerifyCode(''); }}
                                disabled={mpesaActionLoading === 'verify'}
                                className="flex-1 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-gray-600 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={() => handleVerifyManual('reject')}
                                disabled={mpesaActionLoading === 'verify'}
                                className="flex-1 py-4 text-[10px] font-black text-red-600 uppercase tracking-widest hover:bg-red-50 rounded-[1.5rem] transition-all border border-red-100 disabled:opacity-60"
                            >
                                Reject
                            </button>
                            <button
                                onClick={() => handleVerifyManual('approve')}
                                disabled={mpesaActionLoading === 'verify' || !verifyCode.trim()}
                                className="flex-[1.5] py-5 text-[10px] font-black text-white bg-green-600 hover:bg-green-700 rounded-[1.5rem] transition-all shadow-xl shadow-green-600/20 uppercase tracking-[0.2em] active:scale-95 disabled:opacity-60"
                            >
                                {mpesaActionLoading === 'verify' ? 'Verifying...' : 'Manual Approve'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Reverse / Refund Modal */}
            {isReverseModalOpen && (
                <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in duration-300">
                    <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-10">
                        <div className="flex items-center gap-4 mb-8">
                            <div className="w-12 h-12 bg-red-100 rounded-2xl flex items-center justify-center text-red-600">
                                <span className="text-2xl">⟲</span>
                            </div>
                            <div>
                                <h2 className="text-xl font-black text-gray-900 uppercase tracking-tight">M-Pesa Reversal</h2>
                                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Send funds back to customer</p>
                            </div>
                        </div>

                        <div className="bg-red-50 border border-red-100 p-4 rounded-2xl mb-6">
                            <p className="text-xs text-red-800 font-medium leading-relaxed">
                                ⚠️ This sends real money. Reversal is final and cannot be cancelled once accepted by Safaricom. Verify the order is correct before continuing.
                            </p>
                        </div>

                        <div className="space-y-4 mb-8">
                            <div className="bg-gray-50 p-4 rounded-2xl border border-gray-100 space-y-2">
                                <div className="flex justify-between text-xs">
                                    <span className="font-black text-gray-400 uppercase">Receipt</span>
                                    <span className="font-mono font-black text-gray-900">{order.mpesaReceiptNumber || order.transactionId}</span>
                                </div>
                                <div className="flex justify-between text-xs">
                                    <span className="font-black text-gray-400 uppercase">Amount to Refund</span>
                                    <span className="font-black text-red-600 text-base">KES {Number(order.amountPaid || order.total).toLocaleString()}</span>
                                </div>
                            </div>
                            <div>
                                <label className="block text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3">Reason / Remarks</label>
                                <input
                                    type="text"
                                    placeholder="Optional — visible to Safaricom"
                                    className="w-full p-4 rounded-2xl bg-gray-50 border border-gray-100 focus:ring-4 focus:ring-red-500/10 focus:bg-white focus:border-red-500 outline-none transition-all text-sm"
                                    value={reverseRemarks}
                                    onChange={(e) => setReverseRemarks(e.target.value)}
                                />
                            </div>
                        </div>

                        <div className="flex gap-4">
                            <button
                                onClick={() => { setIsReverseModalOpen(false); setReverseRemarks(''); }}
                                disabled={mpesaActionLoading === 'reverse'}
                                className="flex-1 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-gray-600 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleReverse}
                                disabled={mpesaActionLoading === 'reverse'}
                                className="flex-1 py-5 text-[10px] font-black text-white bg-red-600 hover:bg-red-700 rounded-[1.5rem] transition-all shadow-xl shadow-red-600/20 uppercase tracking-[0.2em] active:scale-95 disabled:opacity-60"
                            >
                                {mpesaActionLoading === 'reverse' ? 'Reversing...' : 'Confirm Reversal'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Payment Reminder Modal */}
            {isReminderModalOpen && (
                <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in duration-300">
                    <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-10">
                        <div className="flex items-center gap-4 mb-8">
                            <div className="w-12 h-12 bg-amber-100 rounded-2xl flex items-center justify-center text-amber-600">
                                <span className="text-2xl">📨</span>
                            </div>
                            <div>
                                <h2 className="text-xl font-black text-gray-900 uppercase tracking-tight">Send Payment Reminder</h2>
                                <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Nudge the customer to complete payment</p>
                            </div>
                        </div>

                        <div className="bg-gray-50 p-4 rounded-2xl border border-gray-100 space-y-2 mb-6">
                            <div className="flex justify-between text-xs">
                                <span className="font-black text-gray-400 uppercase">Order</span>
                                <span className="font-mono font-black text-gray-900">#{order.id.slice(0, 8)}</span>
                            </div>
                            <div className="flex justify-between text-xs">
                                <span className="font-black text-gray-400 uppercase">Outstanding</span>
                                <span className="font-black text-amber-700 text-base">KES {Number(order.total).toLocaleString()}</span>
                            </div>
                            <div className="flex justify-between text-xs">
                                <span className="font-black text-gray-400 uppercase">Customer</span>
                                <span className="font-bold text-gray-900 text-[10px]">{order.userName || order.userEmail || order.phone || 'Unknown'}</span>
                            </div>
                            {order.lastReminderAt && (
                                <div className="flex justify-between text-xs pt-2 border-t border-gray-100">
                                    <span className="font-black text-gray-400 uppercase">Last reminder</span>
                                    <span className="text-[10px] text-gray-600">{new Date(order.lastReminderAt).toLocaleString()}{order.reminderCount > 1 ? ` (${order.reminderCount}×)` : ''}</span>
                                </div>
                            )}
                        </div>

                        <div className="space-y-3 mb-8">
                            <p className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em]">Send via</p>
                            <label className={`flex items-center justify-between p-4 rounded-2xl border-2 cursor-pointer transition-all ${reminderChannels.sms ? 'border-melagri-primary bg-green-50/50' : 'border-gray-100 hover:border-gray-200'} ${!order.phone ? 'opacity-50 cursor-not-allowed' : ''}`}>
                                <div>
                                    <p className="font-bold text-gray-900 text-sm">SMS</p>
                                    <p className="text-[10px] text-gray-500 mt-0.5">{order.phone || 'No phone on order'}</p>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={reminderChannels.sms}
                                    disabled={!order.phone}
                                    onChange={(e) => setReminderChannels(c => ({ ...c, sms: e.target.checked }))}
                                    className="w-5 h-5 rounded accent-melagri-primary cursor-pointer"
                                />
                            </label>
                            <label className={`flex items-center justify-between p-4 rounded-2xl border-2 cursor-pointer transition-all ${reminderChannels.email ? 'border-melagri-primary bg-green-50/50' : 'border-gray-100 hover:border-gray-200'} ${!order.userEmail ? 'opacity-50 cursor-not-allowed' : ''}`}>
                                <div>
                                    <p className="font-bold text-gray-900 text-sm">Email</p>
                                    <p className="text-[10px] text-gray-500 mt-0.5">{order.userEmail || 'No email on order'} · coming later</p>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={reminderChannels.email}
                                    disabled={!order.userEmail}
                                    onChange={(e) => setReminderChannels(c => ({ ...c, email: e.target.checked }))}
                                    className="w-5 h-5 rounded accent-melagri-primary cursor-pointer"
                                />
                            </label>
                        </div>

                        <div className="flex gap-3">
                            <button
                                onClick={() => setIsReminderModalOpen(false)}
                                disabled={mpesaActionLoading === 'reminder'}
                                className="flex-1 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-gray-600 transition-colors"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleSendReminder}
                                disabled={mpesaActionLoading === 'reminder' || (!reminderChannels.sms && !reminderChannels.email)}
                                className="flex-[1.5] py-5 text-[10px] font-black text-white bg-amber-600 hover:bg-amber-700 rounded-[1.5rem] transition-all shadow-xl shadow-amber-600/20 uppercase tracking-[0.2em] active:scale-95 disabled:opacity-60"
                            >
                                {mpesaActionLoading === 'reminder' ? 'Sending...' : 'Send Now'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Dispatch / Ready-for-collection modal */}
            {isDispatchModalOpen && (
                <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-in fade-in duration-300">
                    <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-10">
                        <div className="flex items-center gap-4 mb-8">
                            <div className="w-12 h-12 bg-melagri-primary/10 rounded-2xl flex items-center justify-center text-melagri-primary">
                                <span className="text-2xl">{pickup ? '🏪' : '🚚'}</span>
                            </div>
                            <h2 className="text-xl font-black text-gray-900 uppercase tracking-tight">
                                {pickup ? 'Ready for Collection' : 'Dispatch Order'}
                            </h2>
                        </div>

                        {pickup ? (
                            <div className="mb-10 space-y-4">
                                <p className="text-gray-500 text-xs font-bold uppercase tracking-widest leading-relaxed">
                                    Confirm this order is packed and waiting at the Machakos collection point. The customer will get an SMS.
                                </p>
                                <div className="rounded-2xl border border-green-100 bg-green-50/60 p-4">
                                    <p className="text-[10px] font-black uppercase tracking-widest text-green-700 mb-1">Collection point</p>
                                    <p className="text-sm font-bold text-gray-900">{PICKUP_STORE.name}</p>
                                    <p className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mt-1">{PICKUP_STORE.label}</p>
                                </div>
                            </div>
                        ) : (
                            <>
                                <p className="text-gray-500 text-xs font-bold uppercase tracking-widest mb-10 leading-relaxed">
                                    Enter logistics payload to synchronize shipment tracking for the customer.
                                </p>
                                <div className="space-y-6 mb-10">
                                    <div>
                                        <label className="block text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3">Carrier Protocol</label>
                                        <input
                                            type="text"
                                            placeholder="e.g. G4S, Wells Fargo"
                                            className="w-full p-4 rounded-2xl bg-gray-50 border border-gray-100 focus:ring-4 focus:ring-melagri-primary/10 focus:bg-white focus:border-melagri-primary outline-none transition-all font-black uppercase text-[10px] tracking-widest"
                                            value={trackingInfo.carrier}
                                            onChange={(e) => setTrackingInfo({ ...trackingInfo, carrier: e.target.value })}
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] mb-3">Tracking / Reference ID</label>
                                        <input
                                            type="text"
                                            placeholder="e.g. TRK-99023441"
                                            className="w-full p-4 rounded-2xl bg-gray-50 border border-gray-100 focus:ring-4 focus:ring-melagri-primary/10 focus:bg-white focus:border-melagri-primary outline-none transition-all font-mono text-[10px] tracking-[0.2em]"
                                            value={trackingInfo.trackingNumber}
                                            onChange={(e) => setTrackingInfo({ ...trackingInfo, trackingNumber: e.target.value })}
                                        />
                                    </div>
                                </div>
                            </>
                        )}

                        <div className="flex gap-4">
                            <button
                                onClick={() => setIsDispatchModalOpen(false)}
                                className="flex-1 py-4 text-[10px] font-black text-gray-400 uppercase tracking-widest hover:text-gray-600 transition-colors"
                            >
                                Dismiss
                            </button>
                            <button
                                onClick={handleDispatch}
                                className="flex-1 py-5 text-[10px] font-black text-white bg-melagri-primary hover:bg-melagri-secondary rounded-[1.5rem] transition-all shadow-xl shadow-melagri-primary/20 uppercase tracking-[0.2em] active:scale-95"
                            >
                                {pickup ? 'Mark Ready' : 'Execute Dispatch'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

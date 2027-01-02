import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase-admin';
import { isValidMpesaReceipt, normalizeMpesaReceipt } from '@/lib/mpesa';
import { requireOrderOwnerOrAdmin } from '@/lib/auth-server';
import { enforceRateLimit } from '@/lib/request-guard';
import { resolveClaimedReceipt } from '@/lib/receipt-claim-server';

export async function POST(request: Request) {
    const limited = enforceRateLimit(request, 'mpesa-claim-receipt', 8, 10 * 60_000);
    if (limited) return limited;

    try {
        const { orderId, transactionCode } = await request.json();

        if (!orderId) {
            return NextResponse.json({ success: false, message: 'orderId is required' }, { status: 400 });
        }

        const owner = await requireOrderOwnerOrAdmin(request, orderId);
        if (!owner.ok) {
            return NextResponse.json({ success: false, message: owner.message }, { status: 401 });
        }

        const receipt = normalizeMpesaReceipt(transactionCode);
        if (!isValidMpesaReceipt(receipt)) {
            return NextResponse.json(
                { success: false, message: 'Enter a valid M-Pesa code from your SMS, e.g. TJK7H8K9L0' },
                { status: 400 },
            );
        }

        const orderSnap = await adminDb.collection('orders').doc(orderId).get();
        if (!orderSnap.exists) {
            return NextResponse.json({ success: false, message: 'Order not found' }, { status: 404 });
        }
        const order = orderSnap.data() || {};

        if (order.paymentStatus === 'Paid') {
            return NextResponse.json({
                success: true,
                paid: true,
                paymentStatus: 'Paid',
                message: 'This order is already paid',
            });
        }

        if (order.status === 'Cancelled') {
            return NextResponse.json({ success: false, message: 'This order was cancelled' }, { status: 409 });
        }

        const result = await resolveClaimedReceipt({
            orderId,
            order,
            receipt,
            actorId: owner.uid || null,
            recordedBy: `Customer receipt (${owner.email || owner.uid})`,
            resolvedVia: 'CUSTOMER_RECEIPT_C2B',
        });
        if (result.outcome === 'conflict') {
            return NextResponse.json({ success: false, message: result.message }, { status: 409 });
        }
        if (result.outcome === 'paid') {
            return NextResponse.json({
                success: true,
                paid: true,
                paymentStatus: 'Paid',
                message: 'Payment confirmed. Thank you.',
            });
        }

        const now = new Date().toISOString();
        await adminDb.collection('adminAuditLog').add({
            action: 'customer_mpesa_receipt_claimed',
            actorId: owner.uid,
            actorEmail: owner.email || null,
            targetId: orderId,
            after: { receipt, paymentStatus: 'Pending Verification' },
            createdAt: now,
        });

        return NextResponse.json({
            success: true,
            paid: false,
            paymentStatus: 'Pending Verification',
            message: 'We received your M-Pesa code. If the payment matches this order, it will be confirmed shortly.',
        });
    } catch (error: any) {
        console.error('Claim receipt error:', error);
        return NextResponse.json(
            { success: false, message: error?.message || 'Could not submit the M-Pesa code' },
            { status: 500 },
        );
    }
}

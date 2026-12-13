import 'server-only';
import type { DocumentData } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { markOrderPaidWithReceipt } from '@/lib/mpesa-orders';
import { queryTransactionStatus } from '@/lib/mpesa-server';

export type ReceiptClaimResult =
    | { outcome: 'paid' }
    | { outcome: 'pending'; checking: boolean }
    | { outcome: 'conflict'; message: string };

export function transactionStatusConfigured(): boolean {
    return Boolean(
        process.env.MPESA_INITIATOR_NAME &&
        process.env.MPESA_INITIATOR_PASSWORD &&
        process.env.MPESA_CONSUMER_KEY,
    );
}

/**
 * Verify the M-Pesa code a customer typed for an order.
 *
 * 1. If Safaricom's C2B confirmation for that code has already arrived, the
 *    order is marked Paid at once when the amount covers the order.
 * 2. Otherwise the code is saved on the order. When the confirmation arrives
 *    later, the C2B handler finds the order by this code. If Transaction
 *    Status credentials are set, Safaricom is also asked about the code now,
 *    and its answer lands in /api/payment/mpesa/status-result.
 *
 * `receipt` must already be normalised and valid.
 */
export async function resolveClaimedReceipt(args: {
    orderId: string;
    order: DocumentData;
    receipt: string;
    actorId: string | null;
    recordedBy: string;
    resolvedVia: string;
}): Promise<ReceiptClaimResult> {
    const { orderId, order, receipt } = args;
    const now = new Date().toISOString();

    const usedSnap = await adminDb.collection('transactions').where('receipt', '==', receipt).limit(1).get();
    if (!usedSnap.empty && usedSnap.docs[0].data().orderId !== orderId) {
        return { outcome: 'conflict', message: 'This M-Pesa code is already linked to another order' };
    }

    const c2bSnap = await adminDb.collection('c2bPayments').where('transID', '==', receipt).limit(1).get();
    if (!c2bSnap.empty) {
        const c2b = c2bSnap.docs[0].data();
        if (c2b.matchedOrderId && c2b.matchedOrderId !== orderId) {
            return { outcome: 'conflict', message: 'This M-Pesa code is already linked to another order' };
        }

        const amount = Number(c2b.amount || 0);
        const orderTotal = Number(order.total || 0);
        if (orderTotal > 0 && amount + 1 > orderTotal) {
            await markOrderPaidWithReceipt({
                orderId,
                order,
                receipt,
                amountPaid: amount,
                phone: order.phone || c2b.phone,
                transactionDate: c2b.transTime ? String(c2b.transTime) : undefined,
                paymentMethod: 'M-Pesa Till (C2B)',
                paymentResolvedVia: args.resolvedVia,
                recordedBy: args.recordedBy,
                extraOrderFields: {
                    claimedReceiptBy: args.actorId,
                    claimedReceiptAt: now,
                    mpesaPayerPhoneMasked: c2b.phone || null,
                },
            });
            await c2bSnap.docs[0].ref.update({
                status: 'Matched',
                matchedOrderId: orderId,
                matchReason: 'CustomerReceiptCode',
                matchedAt: now,
            });
            return { outcome: 'paid' };
        }

        await adminDb.collection('orders').doc(orderId).update({
            claimedMpesaReceipt: receipt,
            claimedReceiptBy: args.actorId,
            claimedReceiptAt: now,
            paymentStatus: 'Pending Verification',
            paymentVerificationWarning: `M-Pesa code ${receipt} paid KES ${amount}, order total is KES ${orderTotal}`,
            updatedAt: now,
        });
        return { outcome: 'pending', checking: false };
    }

    const update: Record<string, unknown> = {
        claimedMpesaReceipt: receipt,
        claimedReceiptBy: args.actorId,
        claimedReceiptAt: now,
        paymentStatus: 'Pending Verification',
        paymentFailureMessage: null,
        updatedAt: now,
    };
    if (order.status === 'Pending Payment' || !order.status) update.status = 'Pending Payment';

    let checking = false;
    if (transactionStatusConfigured()) {
        try {
            const data = await queryTransactionStatus({
                transactionId: receipt,
                remarks: `Order ${String(orderId).slice(0, 8)}`,
            });
            if (String(data?.ResponseCode) === '0') {
                checking = true;
                update.statusQueryConversationId = data.ConversationID || null;
                update.statusQueryOriginatorConversationId = data.OriginatorConversationID || null;
                update.statusQueryInitiatedAt = now;
                update.statusQueryInitiatedBy = args.actorId;
                update.statusQueryCode = receipt;
                update.manualVerificationAction = 'customer-claim-pending';
            }
        } catch (error) {
            console.warn('Transaction Status check skipped:', error);
        }
    }

    await adminDb.collection('orders').doc(orderId).update(update);
    return { outcome: 'pending', checking };
}

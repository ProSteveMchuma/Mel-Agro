import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase-admin';
import { verifySafaricomCallback } from '@/lib/safaricom-ips';
import { normalizeMpesaReceipt } from '@/lib/mpesa';
import { markOrderPaidWithReceipt } from '@/lib/mpesa-orders';
import { pickOrderForC2B, UNPAID_STATUSES, type C2BOrderCandidate } from '@/lib/c2b-match';

export async function POST(request: Request) {
    const ipCheck = verifySafaricomCallback(request);
    if (!ipCheck.ok) {
        console.warn(`C2B Confirmation REJECTED — ${ipCheck.reason}`);
        return NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    let payload: any;
    try {
        payload = await request.json();
    } catch {
        return NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    console.info('C2B confirmation received', {
        transactionIdSuffix: String(payload?.TransID || '').slice(-4),
        hasReference: Boolean(payload?.BillRefNumber),
    });

    try {
        const {
            TransactionType,
            TransID,
            TransAmount,
            BusinessShortCode,
            BillRefNumber,
            InvoiceNumber,
            OrgAccountBalance,
            ThirdPartyTransID,
            MSISDN,
            FirstName,
            MiddleName,
            LastName,
            TransTime,
        } = payload || {};

        const transID = normalizeMpesaReceipt(TransID);
        if (!transID) {
            return NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });
        }

        const dupSnap = await adminDb
            .collection('c2bPayments')
            .where('transID', '==', transID)
            .limit(1)
            .get();
        if (!dupSnap.empty) {
            console.log(`C2B idempotent skip — TransID ${transID} already recorded`);
            return NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });
        }

        const amount = Number(TransAmount) || 0;
        const phone = String(MSISDN || '').trim();
        const billRef = String(BillRefNumber || '').trim();

        let matchedOrderId: string | null = null;
        let matchReason: string | null = null;
        let candidateIds: string[] = [];

        // 1. Main path: the customer typed this M-Pesa code at checkout or on the order page.
        {
            const claimedSnap = await adminDb
                .collection('orders')
                .where('claimedMpesaReceipt', '==', transID)
                .limit(1)
                .get();
            if (!claimedSnap.empty && claimedSnap.docs[0].data()?.paymentStatus !== 'Paid') {
                matchedOrderId = claimedSnap.docs[0].id;
                matchReason = 'ClaimedReceipt=TransID';
            }
        }

        // 2. Paybill-style reference: the full order id typed as the account number.
        if (!matchedOrderId && billRef && !billRef.includes('/')) {
            try {
                const direct = await adminDb.collection('orders').doc(billRef).get();
                const data = direct.data();
                if (direct.exists && data?.paymentStatus !== 'Paid' && data?.status !== 'Cancelled') {
                    matchedOrderId = direct.id;
                    matchReason = 'BillRefNumber=fullOrderId';
                }
            } catch { /* not a valid document id */ }
        }

        // 3. Fallback when no code was typed: match recent unpaid orders by phone + exact amount.
        if (!matchedOrderId) {
            const openSnap = await adminDb
                .collection('orders')
                .where('paymentStatus', 'in', UNPAID_STATUSES)
                .limit(500)
                .get();
            const match = pickOrderForC2B(
                { amount, msisdn: phone, firstName: FirstName || null, billRef },
                openSnap.docs.map(d => ({ id: d.id, ...(d.data() as Omit<C2BOrderCandidate, 'id'>) })),
            );
            matchedOrderId = match.orderId;
            matchReason = match.reason;
            if (match.orderId === null) candidateIds = match.candidateIds || [];
        }

        const c2bRef = await adminDb.collection('c2bPayments').add({
            transID,
            transactionType: TransactionType || null,
            amount,
            shortCode: String(BusinessShortCode || ''),
            billRefNumber: billRef,
            invoiceNumber: InvoiceNumber || null,
            orgAccountBalance: OrgAccountBalance || null,
            thirdPartyTransID: ThirdPartyTransID || null,
            phone,
            firstName: FirstName || null,
            middleName: MiddleName || null,
            lastName: LastName || null,
            transTime: TransTime || null,
            matchedOrderId,
            matchReason,
            candidateOrderIds: candidateIds,
            status: matchedOrderId ? 'Matched' : 'Unmatched',
            recordedAt: new Date().toISOString(),
            raw: payload,
        });

        if (matchedOrderId) {
            const orderSnap = await adminDb.collection('orders').doc(matchedOrderId).get();
            const orderData = orderSnap.data();

            if (orderData && orderData.paymentStatus !== 'Paid') {
                const paidInFull = amount + 1 > (Number(orderData.total) || 0);
                if (!paidInFull) {
                    await c2bRef.update({ status: 'Unmatched', matchReason: `${matchReason}:Underpaid`, matchedOrderId: null, candidateOrderIds: [matchedOrderId] });
                } else {
                    await markOrderPaidWithReceipt({
                        orderId: matchedOrderId,
                        order: orderData,
                        receipt: transID,
                        amountPaid: amount,
                        phone: orderData.phone || phone,
                        transactionDate: TransTime ? String(TransTime) : undefined,
                        paymentMethod: 'M-Pesa Till (C2B)',
                        paymentResolvedVia: `C2B_AUTO_${matchReason}`,
                        recordedBy: 'System (C2B Auto-Match)',
                        extraOrderFields: { mpesaPayerPhoneMasked: phone || null },
                    });
                }
            }
        } else {
            console.info('C2B payment left for admin to link', { reason: matchReason, candidates: candidateIds.length });
        }

        return NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    } catch (error) {
        console.error('C2B Confirmation Error:', error);
        return NextResponse.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }
}

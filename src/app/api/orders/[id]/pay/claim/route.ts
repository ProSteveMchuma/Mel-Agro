import { NextResponse } from 'next/server';
import { isValidMpesaReceipt, normalizeMpesaReceipt } from '@/lib/mpesa';
import { resolveClaimedReceipt } from '@/lib/receipt-claim-server';
import { enforceRateLimit } from '@/lib/request-guard';
import { authorizeOrderAction } from '@/lib/order-access-server';

export async function POST(
    request: Request,
    context: { params: Promise<{ id: string }> },
) {
    const limited = enforceRateLimit(request, 'order-pay-claim', 8, 10 * 60_000);
    if (limited) return limited;

    try {
        const { id: orderId } = await context.params;
        const body = await request.json().catch(() => ({}));
        const accessToken = body.accessToken || body.t;
        const receipt = normalizeMpesaReceipt(body.transactionCode);

        const auth = await authorizeOrderAction({
            request,
            orderId,
            action: 'pay',
            accessToken,
        });
        if (!auth.ok) {
            return NextResponse.json({ success: false, message: auth.message }, { status: auth.status });
        }

        if (!isValidMpesaReceipt(receipt)) {
            return NextResponse.json({
                success: false,
                message: 'Enter a valid M-Pesa code from your SMS, e.g. TJK7H8K9L0',
            }, { status: 400 });
        }

        const order = auth.order.data;
        if (order.paymentStatus === 'Paid') {
            return NextResponse.json({ success: true, message: 'Order is already paid', alreadyPaid: true });
        }
        if (order.status === 'Cancelled') {
            return NextResponse.json({ success: false, message: 'This order was cancelled' }, { status: 409 });
        }

        const result = await resolveClaimedReceipt({
            orderId,
            order,
            receipt,
            actorId: null,
            recordedBy: 'Customer order link',
            resolvedVia: 'ORDER_LINK_RECEIPT_C2B',
        });
        if (result.outcome === 'conflict') {
            return NextResponse.json({ success: false, message: result.message }, { status: 409 });
        }
        if (result.outcome === 'paid') {
            return NextResponse.json({ success: true, message: 'Payment confirmed' });
        }

        return NextResponse.json({
            success: true,
            pending: true,
            message: 'Code submitted for verification. We will confirm shortly.',
        });
    } catch (error: any) {
        console.error('[order-pay-claim]', error);
        return NextResponse.json({ success: false, message: error?.message || 'Claim failed' }, { status: 500 });
    }
}

import { NextResponse } from 'next/server';
import { adminDb } from '@/lib/firebase-admin';
import { requirePermission } from '@/lib/auth-server';
import { registerC2BUrls } from '@/lib/mpesa-server';
import { C2B_CONFIRMATION_PATH, C2B_VALIDATION_PATH, forbiddenC2BUrlWord } from '@/lib/c2b-match';

export async function POST(request: Request) {
    try {
        const auth = await requirePermission(request, 'payments.manage');
        if (!auth.ok) {
            return NextResponse.json({ success: false, message: auth.message }, { status: 401 });
        }

        const body = await request.json().catch(() => ({}));
        const baseUrl = String(body.baseUrl || process.env.NEXT_PUBLIC_BASE_URL || '').trim();
        const responseType = body.responseType === 'Cancelled' ? 'Cancelled' : 'Completed';

        if (!baseUrl) {
            return NextResponse.json(
                { success: false, message: 'baseUrl required (or set NEXT_PUBLIC_BASE_URL)' },
                { status: 400 }
            );
        }
        let callbackOrigin: URL;
        try { callbackOrigin = new URL(baseUrl); } catch { return NextResponse.json({ success: false, message: 'Enter a valid deployed site URL.' }, { status: 400 }); }
        if (callbackOrigin.protocol !== 'https:' && process.env.MPESA_ENV === 'production') return NextResponse.json({ success: false, message: 'Production callback URLs must use HTTPS.' }, { status: 400 });
        if (callbackOrigin.username || callbackOrigin.password || callbackOrigin.pathname !== '/' || callbackOrigin.search || callbackOrigin.hash) return NextResponse.json({ success: false, message: 'Enter only the site origin, for example https://melagri.com.' }, { status: 400 });

        const origin = baseUrl.replace(/\/$/, '');
        const confirmationURL = `${origin}${C2B_CONFIRMATION_PATH}`;
        const validationURL = `${origin}${C2B_VALIDATION_PATH}`;
        const blockedWord = forbiddenC2BUrlWord(confirmationURL) || forbiddenC2BUrlWord(validationURL);
        if (blockedWord) {
            return NextResponse.json({ success: false, message: `Safaricom rejects callback URLs containing "${blockedWord}". Use a different domain.` }, { status: 400 });
        }
        // Till (Buy Goods) callbacks are registered on the store number, which can differ from the STK shortcode.
        const requestedShortCode = String(body.shortCode || '').replace(/\D/g, '');
        const shortCode = requestedShortCode || process.env.MPESA_C2B_SHORTCODE || process.env.MPESA_SHORTCODE || '';

        if (!process.env.MPESA_CONSUMER_KEY) {
            return NextResponse.json({
                success: false,
                message: 'M-Pesa not configured',
            }, { status: 503 });
        }

        const data = await registerC2BUrls({
            confirmationURL,
            validationURL,
            responseType,
            shortCode,
        });

        const success = data.ResponseCode === '0' || data.ResponseDescription?.toLowerCase().includes('success');

        await adminDb.collection('mpesaConfig').doc('c2b').set({
            confirmationURL,
            validationURL,
            responseType,
            shortCode,
            registeredAt: new Date().toISOString(),
            registeredBy: auth.uid,
            registeredByEmail: auth.email,
            response: data,
            success,
        }, { merge: true });

        return NextResponse.json({
            success,
            message: registrationMessage(data, success),
            confirmationURL,
            validationURL,
            providerCode: data.ResponseCode || null,
        }, { status: success ? 200 : 400 });
    } catch (error: any) {
        console.error('C2B Register Error:', error);
        return NextResponse.json(
            { success: false, message: error?.message || 'Internal Server Error' },
            { status: 500 }
        );
    }
}

export async function GET(request: Request) {
    const auth = await requirePermission(request, 'payments.manage');
    if (!auth.ok) {
        return NextResponse.json({ success: false, message: auth.message }, { status: 401 });
    }

    try {
        const snap = await adminDb.collection('mpesaConfig').doc('c2b').get();
        if (!snap.exists) {
            return NextResponse.json({ success: true, registered: false });
        }
        const saved = snap.data() || {};
        return NextResponse.json({
            success: true,
            registered: true,
            confirmationURL: saved.confirmationURL || null,
            validationURL: saved.validationURL || null,
            responseType: saved.responseType || null,
            shortCode: saved.shortCode || null,
            urlBlockedBySafaricom: Boolean(forbiddenC2BUrlWord(String(saved.confirmationURL || '')) || forbiddenC2BUrlWord(String(saved.validationURL || ''))),
            providerMessage: saved.response?.ResponseDescription || saved.response?.errorMessage || null,
            registeredAt: saved.registeredAt || null,
            registrationSuccessful: saved.success === true,
            environment: process.env.MPESA_ENV === 'production' ? 'production' : 'sandbox',
            configured: {
                consumerCredentials: Boolean(process.env.MPESA_CONSUMER_KEY && process.env.MPESA_CONSUMER_SECRET),
                stkPush: Boolean(process.env.MPESA_SHORTCODE && process.env.MPESA_PASSKEY),
                tillNumber: Boolean(process.env.MPESA_TILL_NUMBER),
                c2bShortCode: Boolean(process.env.MPESA_C2B_SHORTCODE),
                transactionStatusApi: Boolean(process.env.MPESA_INITIATOR_NAME && process.env.MPESA_INITIATOR_PASSWORD),
            },
        });
    } catch (error: any) {
        return NextResponse.json(
            { success: false, message: error?.message || 'Internal Server Error' },
            { status: 500 }
        );
    }
}

function registrationMessage(data: any, success: boolean): string {
    const base = data?.ResponseDescription || data?.errorMessage || (success ? 'C2B URLs registered' : 'Registration may have failed');
    if (success) return base;
    if (/duplicate|already/i.test(String(base))) {
        return `${base}. In production Safaricom keeps the first URLs registered on a shortcode: delete them in the Daraja portal (Self Services > URL Management) or ask apisupport@safaricom.co.ke, then register again.`;
    }
    return base;
}

import { createHash } from 'node:crypto';

export { C2B_FORBIDDEN_URL_WORDS, C2B_CONFIRMATION_PATH, C2B_VALIDATION_PATH, forbiddenC2BUrlWord } from './c2b-paths.ts';

/**
 * Pure helpers for matching a Safaricom C2B (Till / Buy Goods) confirmation
 * to an unpaid order. Kept free of Firebase so they can be unit tested.
 *
 * Things to know about Buy Goods confirmations:
 * - The customer types no account number, so BillRefNumber is usually empty.
 * - C2B v2 masks MSISDN, e.g. "2547*****126"; v1 sends a SHA-256 hash.
 *   Neither can be compared to an order phone with a plain string match.
 */

export type C2BPhone =
    | { kind: 'full'; last9: string }
    | { kind: 'masked'; prefix: string; suffix: string }
    | { kind: 'hashed'; hash: string }
    | { kind: 'none' };

/** Understand the MSISDN field of a C2B confirmation in any of its formats. */
export function parseC2BPhone(raw: unknown): C2BPhone {
    const value = String(raw ?? '').trim();
    if (!value) return { kind: 'none' };

    if (/^[a-f0-9]{64}$/i.test(value)) return { kind: 'hashed', hash: value.toLowerCase() };

    if (/[*xX•]/.test(value)) {
        const match = value.match(/^\+?(\d*)[*xX•\s]+(\d*)$/);
        if (!match) return { kind: 'none' };
        let prefix = match[1];
        const suffix = match[2];
        // Express the visible prefix relative to the 9-digit national number.
        if (prefix.startsWith('254')) prefix = prefix.slice(3);
        else if (prefix.startsWith('0')) prefix = prefix.slice(1);
        if (!prefix && !suffix) return { kind: 'none' };
        return { kind: 'masked', prefix, suffix };
    }

    const digits = value.replace(/\D/g, '');
    if (digits.length < 9) return { kind: 'none' };
    return { kind: 'full', last9: digits.slice(-9) };
}

function last9(raw: unknown): string {
    const digits = String(raw ?? '').replace(/\D/g, '');
    return digits.length >= 9 ? digits.slice(-9) : '';
}

/** 'exact' for a full or hashed number, 'partial' for a masked one. */
export function phoneMatches(c2b: C2BPhone, orderPhone: unknown): 'exact' | 'partial' | null {
    const key = last9(orderPhone);
    if (!key) return null;
    switch (c2b.kind) {
        case 'full':
            return c2b.last9 === key ? 'exact' : null;
        case 'hashed': {
            const candidates = [`254${key}`, `0${key}`, `+254${key}`, key];
            return candidates.some(c => createHash('sha256').update(c).digest('hex') === c2b.hash) ? 'exact' : null;
        }
        case 'masked': {
            // Need at least a few visible digits before trusting a masked match.
            if (c2b.prefix.length + c2b.suffix.length < 3) return null;
            return key.startsWith(c2b.prefix) && key.endsWith(c2b.suffix) ? 'partial' : null;
        }
        default:
            return null;
    }
}

function firstToken(value: unknown): string {
    return String(value ?? '').trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z]/g, '') || '';
}

export type C2BOrderCandidate = {
    id: string;
    phone?: string | null;
    phoneKey?: string | null;
    total?: number | string | null;
    userName?: string | null;
    createdAt?: string | null;
    paymentStatus?: string | null;
    status?: string | null;
};

export type C2BPaymentInput = {
    amount: number;
    msisdn: unknown;
    firstName?: string | null;
    billRef?: string | null;
    paidAt?: Date;
};

export type C2BMatch =
    | { orderId: string; reason: string }
    | { orderId: null; reason: string; candidateIds?: string[] };

export const UNPAID_STATUSES = ['Unpaid', 'Failed', 'Pending Verification', 'Pending WhatsApp'];

/** How far back an unpaid order may be and still be matched by phone and amount. */
export const C2B_MATCH_WINDOW_DAYS = 14;

export function isMatchableOrder(order: C2BOrderCandidate, now: Date = new Date()): boolean {
    if (order.paymentStatus === 'Paid') return false;
    if (order.status === 'Cancelled') return false;
    if (order.createdAt) {
        const created = Date.parse(order.createdAt);
        if (Number.isFinite(created) && now.getTime() - created > C2B_MATCH_WINDOW_DAYS * 86_400_000) return false;
    }
    return true;
}

/**
 * Pick the single unpaid order that a till payment belongs to, by
 * order reference, then phone + exact amount. When more than one order
 * fits, the customer's first name breaks the tie; otherwise nothing is
 * matched and an admin links it by hand, so a payment never lands on
 * the wrong order.
 */
export function pickOrderForC2B(payment: C2BPaymentInput, orders: C2BOrderCandidate[]): C2BMatch {
    const now = payment.paidAt || new Date();
    const open = orders.filter(o => isMatchableOrder(o, now));
    const amount = Number(payment.amount) || 0;

    const ref = String(payment.billRef || '').trim().toLowerCase().replace(/^#/, '');
    if (ref.length >= 6) {
        const byRef = open.filter(o => o.id.toLowerCase() === ref || o.id.toLowerCase().startsWith(ref));
        if (byRef.length === 1) return { orderId: byRef[0].id, reason: 'BillRefNumber=orderId' };
    }

    if (amount <= 0) return { orderId: null, reason: 'NoAmount' };
    const phone = parseC2BPhone(payment.msisdn);
    if (phone.kind === 'none') return { orderId: null, reason: 'NoPhone' };

    const sameAmount = open.filter(o => Math.abs((Number(o.total) || 0) - amount) < 1);
    const scored = sameAmount
        .map(o => ({ order: o, phone: phoneMatches(phone, o.phoneKey || o.phone) }))
        .filter(x => x.phone);

    if (scored.length === 0) return { orderId: null, reason: 'NoPhoneAmountMatch' };

    const exact = scored.filter(x => x.phone === 'exact');
    const pool = exact.length ? exact : scored;
    const label = exact.length ? 'Phone+Amount' : 'MaskedPhone+Amount';
    if (pool.length === 1) return { orderId: pool[0].order.id, reason: label };

    const name = firstToken(payment.firstName);
    if (name) {
        const named = pool.filter(x => firstToken(x.order.userName) === name);
        if (named.length === 1) return { orderId: named[0].order.id, reason: `${label}+FirstName` };
    }

    return { orderId: null, reason: 'Ambiguous', candidateIds: pool.map(x => x.order.id) };
}

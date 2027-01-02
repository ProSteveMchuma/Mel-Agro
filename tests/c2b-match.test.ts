import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
    C2B_CONFIRMATION_PATH,
    C2B_VALIDATION_PATH,
    forbiddenC2BUrlWord,
    parseC2BPhone,
    phoneMatches,
    pickOrderForC2B,
} from '../src/lib/c2b-match.ts';

const now = new Date('2026-12-13T08:00:00Z');
const recent = '2026-12-13T07:30:00Z';

test('registered C2B paths avoid words Daraja blocks', () => {
    assert.equal(forbiddenC2BUrlWord(`https://www.melagri.com${C2B_CONFIRMATION_PATH}`), null);
    assert.equal(forbiddenC2BUrlWord(`https://www.melagri.com${C2B_VALIDATION_PATH}`), null);
    assert.equal(forbiddenC2BUrlWord('https://www.melagri.com/api/payment/mpesa/c2b-confirmation'), 'mpesa');
});

test('parses full, masked and hashed MSISDN', () => {
    assert.deepEqual(parseC2BPhone('254712345678'), { kind: 'full', last9: '712345678' });
    assert.deepEqual(parseC2BPhone('2547*****678'), { kind: 'masked', prefix: '7', suffix: '678' });
    assert.deepEqual(parseC2BPhone('0712***678'), { kind: 'masked', prefix: '712', suffix: '678' });
    const hash = createHash('sha256').update('254712345678').digest('hex');
    assert.deepEqual(parseC2BPhone(hash), { kind: 'hashed', hash });
    assert.deepEqual(parseC2BPhone(''), { kind: 'none' });
});

test('matches order phones in any stored format', () => {
    assert.equal(phoneMatches(parseC2BPhone('254712345678'), '0712345678'), 'exact');
    assert.equal(phoneMatches(parseC2BPhone('2547*****678'), '+254712345678'), 'partial');
    assert.equal(phoneMatches(parseC2BPhone('2547*****678'), '0712345679'), null);
    const hash = createHash('sha256').update('254712345678').digest('hex');
    assert.equal(phoneMatches(parseC2BPhone(hash), '0712345678'), 'exact');
});

test('matches a till payment to the one unpaid order with that phone and amount', () => {
    const match = pickOrderForC2B(
        { amount: 2450, msisdn: '2547*****678', firstName: 'Jane', paidAt: now },
        [
            { id: 'a', phone: '0712345678', total: 2450, createdAt: recent, paymentStatus: 'Pending Verification' },
            { id: 'b', phone: '0722000111', total: 2450, createdAt: recent, paymentStatus: 'Unpaid' },
            { id: 'c', phone: '0712345678', total: 900, createdAt: recent, paymentStatus: 'Unpaid' },
        ],
    );
    assert.deepEqual(match, { orderId: 'a', reason: 'MaskedPhone+Amount' });
});

test('uses first name to break a tie, and refuses to guess otherwise', () => {
    const orders = [
        { id: 'a', phone: '0712345678', total: 1000, createdAt: recent, paymentStatus: 'Unpaid', userName: 'Jane Wanjiru' },
        { id: 'b', phone: '0712000678', total: 1000, createdAt: recent, paymentStatus: 'Unpaid', userName: 'Peter Otieno' },
    ];
    assert.deepEqual(
        pickOrderForC2B({ amount: 1000, msisdn: '2547*****678', firstName: 'PETER', paidAt: now }, orders),
        { orderId: 'b', reason: 'MaskedPhone+Amount+FirstName' },
    );
    const ambiguous = pickOrderForC2B({ amount: 1000, msisdn: '2547*****678', firstName: 'Mary', paidAt: now }, orders);
    assert.equal(ambiguous.orderId, null);
    assert.equal(ambiguous.reason, 'Ambiguous');
});

test('ignores paid, cancelled and stale orders', () => {
    const match = pickOrderForC2B(
        { amount: 500, msisdn: '254712345678', paidAt: now },
        [
            { id: 'paid', phone: '0712345678', total: 500, createdAt: recent, paymentStatus: 'Paid' },
            { id: 'cancelled', phone: '0712345678', total: 500, createdAt: recent, paymentStatus: 'Unpaid', status: 'Cancelled' },
            { id: 'old', phone: '0712345678', total: 500, createdAt: '2026-10-01T00:00:00Z', paymentStatus: 'Unpaid' },
        ],
    );
    assert.equal(match.orderId, null);
});

test('matches an order reference typed as the account number', () => {
    const match = pickOrderForC2B(
        { amount: 300, msisdn: '', billRef: 'aPIIv5MJ', paidAt: now },
        [{ id: 'aPIIv5MJMuIETPeTJNVu', total: 300, createdAt: recent, paymentStatus: 'Unpaid' }],
    );
    assert.deepEqual(match, { orderId: 'aPIIv5MJMuIETPeTJNVu', reason: 'BillRefNumber=orderId' });
});

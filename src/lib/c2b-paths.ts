/** Daraja refuses Register URL calls whose URLs contain these words. */
export const C2B_FORBIDDEN_URL_WORDS = ['mpesa', 'm-pesa', 'safaricom', 'exe', 'exec', 'cmd', 'sql', 'query'];

/** Paths registered with Daraja. They must not contain any forbidden word. */
export const C2B_CONFIRMATION_PATH = '/api/payments/till/confirmation';
export const C2B_VALIDATION_PATH = '/api/payments/till/validation';

export function forbiddenC2BUrlWord(url: string): string | null {
    const lower = String(url || '').toLowerCase();
    return C2B_FORBIDDEN_URL_WORDS.find(word => lower.includes(word)) || null;
}

import React from 'react';

/** Mel-Agri brand greens, matching --primary-green and the logo mark. */
export const BRAND_DARK_GREEN = '#166534';
export const BRAND_GREEN = '#16a34a';

interface DocumentBrandMarkProps {
    className?: string;
}

/**
 * Print-safe Mel-Agri logo for A4 documents (reports, invoices, delivery notes).
 *
 * Unlike the site <Logo />, it has no rotation, drop shadow, scale transform or
 * pulsing dot, and the wordmark is set in brand green rather than near-black, so
 * it prints crisply and consistently in colour and stays legible in greyscale.
 */
export function DocumentBrandMark({ className = '' }: DocumentBrandMarkProps) {
    return (
        <div className={`print-exact flex items-center gap-2.5 ${className}`}>
            <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true" className="shrink-0">
                <rect x="0" y="0" width="40" height="40" rx="11" fill={BRAND_GREEN} />
                <path
                    d="M20 31C20 31 20 22.5 25.5 18.5C27.8 16.8 30 16.3 30 13C30 10.8 27.8 10.8 27.8 10.8C27.8 10.8 20 10.8 20 18.5C20 10.8 12.2 10.8 12.2 10.8C12.2 10.8 10 10.8 10 13C10 16.3 12.2 16.8 14.5 18.5C20 22.5 20 31 20 31Z"
                    fill="#ffffff"
                />
            </svg>
            <div className="flex flex-col leading-none">
                <span className="text-2xl font-black uppercase tracking-tighter" style={{ color: BRAND_DARK_GREEN }}>
                    Mel<span style={{ color: BRAND_GREEN }}>-Agri</span>
                </span>
                <span className="mt-0.5 text-[8px] font-bold uppercase tracking-[0.3em]" style={{ color: BRAND_GREEN }}>
                    Premium Agriculture
                </span>
            </div>
        </div>
    );
}

export default DocumentBrandMark;

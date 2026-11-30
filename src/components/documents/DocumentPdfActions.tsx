'use client';

import { useState } from 'react';
import { toast } from 'react-hot-toast';
import type { Order } from '@/types';
import { useSettings } from '@/context/SettingsContext';
import { resolveDocumentBranding } from '@/lib/document-branding';

export type OrderDocumentKind = 'invoice' | 'delivery-note';

const LABEL: Record<OrderDocumentKind, string> = { invoice: 'invoice', 'delivery-note': 'delivery note' };

/**
 * Download / print buttons for an order document. Both use a generated A4 PDF,
 * so what comes out of the printer never includes the website around it.
 */
export function DocumentPdfActions({ kind, order, className = '', tone = 'light' }: { kind: OrderDocumentKind; order: Order; className?: string; tone?: 'light' | 'dark' }) {
    const { general, tax, documents } = useSettings();
    const [busy, setBusy] = useState<'download' | 'print' | null>(null);

    const build = async () => {
        const brand = resolveDocumentBranding({
            companyName: general.companyName,
            address: general.address,
            supportPhone: general.supportPhone,
            supportEmail: general.supportEmail,
            websiteUrl: general.websiteUrl,
            taxId: tax.taxId,
            logoUrl: general.logoUrl,
        });
        const { buildInvoicePdf, buildDeliveryNotePdf } = await import('@/lib/pdf/order-pdfs');
        const input = { order, brand, tax, settings: documents };
        return kind === 'invoice' ? buildInvoicePdf(input) : buildDeliveryNotePdf(input);
    };

    const run = async (action: 'download' | 'print') => {
        setBusy(action);
        try {
            const doc = await build();
            const { savePdf, printPdf } = await import('@/lib/pdf/pdf-output');
            if (action === 'download') savePdf(doc, `Mel-Agri-${kind}-${String(order.id).slice(0, 10)}`);
            else printPdf(doc);
        } catch (error) {
            console.error(error);
            toast.error(`Could not build the ${LABEL[kind]} PDF. Please try again.`);
        } finally {
            setBusy(null);
        }
    };

    const secondary = tone === 'dark'
        ? 'border border-white/30 text-white hover:bg-white/10'
        : 'border border-gray-300 bg-white text-gray-900 hover:bg-gray-50';

    return (
        <div className={`flex flex-wrap items-center gap-2 print:hidden ${className}`}>
            <button type="button" disabled={busy !== null} onClick={() => run('download')} className="min-h-11 rounded-xl bg-green-700 px-5 text-sm font-bold text-white hover:bg-green-800 disabled:opacity-60">
                {busy === 'download' ? 'Preparing PDF…' : 'Download PDF'}
            </button>
            <button type="button" disabled={busy !== null} onClick={() => run('print')} className={`min-h-11 rounded-xl px-5 text-sm font-bold disabled:opacity-60 ${secondary}`}>
                {busy === 'print' ? 'Preparing…' : 'Print'}
            </button>
        </div>
    );
}

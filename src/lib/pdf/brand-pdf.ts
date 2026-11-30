// Shared Mel-Agri branding for generated A4 PDFs (invoices, delivery notes,
// sales reports). Documents are drawn directly with jsPDF, so the output never
// depends on the screen layout, browser zoom, or print settings.
import type { jsPDF } from 'jspdf';

export type RGB = [number, number, number];
export const BRAND = {
    dark: [22, 101, 52] as RGB, // #166534
    green: [22, 163, 74] as RGB, // #16a34a
    tint: [240, 253, 244] as RGB, // #f0fdf4
    text: [31, 41, 55] as RGB, // #1f2937
    muted: [107, 114, 128] as RGB, // #6b7280
    rule: [229, 231, 235] as RGB, // #e5e7eb
    zebra: [249, 250, 251] as RGB, // #f9fafb
    orange: [249, 115, 22] as RGB,
};

export const PAGE = { margin: 14, width: 210, height: 297 };

export type DocumentBrand = {
    companyName: string;
    address: string;
    supportPhone: string;
    supportEmail: string;
    websiteUrl: string;
    taxId?: string;
    logoUrl?: string;
};

export const kes = (value: number) => `KES ${Math.round(Number(value) || 0).toLocaleString('en-KE')}`;
export const shortDate = (value: string | Date) =>
    new Date(value).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Africa/Nairobi' });
export const dateTime = (value: string | Date) =>
    new Date(value).toLocaleString('en-KE', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Nairobi' });

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="256" height="256"><rect width="40" height="40" rx="11" fill="#16a34a"/><path d="M20 31C20 31 20 22.5 25.5 18.5C27.8 16.8 30 16.3 30 13C30 10.8 27.8 10.8 27.8 10.8C27.8 10.8 20 10.8 20 18.5C20 10.8 12.2 10.8 12.2 10.8C12.2 10.8 10 10.8 10 13C10 16.3 12.2 16.8 14.5 18.5C20 22.5 20 31 20 31Z" fill="#fff"/></svg>`;

let iconCache: Promise<string | null> | null = null;

function rasterise(src: string, size = 256): Promise<string | null> {
    return new Promise((resolve) => {
        if (typeof document === 'undefined') return resolve(null);
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1;
                canvas.width = Math.round(size * Math.max(1, ratio));
                canvas.height = Math.round(canvas.width / ratio);
                const ctx = canvas.getContext('2d');
                if (!ctx) return resolve(null);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL('image/png'));
            } catch {
                resolve(null); // tainted canvas (logo host without CORS)
            }
        };
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

/** The Mel-Agri leaf icon as a PNG data URL (cached). */
export function brandIcon(): Promise<string | null> {
    iconCache ??= rasterise(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(ICON_SVG)}`);
    return iconCache;
}

/** A custom logo from settings, as PNG data URL with its aspect ratio, or null. */
export async function customLogo(url?: string): Promise<{ data: string; ratio: number } | null> {
    if (!url) return null;
    const data = await rasterise(url, 600);
    if (!data) return null;
    const ratio = await new Promise<number>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth / Math.max(1, img.naturalHeight));
        img.onerror = () => resolve(3);
        img.src = data;
    });
    return { data, ratio };
}

export async function newA4(): Promise<jsPDF> {
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    doc.setFont('helvetica', 'normal');
    doc.setLineHeightFactor(1.25);
    return doc;
}

export function setText(doc: jsPDF, size: number, color: RGB = BRAND.text, style: 'normal' | 'bold' = 'normal') {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
}

/** Logo (custom image, or the Mel-Agri mark and wordmark) at x,y. Returns its height in mm. */
export async function drawLogo(doc: jsPDF, x: number, y: number, brand: DocumentBrand, showLogo = true): Promise<number> {
    if (!showLogo) return 0;
    const custom = await customLogo(brand.logoUrl);
    if (custom) {
        const h = 12;
        const w = Math.min(60, h * custom.ratio);
        doc.addImage(custom.data, 'PNG', x, y, w, w / custom.ratio);
        return w / custom.ratio;
    }
    const icon = await brandIcon();
    if (icon) doc.addImage(icon, 'PNG', x, y, 11, 11);
    else {
        doc.setFillColor(...BRAND.green);
        doc.roundedRect(x, y, 11, 11, 3, 3, 'F');
    }
    setText(doc, 17, BRAND.dark, 'bold');
    doc.text('MEL', x + 13.5, y + 7);
    const melWidth = doc.getTextWidth('MEL');
    doc.setTextColor(...BRAND.green);
    doc.text('-AGRI', x + 13.5 + melWidth, y + 7);
    setText(doc, 5.6, BRAND.green, 'bold');
    doc.setCharSpace(1.1);
    doc.text('PREMIUM AGRICULTURE', x + 13.7, y + 10.6);
    doc.setCharSpace(0);
    return 11;
}

/**
 * Standard document header: logo + company block on the left, title block on
 * the right, then a brand-green rule. Returns the y where content starts.
 */
export async function drawHeader(
    doc: jsPDF,
    opts: { brand: DocumentBrand; title: string; titleColor?: RGB; lines: string[]; showLogo?: boolean },
): Promise<number> {
    const { margin, width } = PAGE;
    const right = width - margin;
    let y = margin;
    const logoH = await drawLogo(doc, margin, y, opts.brand, opts.showLogo !== false);
    let leftY = y + (logoH ? logoH + 5 : 0);
    setText(doc, 10, BRAND.dark, 'bold');
    doc.text(opts.brand.companyName, margin, leftY);
    leftY += 4.4;
    setText(doc, 8, BRAND.muted);
    const contact = [
        ...doc.splitTextToSize(opts.brand.address, 80) as string[],
        [opts.brand.supportPhone, opts.brand.supportEmail].filter(Boolean).join('  |  '),
        opts.brand.websiteUrl,
        opts.brand.taxId ? `KRA PIN: ${opts.brand.taxId}` : '',
    ].filter(Boolean);
    for (const line of contact) {
        doc.text(line, margin, leftY);
        leftY += 3.8;
    }

    setText(doc, 22, opts.titleColor || BRAND.dark, 'bold');
    doc.text(opts.title.toUpperCase(), right, y + 8, { align: 'right' });
    let rightY = y + 14;
    setText(doc, 8.5, BRAND.text);
    for (const line of opts.lines) {
        doc.text(line, right, rightY, { align: 'right' });
        rightY += 4.2;
    }

    y = Math.max(leftY, rightY) + 2;
    doc.setDrawColor(...BRAND.green);
    doc.setLineWidth(0.9);
    doc.line(margin, y, right, y);
    return y + 7;
}

/** Section heading with a green accent bar. Returns the y below it. */
export function sectionTitle(doc: jsPDF, text: string, y: number): number {
    doc.setFillColor(...BRAND.green);
    doc.rect(PAGE.margin, y - 3.6, 1.2, 4.6, 'F');
    setText(doc, 10.5, BRAND.dark, 'bold');
    doc.text(text.toUpperCase(), PAGE.margin + 3.5, y);
    return y + 4;
}

/** Page x of y, generated stamp and a confidentiality line on every page. */
export function drawFooters(doc: jsPDF, left: string) {
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
        doc.setPage(i);
        const y = PAGE.height - 8;
        doc.setDrawColor(...BRAND.rule);
        doc.setLineWidth(0.2);
        doc.line(PAGE.margin, y - 4, PAGE.width - PAGE.margin, y - 4);
        setText(doc, 7, BRAND.muted);
        doc.text(left, PAGE.margin, y);
        doc.text(`Page ${i} of ${pages}`, PAGE.width - PAGE.margin, y, { align: 'right' });
    }
}

/** Ensure `needed` mm fit on this page, else add a page. Returns the y to draw at. */
export function ensureSpace(doc: jsPDF, y: number, needed: number): number {
    if (y + needed <= PAGE.height - 18) return y;
    doc.addPage();
    return PAGE.margin + 4;
}

/** Common jspdf-autotable styling. */
export function tableTheme() {
    return {
        theme: 'plain' as const,
        margin: { left: PAGE.margin, right: PAGE.margin, bottom: 18, top: PAGE.margin + 2 },
        styles: { font: 'helvetica', fontSize: 8.5, cellPadding: { top: 2, bottom: 2, left: 2.2, right: 2.2 }, textColor: BRAND.text, lineColor: BRAND.rule, lineWidth: { bottom: 0.15 } },
        headStyles: { fillColor: BRAND.dark, textColor: [255, 255, 255] as RGB, fontStyle: 'bold' as const, lineWidth: 0 },
        alternateRowStyles: { fillColor: BRAND.zebra },
        footStyles: { fillColor: BRAND.tint, textColor: BRAND.dark, fontStyle: 'bold' as const },
        rowPageBreak: 'avoid' as const,
        showHead: 'everyPage' as const,
    };
}

export function hexToRgb(hex: string | undefined, fallback: RGB): RGB {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return fallback;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

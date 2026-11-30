// Invoice and delivery note PDFs, drawn with jsPDF so they print the same on
// every device instead of capturing the web page.
import type { jsPDF } from 'jspdf';
import type { Order } from '@/types';
import { computeOrderDocumentTotals, type TaxSettingsLike } from '@/lib/document-totals';
import { DEFAULT_DOCUMENT_SETTINGS, type DocumentTemplateSettings } from '@/lib/document-branding';
import { PICKUP_STORE, isPickupOrder } from '@/lib/pickup';
import {
    BRAND, PAGE, drawFooters, drawHeader, ensureSpace, hexToRgb, kes, newA4, sectionTitle, setText, shortDate, tableTheme,
    type DocumentBrand,
} from './brand-pdf';

export type OrderPdfInput = {
    order: Order;
    brand: DocumentBrand;
    tax?: TaxSettingsLike | null;
    settings?: Partial<DocumentTemplateSettings>;
};

const customerName = (order: Order) => (order.userName && order.userName !== 'User' ? order.userName : order.userEmail || 'Customer');
const itemName = (item: Order['items'][number]) => `${item.name}${item.selectedVariant?.name ? ` (${item.selectedVariant.name})` : ''}`;

/** Two labelled address/info blocks side by side. Returns the y below them. */
function infoColumns(doc: jsPDF, y: number, left: { title: string; lines: string[] }, right: { title: string; lines: Array<[string, string]> }) {
    const { margin, width } = PAGE;
    setText(doc, 7.5, BRAND.muted, 'bold');
    doc.text(left.title.toUpperCase(), margin, y);
    doc.text(right.title.toUpperCase(), width / 2 + 8, y);
    let ly = y + 5;
    left.lines.filter(Boolean).forEach((line, index) => {
        setText(doc, index === 0 ? 10 : 9, index === 0 ? BRAND.text : BRAND.muted, index === 0 ? 'bold' : 'normal');
        for (const part of doc.splitTextToSize(line, width / 2 - margin - 4) as string[]) {
            doc.text(part, margin, ly);
            ly += 4.4;
        }
    });
    let ry = y + 5;
    for (const [label, value] of right.lines) {
        if (!value) continue;
        setText(doc, 8.5, BRAND.muted);
        doc.text(label, width / 2 + 8, ry);
        setText(doc, 9, BRAND.text, 'bold');
        doc.text(value, width - margin, ry, { align: 'right' });
        ry += 5;
    }
    return Math.max(ly, ry) + 4;
}

export async function buildInvoicePdf({ order, brand, tax, settings }: OrderPdfInput): Promise<jsPDF> {
    const { default: autoTable } = await import('jspdf-autotable');
    const docSettings = { ...DEFAULT_DOCUMENT_SETTINGS, ...settings };
    const totals = computeOrderDocumentTotals(order, tax);
    const doc = await newA4();
    doc.setProperties({ title: `Invoice ${order.id}`, author: brand.companyName, subject: 'Invoice' });

    let y = await drawHeader(doc, {
        brand,
        title: docSettings.invoiceTitle || 'Invoice',
        titleColor: hexToRgb(docSettings.primaryColor, BRAND.dark),
        showLogo: docSettings.showLogo !== false,
        lines: [`Invoice no. ${String(order.id).slice(0, 12).toUpperCase()}`, `Date: ${shortDate(order.date)}`],
    });

    y = infoColumns(doc, y, {
        title: 'Bill to',
        lines: [customerName(order), order.userEmail && order.userEmail !== customerName(order) ? order.userEmail : '', order.phone || '', order.shippingAddress?.details || '', order.shippingAddress?.county || ''],
    }, {
        title: 'Details',
        lines: [
            ['Order', `#${order.id}`],
            ['Order status', order.status],
            ['Payment', order.paymentStatus || 'Unpaid'],
            ['Method', order.paymentMethod || ''],
            ['Reference', String((order as Order & { mpesaReceiptNumber?: string }).mpesaReceiptNumber || order.transactionId || '')],
        ],
    });

    autoTable(doc, {
        ...tableTheme(),
        startY: y,
        head: [['Item', 'Qty', 'Unit price', 'Amount']],
        body: (order.items || []).map((item) => [itemName(item), String(item.quantity), kes(Number(item.price)), kes(Number(item.price) * Number(item.quantity))]),
        columnStyles: { 1: { halign: 'center', cellWidth: 16 }, 2: { halign: 'right', cellWidth: 32 }, 3: { halign: 'right', cellWidth: 34, fontStyle: 'bold' } },
        headStyles: { ...tableTheme().headStyles, halign: 'left' },
        didParseCell: (data) => { if (data.section === 'head' && data.column.index > 0) data.cell.styles.halign = data.column.index === 1 ? 'center' : 'right'; },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

    const rows: Array<[string, string, boolean?]> = [['Subtotal', kes(totals.itemsSubtotal)]];
    if (totals.discount > 0) rows.push([`Discount${order.couponCode ? ` (${order.couponCode})` : ''}`, `- ${kes(totals.discount)}`]);
    if (totals.taxAmount > 0) rows.push([`${totals.taxLabel} incl.`, kes(totals.taxAmount)]);
    rows.push(['Shipping', totals.shipping === 0 ? 'Free' : kes(totals.shipping)]);
    y = ensureSpace(doc, y, rows.length * 6 + 18);
    const x0 = PAGE.width - PAGE.margin - 80;
    for (const [label, value] of rows) {
        setText(doc, 9, BRAND.muted);
        doc.text(label, x0, y);
        setText(doc, 9, BRAND.text);
        doc.text(value, PAGE.width - PAGE.margin, y, { align: 'right' });
        y += 6;
    }
    doc.setFillColor(...BRAND.tint);
    doc.setDrawColor(...BRAND.green);
    doc.setLineWidth(0.4);
    doc.roundedRect(x0 - 3, y - 4, 83, 10, 1.5, 1.5, 'FD');
    setText(doc, 11, BRAND.dark, 'bold');
    doc.text('Total', x0, y + 2.6);
    doc.text(kes(totals.total), PAGE.width - PAGE.margin - 1, y + 2.6, { align: 'right' });
    y += 12;
    if (totals.taxNote) {
        setText(doc, 7, BRAND.muted);
        doc.text(totals.taxNote, PAGE.width - PAGE.margin, y, { align: 'right' });
        y += 6;
    }

    const notes = [docSettings.footerText, docSettings.terms].filter(Boolean);
    if (notes.length) {
        y = ensureSpace(doc, y + 4, 24);
        y = sectionTitle(doc, 'Notes', y + 2);
        setText(doc, 8.5, BRAND.muted);
        for (const note of notes) {
            const lines = doc.splitTextToSize(String(note), PAGE.width - PAGE.margin * 2) as string[];
            doc.text(lines, PAGE.margin, y + 2);
            y += lines.length * 4 + 3;
        }
    }

    drawFooters(doc, `${brand.companyName}  |  ${brand.websiteUrl}  |  Invoice #${String(order.id).slice(0, 12)}`);
    return doc;
}

export async function buildDeliveryNotePdf({ order, brand, settings }: OrderPdfInput): Promise<jsPDF> {
    const { default: autoTable } = await import('jspdf-autotable');
    const docSettings = { ...DEFAULT_DOCUMENT_SETTINGS, ...settings };
    const pickup = isPickupOrder(order);
    const title = pickup ? 'Collection slip' : 'Delivery note';
    const doc = await newA4();
    doc.setProperties({ title: `${title} ${order.id}`, author: brand.companyName, subject: title });

    let y = await drawHeader(doc, {
        brand,
        title,
        titleColor: hexToRgb(docSettings.primaryColor, BRAND.dark),
        showLogo: docSettings.showLogo !== false,
        lines: [`Order #${String(order.id).slice(0, 12).toUpperCase()}`, `Date: ${shortDate(order.date)}`, pickup ? 'Store collection' : 'Standard delivery'],
    });

    y = infoColumns(doc, y, {
        title: pickup ? 'Collecting customer' : 'Deliver to',
        lines: pickup
            ? [customerName(order), order.phone || '', `Collect at: ${PICKUP_STORE.name}`, PICKUP_STORE.address]
            : [customerName(order), order.phone || '', order.shippingAddress?.details || 'Address not provided', order.shippingAddress?.county || ''],
    }, {
        title: pickup ? 'Fulfilment' : 'Shipping',
        lines: [
            ['Method', pickup ? 'Customer collects in person' : 'Standard delivery'],
            ['Carrier', pickup ? '' : order.tracking?.carrier || `${brand.companyName} Logistics`],
            ['Tracking no.', order.tracking?.trackingNumber || ''],
            ['Items', String((order.items || []).reduce((q, i) => q + (Number(i.quantity) || 0), 0))],
            ['Payment', order.paymentStatus || 'Unpaid'],
        ],
    });

    autoTable(doc, {
        ...tableTheme(),
        startY: y,
        head: [['Item', 'Qty ordered', pickup ? 'Qty issued' : 'Qty shipped', 'Checked']],
        body: (order.items || []).map((item) => [itemName(item), String(item.quantity), '', '']),
        styles: { ...tableTheme().styles, minCellHeight: 9, valign: 'middle' },
        columnStyles: { 1: { halign: 'center', cellWidth: 26 }, 2: { halign: 'center', cellWidth: 28 }, 3: { halign: 'center', cellWidth: 20 } },
        didParseCell: (data) => { if (data.section === 'head' && data.column.index > 0) data.cell.styles.halign = 'center'; },
        didDrawCell: (data) => {
            if (data.section !== 'body') return;
            if (data.column.index === 2) {
                doc.setDrawColor(...BRAND.muted);
                doc.setLineWidth(0.2);
                const cx = data.cell.x + data.cell.width / 2;
                doc.line(cx - 7, data.cell.y + data.cell.height - 2.5, cx + 7, data.cell.y + data.cell.height - 2.5);
            }
            if (data.column.index === 3) {
                doc.setDrawColor(...BRAND.muted);
                doc.setLineWidth(0.3);
                doc.rect(data.cell.x + data.cell.width / 2 - 2.5, data.cell.y + data.cell.height / 2 - 2.5, 5, 5);
            }
        },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 22;

    y = ensureSpace(doc, y, 40);
    const colW = (PAGE.width - PAGE.margin * 2 - 16) / 2;
    const signers = pickup ? ['Issued by', 'Collected by'] : ['Dispatched by', 'Received by'];
    signers.forEach((label, index) => {
        const x = PAGE.margin + index * (colW + 16);
        doc.setDrawColor(...BRAND.text);
        doc.setLineWidth(0.3);
        doc.line(x, y, x + colW, y);
        setText(doc, 8.5, BRAND.muted);
        doc.text(`${label}: name, signature and date`, x, y + 4.5);
        if (!pickup && index === 1) doc.text('Goods received in good order and condition.', x, y + 9);
    });
    y += 18;
    if (docSettings.footerText) {
        setText(doc, 8, BRAND.muted);
        doc.text(doc.splitTextToSize(docSettings.footerText, PAGE.width - PAGE.margin * 2) as string[], PAGE.width / 2, y, { align: 'center' });
    }

    drawFooters(doc, `${brand.companyName}  |  ${title} for order #${String(order.id).slice(0, 12)}`);
    return doc;
}

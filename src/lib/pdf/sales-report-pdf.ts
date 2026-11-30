import type { jsPDF } from 'jspdf';
import { changePct, type BreakdownRow, type SalesReport, type SalesSummary } from '@/lib/sales-report';
import {
    BRAND, PAGE, dateTime, drawFooters, drawHeader, ensureSpace, kes, newA4, sectionTitle, setText, shortDate, tableTheme,
    type DocumentBrand,
} from './brand-pdf';

type AutoTable = (doc: jsPDF, options: Record<string, unknown>) => void;
const lastY = (doc: jsPDF) => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
const count = (n: number) => Math.round(n).toLocaleString('en-KE');
const share = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '-');

function tiles(doc: jsPDF, y: number, summary: SalesSummary, previous: SalesSummary | null) {
    const items: Array<{ label: string; value: string; cur: number; prev?: number; highlight?: boolean; lowerIsBetter?: boolean }> = [
        { label: 'Net sales', value: kes(summary.netSales), cur: summary.netSales, prev: previous?.netSales, highlight: true },
        { label: 'Gross sales', value: kes(summary.grossSales), cur: summary.grossSales, prev: previous?.grossSales },
        { label: 'Refunds', value: kes(summary.refunds), cur: summary.refunds, prev: previous?.refunds, lowerIsBetter: true },
        { label: 'Avg. order value', value: kes(summary.averageOrderValue), cur: summary.averageOrderValue, prev: previous?.averageOrderValue },
        { label: 'Orders placed', value: count(summary.orders), cur: summary.orders, prev: previous?.orders },
        { label: 'Paid orders', value: count(summary.paidOrders), cur: summary.paidOrders, prev: previous?.paidOrders },
        { label: 'Unpaid (open)', value: `${count(summary.unpaidOrders)}  |  ${kes(summary.unpaidValue)}`, cur: summary.unpaidValue, prev: previous?.unpaidValue, lowerIsBetter: true },
        { label: 'Items sold', value: count(summary.itemsSold), cur: summary.itemsSold, prev: previous?.itemsSold },
    ];
    const gap = 3;
    const w = (PAGE.width - PAGE.margin * 2 - gap * 3) / 4;
    const h = 19;
    items.forEach((item, i) => {
        const x = PAGE.margin + (i % 4) * (w + gap);
        const top = y + Math.floor(i / 4) * (h + gap);
        doc.setFillColor(...(item.highlight ? BRAND.tint : BRAND.zebra));
        doc.setDrawColor(...(item.highlight ? BRAND.green : BRAND.rule));
        doc.setLineWidth(item.highlight ? 0.5 : 0.25);
        doc.roundedRect(x, top, w, h, 1.5, 1.5, 'FD');
        setText(doc, 6.8, BRAND.muted, 'bold');
        doc.text(item.label.toUpperCase(), x + 3, top + 5);
        setText(doc, item.value.length > 16 ? 9 : 11.5, item.highlight ? BRAND.dark : BRAND.text, 'bold');
        doc.text(item.value, x + 3, top + 11.5);
        const pct = changePct(item.cur, item.prev);
        if (previous) {
            const good = pct == null ? null : item.lowerIsBetter ? pct <= 0 : pct >= 0;
            setText(doc, 6.8, good == null ? BRAND.muted : good ? BRAND.green : [185, 28, 28], 'bold');
            doc.text(pct == null ? 'No previous data' : `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% vs previous`, x + 3, top + 16);
        }
    });
    return y + (h + gap) * 2 + 3;
}

function dailyChart(doc: jsPDF, y: number, daily: SalesReport['daily']) {
    const x = PAGE.margin + 14;
    const w = PAGE.width - PAGE.margin * 2 - 14;
    const h = 42;
    const max = Math.max(1, ...daily.map((d) => d.netSales));
    doc.setDrawColor(...BRAND.rule);
    doc.setLineWidth(0.15);
    setText(doc, 6.5, BRAND.muted);
    for (let i = 0; i <= 4; i++) {
        const gy = y + h - (h * i) / 4;
        doc.line(x, gy, x + w, gy);
        const v = (max * i) / 4;
        doc.text(v >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)), x - 2, gy + 1, { align: 'right' });
    }
    const slot = w / Math.max(1, daily.length);
    const bar = Math.max(0.6, Math.min(8, slot * 0.7));
    doc.setFillColor(...BRAND.green);
    daily.forEach((d, i) => {
        const bh = (d.netSales / max) * h;
        if (bh > 0) doc.rect(x + i * slot + (slot - bar) / 2, y + h - bh, bar, bh, 'F');
    });
    const step = Math.ceil(daily.length / 10);
    setText(doc, 6.3, BRAND.muted);
    daily.forEach((d, i) => {
        if (i % step !== 0 && i !== daily.length - 1) return;
        const label = new Date(`${d.date}T12:00:00Z`).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', timeZone: 'UTC' });
        doc.text(label, x + i * slot + slot / 2, y + h + 4, { align: 'center' });
    });
    return y + h + 9;
}

function breakdownTable(doc: jsPDF, autoTable: AutoTable, y: number, label: string, rows: BreakdownRow[], totalNet: number, half?: 'left' | 'right') {
    const fullWidth = PAGE.width - PAGE.margin * 2;
    const width = half ? (fullWidth - 6) / 2 : fullWidth;
    const left = half === 'right' ? PAGE.margin + width + 6 : PAGE.margin;
    const theme = tableTheme();
    autoTable(doc, {
        ...theme,
        startY: y,
        tableWidth: width,
        margin: { ...theme.margin, left, right: PAGE.width - left - width },
        head: [[label, 'Orders', 'Net sales', 'Share']],
        body: rows.length ? rows.map((r) => [r.key, count(r.orders), kes(r.netSales), share(r.netSales, totalNet)]) : [['No data', '', '', '']],
        styles: { ...theme.styles, fontSize: 8 },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
        didParseCell: (data: { section: string; column: { index: number }; cell: { styles: { halign: string } } }) => {
            if (data.section === 'head' && data.column.index > 0) data.cell.styles.halign = 'right';
        },
    });
    return lastY(doc);
}

/** Draw two tables side by side from the same y, then continue below the longer one. */
function sideBySide(doc: jsPDF, drawLeft: () => number, drawRight: () => number) {
    const startPage = doc.getCurrentPageInfo().pageNumber;
    const leftEnd = drawLeft();
    const leftPage = doc.getCurrentPageInfo().pageNumber;
    doc.setPage(startPage);
    const rightEnd = drawRight();
    const rightPage = doc.getCurrentPageInfo().pageNumber;
    if (leftPage > rightPage) { doc.setPage(leftPage); return leftEnd; }
    if (rightPage > leftPage) return rightEnd;
    return Math.max(leftEnd, rightEnd);
}

export async function buildSalesReportPdf(report: SalesReport, brand: DocumentBrand, opts: { truncated?: boolean } = {}): Promise<jsPDF> {
    const { default: autoTableImport } = await import('jspdf-autotable');
    const autoTable = autoTableImport as unknown as AutoTable;
    const doc = await newA4();
    doc.setProperties({ title: `Sales report ${report.period.start} to ${report.period.end}`, author: brand.companyName, subject: 'Sales report' });
    const s = report.summary;
    const filterText = Object.entries(report.filters).filter(([, v]) => v).map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()}: ${v}`).join(', ');

    let y = await drawHeader(doc, {
        brand: { ...brand, taxId: undefined },
        title: 'Sales report',
        lines: [
            `${shortDate(`${report.period.start}T12:00:00Z`)} to ${shortDate(`${report.period.end}T12:00:00Z`)} (${report.period.days} days)`,
            `Generated ${dateTime(new Date())}`,
            filterText ? `Filtered by ${filterText}` : 'All orders (archived excluded)',
        ],
    });

    if (opts.truncated) {
        setText(doc, 8, [146, 64, 14], 'bold');
        doc.text('This period has more than 5,000 orders; only the most recent 5,000 are included. Use a shorter range.', PAGE.margin, y);
        y += 6;
    }

    y = sectionTitle(doc, 'Summary', y);
    y = tiles(doc, y + 2, s, report.previous);
    if (report.previous) {
        setText(doc, 7, BRAND.muted);
        doc.text(`Changes compare against the previous ${report.period.days} days.`, PAGE.margin, y);
        y += 5;
    }

    y = ensureSpace(doc, y + 2, 60);
    y = sectionTitle(doc, 'Daily net sales', y + 2);
    y = dailyChart(doc, y + 3, report.daily);

    y = ensureSpace(doc, y + 2, 40);
    y = sectionTitle(doc, 'Payment methods and order status', y + 2);
    const startY = y + 1;
    y = sideBySide(doc,
        () => breakdownTable(doc, autoTable, startY, 'Payment method', report.byPaymentMethod, s.netSales, 'left'),
        () => breakdownTable(doc, autoTable, startY, 'Order status', report.byStatus, s.netSales, 'right'),
    ) + 8;

    y = ensureSpace(doc, y, 40);
    y = sectionTitle(doc, 'Top products (paid orders)', y);
    autoTable(doc, {
        ...tableTheme(),
        startY: y + 1,
        head: [['#', 'Product', 'Qty', 'Orders', 'Revenue', 'Share']],
        body: report.topProducts.length
            ? report.topProducts.map((p, i) => [String(i + 1), p.name, count(p.quantity), count(p.orders), kes(p.revenue), share(p.revenue, report.topProducts.reduce((a, b) => a + b.revenue, 0))])
            : [['', 'No paid sales in this period', '', '', '', '']],
        columnStyles: { 0: { cellWidth: 8, textColor: BRAND.muted }, 2: { halign: 'right', cellWidth: 16 }, 3: { halign: 'right', cellWidth: 16 }, 4: { halign: 'right', cellWidth: 30 }, 5: { halign: 'right', cellWidth: 16 } },
        didParseCell: (data: { section: string; column: { index: number }; cell: { styles: { halign: string } } }) => {
            if (data.section === 'head' && data.column.index > 1) data.cell.styles.halign = 'right';
        },
    });
    y = lastY(doc) + 8;

    y = ensureSpace(doc, y, 40);
    y = sectionTitle(doc, 'Counties and top customers', y);
    const cStart = y + 1;
    const theme = tableTheme();
    const half = (PAGE.width - PAGE.margin * 2 - 6) / 2;
    y = sideBySide(doc,
        () => breakdownTable(doc, autoTable, cStart, 'County', report.byCounty.slice(0, 15), s.netSales, 'left'),
        () => {
            autoTable(doc, {
                ...theme,
                startY: cStart,
                tableWidth: half,
                margin: { ...theme.margin, left: PAGE.margin + half + 6, right: PAGE.margin },
                head: [['Customer', 'Orders', 'Net sales']],
                body: report.topCustomers.length ? report.topCustomers.slice(0, 15).map((c) => [c.name, count(c.orders), kes(c.netSales)]) : [['No data', '', '']],
                styles: { ...theme.styles, fontSize: 8 },
                columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' } },
                didParseCell: (data: { section: string; column: { index: number }; cell: { styles: { halign: string } } }) => {
                    if (data.section === 'head' && data.column.index > 0) data.cell.styles.halign = 'right';
                },
            });
            return lastY(doc);
        },
    ) + 8;

    doc.addPage();
    y = sectionTitle(doc, `All transactions (${count(report.transactions.length)})`, PAGE.margin + 4);
    autoTable(doc, {
        ...tableTheme(),
        startY: y + 1,
        head: [['Date', 'Order', 'Customer', 'County', 'Method', 'Payment', 'Status', 'Total']],
        body: report.transactions.map((t) => [
            shortDate(t.date), `#${t.id.slice(0, 8)}`, t.customer, t.county, t.paymentMethod,
            t.refund ? `${t.paymentStatus} (-${Math.round(t.refund).toLocaleString('en-KE')})` : t.paymentStatus, t.status, kes(t.total),
        ]),
        foot: report.transactions.length ? [['', '', '', '', '', '', 'Net sales', kes(s.netSales)]] : undefined,
        showFoot: 'lastPage',
        styles: { ...tableTheme().styles, fontSize: 7.4, cellPadding: { top: 1.6, bottom: 1.6, left: 1.6, right: 1.6 } },
        columnStyles: { 0: { cellWidth: 20 }, 1: { cellWidth: 18, font: 'courier', fontStyle: 'bold' }, 7: { halign: 'right', cellWidth: 24, fontStyle: 'bold' } },
        didParseCell: (data: { section: string; column: { index: number }; cell: { styles: { halign: string } } }) => {
            if ((data.section === 'head' || data.section === 'foot') && data.column.index === 7) data.cell.styles.halign = 'right';
        },
    });
    y = lastY(doc) + 8;

    y = ensureSpace(doc, y, 36);
    y = sectionTitle(doc, 'How these figures are calculated', y);
    setText(doc, 7.6, BRAND.muted);
    for (const [key, text] of Object.entries(report.definitions)) {
        const label = key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
        const lines = doc.splitTextToSize(`${label}: ${text}`, PAGE.width - PAGE.margin * 2) as string[];
        y = ensureSpace(doc, y, lines.length * 3.6 + 1);
        doc.text(lines, PAGE.margin, y + 2);
        y += lines.length * 3.6 + 1;
    }

    drawFooters(doc, `${brand.companyName}  |  Sales report  |  Confidential: authorised staff only`);
    return doc;
}

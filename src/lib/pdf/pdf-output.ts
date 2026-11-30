import type { jsPDF } from 'jspdf';

export function savePdf(doc: jsPDF, fileName: string) {
    doc.save(fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`);
}

const isIOS = () =>
    typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/**
 * Print the generated PDF itself, not the web page. Loads it into a hidden
 * frame and opens the print dialog. Where a browser cannot print a frame
 * (iOS, some Firefox setups) the PDF opens in a new tab with its own print.
 */
export function printPdf(source: jsPDF | Blob) {
    const blob = source instanceof Blob ? source : source.output('blob');
    const url = URL.createObjectURL(blob);
    if (isIOS()) {
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
        return;
    }
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    frame.src = url;
    frame.onload = () => {
        try {
            frame.contentWindow?.focus();
            frame.contentWindow?.print();
        } catch {
            window.open(url, '_blank', 'noopener');
        }
        setTimeout(() => {
            frame.remove();
            URL.revokeObjectURL(url);
        }, 60_000);
    };
    document.body.appendChild(frame);
}

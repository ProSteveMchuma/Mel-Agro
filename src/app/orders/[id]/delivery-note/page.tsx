"use client";
import { useParams } from "next/navigation";
import { useMemo } from "react";
import { DeliveryNoteTemplate } from "@/components/documents/DeliveryNoteTemplate";
import { useOrders } from "@/context/OrderContext";
import { useOrderDocument } from "@/hooks/useOrderDocument";
import type { Order } from "@/types";
import { DocumentPdfActions } from "@/components/documents/DocumentPdfActions";

export default function DeliveryNotePage() {
    const params = useParams();
    const orderId = String(params.id || "");
    const { orders } = useOrders();
    const seed = useMemo(
        () => (orders.find((o) => String(o.id) === orderId) as Order | undefined) || null,
        [orders, orderId],
    );
    const state = useOrderDocument(orderId, seed);

    if (state.status === "loading") {
        return <div className="p-8 text-center text-gray-500">Loading delivery note…</div>;
    }
    if (state.status === "error" || !state.order) {
        return <div className="p-8 text-center text-red-600">{state.error || "Delivery note not found."}</div>;
    }

    return (
        <div className="min-h-screen bg-gray-100 print:min-h-0 print:bg-white">
            <style>{`
                @media print {
                    @page { size: A4; margin: 12mm; }
                    html, body { background: white !important; }
                }
            `}</style>
            <div className="sticky top-0 z-20 border-b border-gray-200 bg-white/95 backdrop-blur print:hidden">
                <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-green-700">Delivery note</p>
                        <p className="text-sm font-bold text-gray-900">Order #{String(state.order.id).slice(0, 10)}</p>
                    </div>
                    <DocumentPdfActions kind="delivery-note" order={state.order as Order} />
                </div>
            </div>
            <div className="mx-auto max-w-4xl p-4 md:p-8 print:max-w-none print:p-0">
                <div className="bg-white shadow-sm ring-1 ring-gray-200 print:shadow-none print:ring-0">
                    <DeliveryNoteTemplate order={state.order as any} />
                </div>
                <p className="mt-4 text-center text-xs text-gray-500 print:hidden">Download PDF gives a clean A4 file to save, share or print.</p>
            </div>
        </div>
    );
}

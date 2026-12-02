/**
 * Stock rules for checkout.
 *
 * A product with packs (variants) keeps the sellable quantity on each pack.
 * Its own stockQuantity may be 0 or out of step (the admin form saves it as a
 * separate number), so a pack line is checked against that pack only, and a
 * plain line is checked against the product's own stockQuantity.
 */

export type StockVariant = { id?: string | number; name?: string; stockQuantity?: unknown; stock?: unknown };
export type StockProduct = { name?: string; stockQuantity?: unknown; variants?: StockVariant[] | null };
export type StockLine = { id: string; quantity: number; variantId?: string };

export function stockNumber(value: unknown): number {
    const result = Number(value);
    return Number.isFinite(result) ? result : 0;
}

export function variantStock(variant: StockVariant): number {
    return stockNumber(variant.stockQuantity ?? variant.stock);
}

export type StockShortage =
    | { kind: 'product'; available: number }
    | { kind: 'variant'; available: number; variantName: string }
    | { kind: 'variant_missing' };

/** Returns the first shortage for one product's lines, or null when all of them fit. */
export function findStockShortage(product: StockProduct, lines: StockLine[]): StockShortage | null {
    const variants = Array.isArray(product.variants) ? product.variants : [];
    let plainQuantity = 0;
    const byVariant = new Map<string, number>();
    for (const line of lines) {
        if (line.variantId) byVariant.set(line.variantId, (byVariant.get(line.variantId) || 0) + line.quantity);
        else plainQuantity += line.quantity;
    }

    if (plainQuantity > 0) {
        const available = stockNumber(product.stockQuantity);
        if (available < plainQuantity) return { kind: 'product', available };
    }

    for (const [variantId, quantity] of byVariant) {
        const variant = variants.find(entry => String(entry.id) === variantId);
        if (!variant) return { kind: 'variant_missing' };
        const available = variantStock(variant);
        if (available < quantity) return { kind: 'variant', available, variantName: String(variant.name || 'Option') };
    }
    return null;
}

/** The stock fields to write after an order takes these lines from the product. */
export function stockAfterOrder<T extends StockVariant>(product: StockProduct & { variants?: T[] | null }, lines: StockLine[]) {
    const previousStock = stockNumber(product.stockQuantity);
    const totalQuantity = lines.reduce((sum, line) => sum + line.quantity, 0);
    const byVariant = new Map<string, number>();
    for (const line of lines) {
        if (line.variantId) byVariant.set(line.variantId, (byVariant.get(line.variantId) || 0) + line.quantity);
    }
    const variants = Array.isArray(product.variants)
        ? product.variants.map(variant => {
            const taken = byVariant.get(String(variant.id));
            return taken ? { ...variant, stockQuantity: variantStock(variant) - taken } : variant;
        })
        : undefined;
    // The parent figure is a summary for pack products: lower it, but never below 0.
    const nextStock = Math.max(0, previousStock - totalQuantity);
    const inStock = nextStock > 0 || (variants || []).some(variant => variantStock(variant) > 0);
    return { previousStock, nextStock, totalQuantity, variants, inStock };
}

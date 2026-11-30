/** An admin archived this order. It stays in the database but is left out of admin lists and totals. */
export const isArchivedOrder = (order: object | null | undefined) => (order as { archived?: unknown } | null | undefined)?.archived === true;

/** Orders that count toward admin totals, revenue, and analytics. */
export const activeOrders = <T extends object>(orders: T[]) => orders.filter((order) => !isArchivedOrder(order));

export interface User {
    uid: string;
    id?: string; // For UserContext use
    name: string;
    email?: string;
    role: 'super-admin' | 'admin' | 'customer' | 'user';
    phone?: string;
    address?: string;
    city?: string;
    county?: string;
    loyaltyPoints?: number;
    joinDate?: string;
    createdAt?: string;
    status?: 'active' | 'suspended';
    adminPermissions?: string[];
    staffProfile?: string;
    savedAddresses?: SavedAddress[];
    affinityIndex?: Record<string, number>;
    personalizationEnabled?: boolean;
    cartRecoveryConsent?: boolean;
    intentScore?: number;
    lastBehavioralSync?: string;
    isAnonymous?: boolean;
}

export interface SavedAddress {
    id: string;
    label: string; // e.g., "Home", "Farm 1"
    county: string;
    city: string;
    details: string;
    isPrimary: boolean;
}

export interface Product {
    id: string | number;
    name: string;
    price: number;
    category: string;
    subCategory?: string;
    productCode?: string;
    brand?: string;
    /** Stable slug key for brand matching (case/spacing/hyphen insensitive). */
    brandKey?: string;
    image: string;
    images?: string[]; // Multiple images support
    rating: number;
    reviews: number;
    inStock: boolean;
    stockQuantity: number;
    lowStockThreshold: number;
    description?: string;
    tags?: string[];
    features?: string[];
    specification?: string;
    howToUse?: string;
    variants?: ProductVariant[];
    weight?: number; // In KG
    weightUnit?: 'kg' | 'g' | 'lb' | 'l' | 'ml';
    stock?: number; // Legacy/Compat
    featured?: boolean;
    archived?: boolean;
    archivedAt?: string | null;
    supplierLeadTimeDays?: number;
    incomingStock?: number;
    safetyStock?: number;
    minimumOrderQuantity?: number;
}

export interface ProductVariant {
    id: string;
    sku?: string;
    name: string; // e.g., "50kg", "10kg"
    price?: number; // Override price
    stockQuantity: number;
    weight?: number; // In KG
    image?: string; // Variant-specific image
}

export interface Order {
    id: string;
    userId: string;
    userName?: string;
    userEmail?: string;
    phone?: string;
    date: string;
    total: number;
    subtotal?: number;
    shippingCost: number;
    discountAmount?: number;
    couponCode?: string | null;
    paymentMethod: string;
    transactionId?: string;
    shippingAddress: {
        county: string;
        details: string;
        method?: string;
        lat?: number;
        lng?: number;
        /** Phone of whoever receives the delivery, when different from the buyer. */
        recipientPhone?: string;
        /** True when the customer pinned the spot themselves (search, GPS or map). */
        locationConfirmed?: boolean;
    };
    paymentStatus?: 'Paid' | 'Unpaid' | 'Pending Verification' | 'Pending WhatsApp' | 'Failed';
    status: 'Pending Payment' | 'Processing' | 'Shipped' | 'Delivered' | 'Ready for Collection' | 'Collected' | 'Cancelled';
    shippingMethod?: 'standard' | 'pickup' | string;
    tracking?: { carrier?: string; trackingNumber?: string } | null;
    items: OrderItem[];
    createdAt?: string; // Compat
    paidAt?: string;
    processingAt?: string;
    shippedAt?: string;
    deliveredAt?: string;
    readyForCollectionAt?: string;
    collectedAt?: string;
    statusHistory?: Array<{ status: string; at: string; by?: string }>;
    notificationPreferences?: string[];
    returnStatus?: 'Requested' | 'Approved' | 'Rejected';
    returnReason?: string;
    returnRequestedAt?: string;
    returnReviewedAt?: string;
    returnReviewedBy?: string;
    returnReviewNote?: string;
    internalNotes?: string;
    /** Set when an admin archives the order. Archived orders stay in the database and can be restored. */
    archived?: boolean;
    archivedAt?: string | null;
    archivedBy?: string | null;
    /** First shop page this browser opened on the day the order was placed. A path, not an address. */
    entryPath?: string;
    /** Last product, category, or brand page that browser opened that day. One path, not an address. */
    salePath?: string;
    internalHistory?: {
        date: string;
        note: string;
        author: string;
    }[];
    deliveries?: Array<{
        at?: string;
        by?: string;
        method?: 'courier' | 'pickup' | 'shortfall';
        shortfall?: boolean;
        tracking?: { carrier?: string; trackingNumber?: string } | null;
        lines?: Array<{ productId: string; variantId?: string | null; name?: string; quantity: number }>;
    }>;
}

export interface OrderItem {
    id: string | number;
    name: string;
    price: number;
    quantity: number;
    image?: string;
    selectedVariant?: ProductVariant;
}

export interface CartItem extends Product {
    cartItemId: string; // Unique identifier for this specific cart item (product + variant)
    quantity: number;
    selectedVariant?: ProductVariant;
}

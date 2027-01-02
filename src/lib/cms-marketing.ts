import { z } from 'zod';

export const MARKETING_PAGE_SLUGS = [
  'home-below',
  'delivery',
  'returns',
  'privacy',
  'terms',
  'contact',
  'bulk',
] as const;

export type MarketingPageSlug = (typeof MARKETING_PAGE_SLUGS)[number];

export function isMarketingPageSlug(value: string): value is MarketingPageSlug {
  return (MARKETING_PAGE_SLUGS as readonly string[]).includes(value);
}

export const MARKETING_BLOCK_TYPES = [
  'pageHeader',
  'prose',
  'callout',
  'bullets',
  'quickShop',
  'partnersIntro',
] as const;
export type MarketingBlockType = (typeof MARKETING_BLOCK_TYPES)[number];

const pageHeaderDataSchema = z.object({
  title: z.string().trim().min(1).max(160),
  subtitle: z.string().trim().max(600),
});

const proseDataSchema = z.object({
  heading: z.string().trim().max(160),
  body: z.string().trim().min(1).max(8000),
});

const calloutDataSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(1200),
  tone: z.enum(['green', 'amber', 'neutral']),
});

const bulletsDataSchema = z.object({
  heading: z.string().trim().max(160),
  items: z.array(z.string().trim().min(1).max(400)).min(1).max(20),
});

const quickShopTileSchema = z.object({
  label: z.string().trim().min(1).max(80),
  hint: z.string().trim().max(120),
  href: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((value) => value.startsWith('/') || value.startsWith('https://'), 'Tile links must be internal paths or HTTPS URLs.'),
  /** Case-insensitive substring used to match a live category name (optional). */
  categoryMatch: z.string().trim().max(80).optional(),
});

const quickShopDataSchema = z.object({
  browseAllLabel: z.string().trim().min(1).max(80),
  browseAllHref: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .refine((value) => value.startsWith('/') || value.startsWith('https://'), 'Browse-all link must be an internal path or HTTPS URL.'),
  tiles: z.array(quickShopTileSchema).min(1).max(6),
});

const partnersIntroDataSchema = z.object({
  eyebrow: z.string().trim().max(80),
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().max(240),
});

export const marketingBlockSchema = z.discriminatedUnion('type', [
  z.object({ id: z.string().min(1).max(80), type: z.literal('pageHeader'), data: pageHeaderDataSchema }),
  z.object({ id: z.string().min(1).max(80), type: z.literal('prose'), data: proseDataSchema }),
  z.object({ id: z.string().min(1).max(80), type: z.literal('callout'), data: calloutDataSchema }),
  z.object({ id: z.string().min(1).max(80), type: z.literal('bullets'), data: bulletsDataSchema }),
  z.object({ id: z.string().min(1).max(80), type: z.literal('quickShop'), data: quickShopDataSchema }),
  z.object({ id: z.string().min(1).max(80), type: z.literal('partnersIntro'), data: partnersIntroDataSchema }),
]);

export type MarketingBlock = z.infer<typeof marketingBlockSchema>;

export const marketingBlocksPageSchema = z.object({
  schemaVersion: z.literal(2),
  blocks: z.array(marketingBlockSchema).min(1).max(40),
});

export type MarketingBlocksPage = z.infer<typeof marketingBlocksPageSchema>;

function id(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function marketingBlockLabel(type: MarketingBlockType): string {
  switch (type) {
    case 'pageHeader':
      return 'Page header';
    case 'prose':
      return 'Text section';
    case 'callout':
      return 'Highlight box';
    case 'bullets':
      return 'Bullet list';
    case 'quickShop':
      return 'Quick shop tiles';
    case 'partnersIntro':
      return 'Partners intro';
    default:
      return type;
  }
}

export function createDefaultMarketingBlock(type: MarketingBlockType): MarketingBlock {
  switch (type) {
    case 'pageHeader':
      return {
        id: id('header'),
        type: 'pageHeader',
        data: { title: 'New page title', subtitle: 'Short supporting line for shoppers.' },
      };
    case 'prose':
      return {
        id: id('prose'),
        type: 'prose',
        data: { heading: 'Section heading', body: 'Write the section body here. Use blank lines to start a new paragraph.' },
      };
    case 'callout':
      return {
        id: id('callout'),
        type: 'callout',
        data: {
          title: 'Important',
          body: 'A short highlight shoppers should notice.',
          tone: 'green',
        },
      };
    case 'bullets':
      return {
        id: id('bullets'),
        type: 'bullets',
        data: { heading: 'Key points', items: ['First point', 'Second point'] },
      };
    case 'quickShop':
      return {
        id: id('quick-shop'),
        type: 'quickShop',
        data: {
          browseAllLabel: 'Browse all farm inputs →',
          browseAllHref: '/products',
          tiles: [
            { label: 'Seeds', hint: 'Maize, veg & pasture', href: '/categories/seeds', categoryMatch: 'seed' },
            { label: 'Fertilizers', hint: 'Planting & top dress', href: '/categories/fertilizers', categoryMatch: 'fertiliz' },
            {
              label: 'Crop protection',
              hint: 'Herbicides & sprays',
              href: '/categories/crop-protection',
              categoryMatch: 'protect',
            },
          ],
        },
      };
    case 'partnersIntro':
      return {
        id: id('partners'),
        type: 'partnersIntro',
        data: {
          eyebrow: 'Quality you can trust',
          title: 'Our Partners',
          subtitle: 'Trusted agricultural brands available through Mel-Agri',
        },
      };
  }
}

const DEFAULTS: Record<MarketingPageSlug, MarketingBlock[]> = {
  'home-below': [
    {
      id: 'home-quick-shop',
      type: 'quickShop',
      data: {
        browseAllLabel: 'Browse all farm inputs →',
        browseAllHref: '/products',
        tiles: [
          { label: 'Seeds', hint: 'Maize, veg & pasture', href: '/categories/seeds', categoryMatch: 'seed' },
          { label: 'Fertilizers', hint: 'Planting & top dress', href: '/categories/fertilizers', categoryMatch: 'fertiliz' },
          {
            label: 'Crop protection',
            hint: 'Herbicides & sprays',
            href: '/categories/crop-protection',
            categoryMatch: 'protect',
          },
        ],
      },
    },
    {
      id: 'home-partners',
      type: 'partnersIntro',
      data: {
        eyebrow: 'Quality you can trust',
        title: 'Our Partners',
        subtitle: 'Trusted agricultural brands available through Mel-Agri',
      },
    },
  ],
  delivery: [
    {
      id: 'delivery-header',
      type: 'pageHeader',
      data: {
        title: 'Delivery Information',
        subtitle:
          'Mel-Agri delivers seeds, fertilizers, and agrochemicals across Kenya. Choose home delivery at checkout, or collect free from our Machakos collection point.',
      },
    },
    {
      id: 'delivery-free',
      type: 'callout',
      data: {
        title: 'Free delivery',
        body: 'On orders of KES 10,000 or more, country-wide. Exact rates show at checkout by county.',
        tone: 'green',
      },
    },
    {
      id: 'delivery-pickup',
      type: 'callout',
      data: {
        title: 'Free pickup (Machakos only)',
        body: 'Collect at our Machakos collection point — usually ready in 1–2 hours when stock allows.',
        tone: 'amber',
      },
    },
    {
      id: 'delivery-process',
      type: 'prose',
      data: {
        heading: 'How delivery works',
        body: 'Orders placed before 12:00 PM are processed same-day. Sunday and public-holiday orders process the next business day.\n\nWhen your order ships you get an SMS update, and the same status appears under Alerts in your dashboard.',
      },
    },
  ],
  returns: [
    {
      id: 'returns-header',
      type: 'pageHeader',
      data: {
        title: 'Returns & Refunds Policy',
        subtitle:
          'If something you ordered from Mel-Agri arrives damaged, is the wrong item, or is faulty, we will replace it or refund you. This page explains what can be returned, how to ask, and how refunds are paid.',
      },
    },
    {
      id: 'returns-summary',
      type: 'callout',
      data: {
        title: 'The short version',
        body: 'Check your order when it arrives. Report damaged, missing or wrong items within 48 hours. Other returns must be requested within 7 days of delivery or collection. Approved refunds go back to your M-Pesa within 5 business days.',
        tone: 'green',
      },
    },
    {
      id: 'returns-check-on-delivery',
      type: 'prose',
      data: {
        heading: '1. Check your order on delivery',
        body: 'Please check your items when the rider or courier hands them over, or when you collect from our shop. If a bag is torn, a container is leaking, or something is missing, tell the rider and take clear photos before you sign or accept.\n\nReport damaged, missing or wrong items within 48 hours of delivery or collection, with your order number and photos. We will arrange a replacement or refund, and you will not pay any delivery cost for it.',
      },
    },
    {
      id: 'returns-eligible',
      type: 'bullets',
      data: {
        heading: '2. What you can return (within 7 days)',
        items: [
          'Wrong item: you received a different product, size, pack size or quantity from what you ordered.',
          'Damaged item: the product or its packaging was damaged before it reached you.',
          'Faulty equipment: a sprayer, tool or other equipment does not work as it should. Manufacturer warranties also apply where the product has one.',
          'Expired product: any product delivered past its expiry date.',
          'Change of mind: unopened, unused items in their original sealed packaging, in a condition we can resell. This does not apply to the items listed in section 3.',
        ],
      },
    },
    {
      id: 'returns-not-eligible',
      type: 'bullets',
      data: {
        heading: '3. What we cannot take back',
        items: [
          'Opened or partly used agrochemicals, including pesticides, herbicides, fungicides and foliar feeds. For safety and legal reasons they cannot be resold once the seal is broken.',
          'Seed packs that have been opened, or seed that has been planted, unless the seed was faulty (see section 4).',
          'Opened fertilizer bags, unless the bag was wrong, damaged or contaminated when it arrived.',
          'Products damaged after delivery through wrong storage, mixing or use against the label instructions.',
          'Items specially ordered or sourced for you, unless they arrived wrong, damaged or faulty.',
        ],
      },
    },
    {
      id: 'returns-seed-performance',
      type: 'prose',
      data: {
        heading: '4. Seeds and crop results',
        body: 'Crop results depend on weather, soil, planting and care, so we cannot refund based on harvest alone. If you believe seed was faulty, for example very poor germination when planted correctly, contact us as soon as you notice it. Keep the packet with its lot number and your receipt, and take photos of the field. We will raise it with the seed company and share the outcome with you.',
      },
    },
    {
      id: 'returns-how',
      type: 'prose',
      data: {
        heading: '5. How to start a return',
        body: 'Log in, open the order under Orders in your dashboard, and tap Request Return. Tell us what went wrong in a few words. You can also WhatsApp or call us on 0788 970757, or email support@melagri.com, with your order number and photos.\n\nWe reply within one business day. If we need the item back, we will tell you whether a rider will pick it up or whether to drop it at our shop at Mbitini House, Mbolu Malu Road, Machakos. Please keep the item, its packaging and any labels until the return is settled.',
      },
    },
    {
      id: 'returns-delivery-costs',
      type: 'prose',
      data: {
        heading: '6. Who pays for return delivery',
        body: 'If the item was wrong, damaged, faulty or expired, Mel-Agri pays for the return and for delivering the replacement. For a change-of-mind return, you pay the cost of getting the item back to us, and the original delivery fee is not refunded.',
      },
    },
    {
      id: 'returns-refunds',
      type: 'prose',
      data: {
        heading: '7. Refunds',
        body: 'Once we approve your return, and receive the item where we asked for it back, we will offer a replacement or a refund. Refunds are paid to the M-Pesa number used for the order, or to another number you confirm with our support team, within 5 business days of approval. If we cannot approve a return, we will tell you why.\n\nWhere the whole order was our mistake, the delivery fee is refunded too.',
      },
    },
    {
      id: 'returns-cancellations',
      type: 'prose',
      data: {
        heading: '8. Cancelling an order',
        body: 'Orders that are not yet paid can be cancelled from your Orders dashboard while they are still being processed. If you have already paid and the order has not left our shop, contact us and we will cancel it and refund you in full. Once an order has been dispatched, it follows this returns policy instead.',
      },
    },
    {
      id: 'returns-rights',
      type: 'prose',
      data: {
        heading: '9. Your rights',
        body: 'This policy does not take away any rights you have under Kenyan law, including the Consumer Protection Act, 2012. For bulk, farm-group or business orders, any terms agreed in writing with Mel-Agri apply alongside this policy.',
      },
    },
  ],
  privacy: [
    {
      id: 'privacy-header',
      type: 'pageHeader',
      data: {
        title: 'Privacy Policy',
        subtitle:
          'This policy explains how Mel-Agri uses account, order, delivery, support, and website-interaction data to operate and improve the store. We do not sell personal data.',
      },
    },
    {
      id: 'privacy-collect',
      type: 'prose',
      data: {
        heading: '1. Information We Collect',
        body: 'We collect details you submit when creating an account, checking out, paying, requesting delivery, or contacting support. We also record product views, searches, cart actions, recommendation interactions, payment status, and fulfillment timestamps. Analytics are designed to avoid storing search terms that look like phone numbers or email addresses.',
      },
    },
    {
      id: 'privacy-use',
      type: 'prose',
      data: {
        heading: '2. How We Use Your Information',
        body: 'We use this information to process orders, prevent fraud, provide support, estimate delivery, identify operational problems, understand aggregate demand, and—when enabled—rank product suggestions and estimate likely reorder timing. Recommendations show a reason and do not remove access to the full catalog.',
      },
    },
    {
      id: 'privacy-personalization',
      type: 'prose',
      data: {
        heading: '3. Personalization and automated assistance',
        body: 'You can turn product personalization off from the recommendation area. Cart-recovery contact requires a separate opt-in and is limited by cooldown and attempt controls. We do not use an automated assistant to prescribe pesticide or veterinary dosage, mixing, or diagnosis. High-impact operational actions remain subject to staff review.',
      },
    },
    {
      id: 'privacy-retention',
      type: 'prose',
      data: {
        heading: '4. Retention and sharing',
        body: 'Short-lived visit-deduplication records are retained for 2 days. Search and recommendation aggregates are retained for about 13 months; purchase reconciliation and recorded operational outcomes for up to 24 months. Order and financial records may be retained longer where required for accounting, legal obligations, disputes, or fraud prevention. We share necessary data only with service providers involved in hosting, payments, communications, and delivery.',
      },
    },
    {
      id: 'privacy-security',
      type: 'prose',
      data: {
        heading: '5. Security and your choices',
        body: 'We implement appropriate security measures to protect your personal information from unauthorized access or disclosure.\n\nYou may update your profile and communication preferences, opt out of personalization or cart recovery, and contact Mel-Agri to request access, correction, or deletion where applicable. Some transaction records cannot be deleted immediately when legal retention duties apply.',
      },
    },
  ],
  terms: [
    {
      id: 'terms-header',
      type: 'pageHeader',
      data: {
        title: 'Terms & Conditions',
        subtitle: 'Please read these terms and conditions carefully before using the Mel-Agri platform.',
      },
    },
    {
      id: 'terms-intro',
      type: 'prose',
      data: {
        heading: '1. Introduction',
        body: 'Welcome to Mel-Agri. By accessing or using our website and services, you agree to be bound by these terms and conditions. These terms apply to all visitors, users, and others who access or use the service.',
      },
    },
    {
      id: 'terms-use',
      type: 'prose',
      data: {
        heading: '2. Use of Services',
        body: 'You agree to use Mel-Agri services only for lawful purposes related to agricultural activities. You are responsible for maintaining the confidentiality of your account credentials.',
      },
    },
    {
      id: 'terms-pricing',
      type: 'prose',
      data: {
        heading: '3. Product Information & Pricing',
        body: 'We strive to display accurate product information and pricing. Prices are listed in Kenyan Shillings (KES) and may change without notice. In the event of a pricing error, we reserve the right to cancel orders placed at the incorrect price.',
      },
    },
    {
      id: 'terms-orders',
      type: 'prose',
      data: {
        heading: '4. Orders & Payment',
        body: 'Orders are confirmed after successful payment (typically via M-Pesa). We may refuse or cancel an order for stock, fraud-prevention, or compliance reasons and will notify you when that happens.',
      },
    },
  ],
  contact: [
    {
      id: 'contact-header',
      type: 'pageHeader',
      data: {
        title: 'Contact Mel-Agri',
        subtitle:
          'Bringing Quality Agricultural Inputs online in Kenya and Beyond. Reach out with your orders or partnerships.',
      },
    },
    {
      id: 'contact-hours',
      type: 'callout',
      data: {
        title: 'Support hours',
        body: 'Monday – Friday, 8am – 5pm. For urgent order issues, use WhatsApp or phone and include your order number.',
        tone: 'green',
      },
    },
    {
      id: 'contact-location',
      type: 'prose',
      data: {
        heading: 'Visit & reach us',
        body: 'Our team is at Makamithi House, Industrial Area (next to KIE), Machakos. The main shop is Mbitini House, Mbolu Malu Road. Use the form on this page, call, WhatsApp, or email.',
      },
    },
  ],
  bulk: [
    {
      id: 'bulk-header',
      type: 'pageHeader',
      data: {
        title: 'Bulk & Wholesale Orders',
        subtitle:
          'Are you a large-scale farmer, cooperative, or institution? We offer bulk supply and wholesale orders via Makamithi, our parent company — with special pricing and logistics for high-volume agricultural inputs.',
      },
    },
    {
      id: 'bulk-makamithi',
      type: 'callout',
      data: {
        title: 'Fulfilled by Makamithi',
        body: 'Mel-Agri is the digital storefront. Wholesale and bulk supply are handled through Makamithi so you get parent-company pricing, stock depth, and delivery capacity.',
        tone: 'green',
      },
    },
    {
      id: 'bulk-why',
      type: 'bullets',
      data: {
        heading: 'Why Buy in Bulk?',
        items: [
          'Wholesale pricing on fertilizers, seeds, agrochemicals, and equipment.',
          'Dedicated account support through Makamithi.',
          'Priority delivery logistics for high-volume orders.',
        ],
      },
    },
    {
      id: 'bulk-next',
      type: 'prose',
      data: {
        heading: 'Request a quote',
        body: 'Use the form on this page with your product list, quantities, and delivery county. A Makamithi account manager will follow up with pricing and lead times.',
      },
    },
  ],
};

export function defaultMarketingBlocksPage(slug: MarketingPageSlug): MarketingBlocksPage {
  return {
    schemaVersion: 2,
    blocks: DEFAULTS[slug].map((block) => ({
      ...block,
      data: structuredClone(block.data),
    })) as MarketingBlock[],
  };
}

export function parseMarketingBlocksPage(slug: MarketingPageSlug, raw: unknown): MarketingBlocksPage {
  if (raw && typeof raw === 'object' && Array.isArray((raw as { blocks?: unknown }).blocks)) {
    const parsed = marketingBlocksPageSchema.safeParse({
      schemaVersion: 2,
      blocks: (raw as { blocks: unknown }).blocks,
    });
    if (parsed.success) return parsed.data;
  }
  return defaultMarketingBlocksPage(slug);
}

export function validateMarketingBlocksPage(slug: MarketingPageSlug, content: unknown) {
  const parsed = marketingBlocksPageSchema.safeParse(content);
  if (!parsed.success) return parsed;

  if (slug === 'home-below') {
    const quickShops = parsed.data.blocks.filter((block) => block.type === 'quickShop');
    if (quickShops.length !== 1) {
      return {
        success: false as const,
        error: { issues: [{ message: 'Home (below hero) needs exactly one Quick shop tiles section.' }] },
      };
    }
    const partners = parsed.data.blocks.filter((block) => block.type === 'partnersIntro');
    if (partners.length > 1) {
      return {
        success: false as const,
        error: { issues: [{ message: 'Only one Partners intro is allowed on Home (below hero).' }] },
      };
    }
    return parsed;
  }

  const headers = parsed.data.blocks.filter((block) => block.type === 'pageHeader');
  if (headers.length !== 1) {
    return {
      success: false as const,
      error: { issues: [{ message: 'Marketing pages require exactly one page header.' }] },
    };
  }
  return parsed;
}

/** Resolve quick-shop tile hrefs against live category names when categoryMatch is set. */
export function resolveQuickShopTiles(
  tiles: Array<{ label: string; hint: string; href: string; categoryMatch?: string }>,
  categories: string[],
  slugify: (value: string) => string,
) {
  return tiles.map((tile) => {
    const match = (tile.categoryMatch || '').trim().toLowerCase();
    if (!match) return { label: tile.label, hint: tile.hint, href: tile.href };
    const found = categories.find((category) => category.toLowerCase().includes(match));
    return {
      label: tile.label,
      hint: tile.hint,
      href: found ? `/categories/${slugify(found)}` : tile.href,
    };
  });
}

export function partnersIntroFromBlocks(blocks: MarketingBlock[]) {
  const block = blocks.find((item) => item.type === 'partnersIntro');
  if (!block || block.type !== 'partnersIntro') {
    return {
      eyebrow: 'Quality you can trust',
      title: 'Our Partners',
      subtitle: 'Trusted agricultural brands available through Mel-Agri',
    };
  }
  return block.data;
}

export function quickShopFromBlocks(blocks: MarketingBlock[]) {
  const block = blocks.find((item) => item.type === 'quickShop');
  if (!block || block.type !== 'quickShop') {
    return createDefaultMarketingBlock('quickShop').data as Extract<MarketingBlock, { type: 'quickShop' }>['data'];
  }
  return block.data;
}

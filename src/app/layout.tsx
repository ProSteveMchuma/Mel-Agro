import type { Metadata } from "next";
import { Geist, Geist_Mono, Arizonia } from "next/font/google";
import "./globals.css";
import "./christmas.css";
import { AuthProvider } from "@/context/AuthContext";
import { CartProvider } from "@/context/CartContext";
import { OrderProvider } from "@/context/OrderContext";
import { ProductProvider } from "@/context/ProductContext";
import { UserProvider } from "@/context/UserContext";
import { WishlistProvider } from "@/context/WishlistContext";
import CartDrawer from "@/components/CartDrawer";
import WhatsAppButton from "@/components/WhatsAppButton";
import { SettingsProvider } from "@/context/SettingsContext";
import { MessageProvider } from "@/context/MessageContext";
import { ContentProvider } from "@/context/ContentContext";
import { LanguageProvider } from "@/context/LanguageContext";
import { Toaster } from 'react-hot-toast';
import MobileNav from "@/components/MobileNav";
import { BehaviorProvider } from "@/context/BehaviorContext";
import TrafficTracker from "@/components/TrafficTracker";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { SITE_DESCRIPTION, SITE_SOCIAL_IMAGE, SITE_URL } from '@/lib/site';
import ServiceWorkerCleanup from '@/components/ServiceWorkerCleanup';
import { SEASON_SCRIPT } from '@/lib/season';


const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const arizonia = Arizonia({
  variable: "--font-arizonia",
  weight: "400",
  subsets: ["latin"],
});

export const viewport = {
  themeColor: "#16a34a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover" as const,
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Mel-Agri | Buy Premium Agricultural Inputs & Seeds Online Kenya",
    template: "%s | Mel-Agri"
  },
  description: SITE_DESCRIPTION,
  authors: [{ name: "Mel-Agri" }],
  creator: "Mel-Agri",
  publisher: "Mel-Agri",
  applicationName: "Mel-Agri",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: '/favicon.ico' },
      { url: '/icon-192x192.png', type: 'image/png', sizes: '192x192' },
    ],
    apple: [
      { url: '/icon-192x192.png', sizes: '192x192', type: 'image/png' },
    ],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: 'website',
    locale: 'en_KE',
    url: SITE_URL,
    title: 'Mel-Agri | Buy Premium Agricultural Inputs & Seeds Online Kenya',
    description: SITE_DESCRIPTION,
    siteName: 'Mel-Agri',
    images: [
      {
        url: SITE_SOCIAL_IMAGE,
        width: 1200,
        height: 630,
        alt: 'Mel-Agri — farm inputs from Machakos, Kenya',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Mel-Agri | Buy Premium Agricultural Inputs & Seeds Online Kenya',
    description: SITE_DESCRIPTION,
    images: [SITE_SOCIAL_IMAGE],
  },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || 'SmMoEZQ9Z1KQVluCgL0QUSjhPN9QqNwCXDUWq83DoO4',
  },
  category: 'shopping',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // The season script adds data-season to <html> before React hydrates.
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SEASON_SCRIPT }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${arizonia.variable} antialiased`}
      >
        <AuthProvider>
          <SettingsProvider>
            <ContentProvider>
              <CartProvider>
                <OrderProvider>
                  <ProductProvider>
                    <UserProvider>
                      <LanguageProvider>
                        <MessageProvider>
                          <BehaviorProvider>
                            <WishlistProvider>
                              {children}
                              {/* <PWAInstallPrompt /> - Disabled by user request */}
                              {/* ChatWidget disabled — WhatsAppButton is the live support entry point */}
                              <MobileNav />
                              <WhatsAppButton />
                              <Analytics />
                              <SpeedInsights />
                              <TrafficTracker />
                              <ServiceWorkerCleanup />
                              <Toaster position="top-center" toastOptions={{
                                duration: 3000,
                                style: {
                                  background: '#333',
                                  color: '#fff',
                                },
                                success: {
                                  style: {
                                    background: '#10B981',
                                  },
                                },
                                error: {
                                  style: {
                                    background: '#EF4444',
                                  },
                                },
                              }} />
                            </WishlistProvider>
                          </BehaviorProvider>
                        </MessageProvider>
                      </LanguageProvider>
                    </UserProvider>
                  </ProductProvider>
                </OrderProvider>
                <CartDrawer />
              </CartProvider>
            </ContentProvider>
          </SettingsProvider>
        </AuthProvider>
      </body>
    </html>
  );
}

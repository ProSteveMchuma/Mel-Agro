import Link from "next/link";
import Logo from "./Logo";
import { SnowDrift, Snowfall } from "./ChristmasDecor";
import { whatsAppUrl, SUPPORT_PHONE_DISPLAY } from "@/lib/site";
import { CASH_ON_DELIVERY_ENABLED } from "@/lib/payment-options";

export default function Footer() {
    return (
        <footer className="relative bg-[#1f2937] text-gray-300 py-10 sm:py-16 font-sans">
            <Snowfall />
            <SnowDrift flip className="-top-px h-5 sm:h-8" />
            <div className="container-custom relative">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 sm:gap-12 mb-10 sm:mb-16">
                    {/* Column 1: Brand */}
                    <div className="space-y-6">
                        <Link href="/">
                            <Logo light iconOnly />
                            <span className="text-xl font-black text-white tracking-widest ml-2">Mel-Agri</span>
                        </Link>
                        <p className="text-sm text-gray-400 leading-relaxed">
                            Bringing Quality Agricultural Inputs online in Kenya and Beyond. Trusted by farmers for better harvests.
                        </p>
                        <a href={whatsAppUrl()} target="_blank" rel="noopener noreferrer" className="inline-flex text-sm font-bold text-green-400 hover:text-green-300 transition-colors">
                            WhatsApp support: {SUPPORT_PHONE_DISPLAY}
                        </a>
                    </div>

                    {/* Column 2: About Mel-Agri */}
                    <div>
                        <h3 className="text-white font-bold uppercase tracking-wider text-xs mb-6">About Mel-Agri</h3>
                        <ul className="space-y-3 text-sm">
                            <li><Link href="/about" className="text-gray-400 hover:text-white transition-colors">About Us</Link></li>
                            <li><Link href="/terms" className="text-gray-400 hover:text-white transition-colors">Terms and Conditions</Link></li>
                            <li><Link href="/privacy" className="text-gray-400 hover:text-white transition-colors">Privacy Policy</Link></li>
                            <li><Link href="/billing" className="text-gray-400 hover:text-white transition-colors">Billing Policy</Link></li>
                        </ul>
                    </div>

                    {/* Column 3: Buying on Mel-Agri */}
                    <div>
                        <h3 className="text-white font-bold uppercase tracking-wider text-xs mb-6">Buying on Mel-Agri</h3>
                        <ul className="space-y-3 text-sm">
                            <li><Link href="/delivery" className="text-gray-400 hover:text-white transition-colors">Delivery</Link></li>
                            <li><Link href="/returns" className="text-gray-400 hover:text-white transition-colors">Return Policy</Link></li>
                            <li><Link href="/bulk" className="text-gray-400 hover:text-white transition-colors">Bulk & Wholesale</Link></li>
                        </ul>
                    </div>

                    {/* Column 4: Payment & Newsletter */}
                    <div>
                        <h3 className="text-white font-bold uppercase tracking-wider text-xs mb-6">Payment Methods</h3>
                        <div className="flex flex-wrap gap-2 mb-8">
                            <span className="bg-white px-2 py-1 rounded text-[10px] font-bold text-gray-800">M-PESA EXPRESS</span>
                            <span className="bg-white px-2 py-1 rounded text-[10px] font-bold text-gray-800">BUY GOODS</span>
                            {CASH_ON_DELIVERY_ENABLED && (
                                <span className="bg-white px-2 py-1 rounded text-[10px] font-bold text-gray-800">CASH ON DELIVERY</span>
                            )}
                        </div>

                        <h3 className="text-white font-bold uppercase tracking-wider text-xs mb-4">Need Help?</h3>
                        <p className="text-sm text-gray-400 mb-3">Ask about products, delivery, or an existing order.</p>
                        <Link href="/contact" className="inline-flex bg-[#22c55e] hover:bg-green-600 text-white font-bold px-4 py-2 rounded-lg text-xs uppercase tracking-wider transition-colors">
                            Contact Support
                        </Link>
                    </div>
                </div>

                {/* Copyright */}
                <div className="border-t border-gray-800 pt-8 text-center">
                    <p className="text-xs text-gray-500">© {new Date().getFullYear()} Mel-Agri. All rights reserved.</p>
                </div>
            </div>
        </footer>
    );
}

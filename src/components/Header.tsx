"use client";

import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { useCart } from "@/context/CartContext";
import { useAuth } from "@/context/AuthContext";
import { useRouter } from "next/navigation";
import SmartSearch from "./SmartSearch";

import Logo from "./Logo";
import { ChristmasLights, SantaHat } from "./ChristmasDecor";
import { FREE_SHIPPING_THRESHOLD } from '@/lib/delivery';

export default function Header() {
  const { cartCount, toggleCart } = useCart();
  const { user, isAdmin, logout } = useAuth();
  const router = useRouter();

  // Dropdown states
  const [isAccountOpen, setIsAccountOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);

  // Refs for click outside
  const accountRef = useRef<HTMLDivElement>(null);
  const helpRef = useRef<HTMLDivElement>(null);

  const closeAccountMenu = () => setIsAccountOpen(false);
  const toggleAccountMenu = () => setIsAccountOpen((open) => !open);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (accountRef.current && !accountRef.current.contains(event.target as Node)) {
        setIsAccountOpen(false);
      }
      if (helpRef.current && !helpRef.current.contains(event.target as Node)) {
        setIsHelpOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsAccountOpen(false);
        setIsHelpOpen(false);
      }
    }

    document.addEventListener("click", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("click", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  const handleLogout = async () => {
    try {
      await logout();
      router.push('/');
    } catch (error) {
      console.error("Logout failed", error);
    }
  };

  return (
    <header className="xmas-header sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-gray-100 transition-all duration-300">
      {/* Christmas bar: replaces the top bar during the season */}
      <div className="xmas-only xmas-strip py-1.5 md:py-2">
        <p className="container-custom text-center text-xs font-bold md:text-sm">
          Merry Christmas and a Happy New Year from Mel-Agri
          <span className="hidden font-medium md:inline"> · Free delivery on orders over KES {FREE_SHIPPING_THRESHOLD.toLocaleString()}</span>
        </p>
      </div>

      {/* Top Bar */}
      <div className="xmas-hide bg-[#f0f9f1] py-1.5 md:py-2 border-b border-gray-100 hidden sm:block">
        <div className="container-custom flex justify-center items-center">
          <p className="text-[10px] md:text-xs font-medium text-gray-700 uppercase tracking-widest">
            FREE delivery on orders over <span className="font-black text-green-700 underline decoration-green-300 decoration-2">KES {FREE_SHIPPING_THRESHOLD.toLocaleString()}</span>
            <span className="hidden md:inline"> — county rates apply below that</span>
          </p>
        </div>
      </div>

      {/* Main Header */}
      <div className="container-custom py-3 md:py-4 shadow-sm">
        <div className="flex items-center gap-3 sm:gap-6 md:gap-8 justify-between">
          {/* Logo */}
          <div className="flex items-center gap-2 md:gap-4 min-w-0 md:w-auto">
            <Link href="/" className="group relative flex-shrink-0 origin-left transform scale-75 md:scale-100">
              <Logo />
              <SantaHat className="-left-2 -top-3.5 h-6 w-8 -rotate-12" />
            </Link>
          </div>

          {/* Search Bar - Desktop */}
          <div className="hidden md:flex flex-grow max-w-2xl relative justify-center">
            <SmartSearch />
          </div>

          {/* Action Icons */}
          <div className="flex items-center gap-2 sm:gap-4 md:gap-6 shrink-0">
            {/* Account Dropdown */}
            <div className="relative z-[60]" ref={accountRef}>
              <button
                type="button"
                className="hidden lg:flex items-center gap-2 group rounded-xl text-left focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-green-600/20"
                onClick={toggleAccountMenu}
                aria-expanded={isAccountOpen}
                aria-controls="account-menu"
                aria-haspopup="menu"
              >
                <div className="p-2 bg-gray-50 rounded-full group-hover:bg-gray-100 transition-colors">
                  <svg className="w-5 h-5 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                </div>
                <div>
                  <p className="text-[10px] text-gray-500 font-bold leading-tight">Hello, {user ? user.name?.split(' ')[0] : 'Sign In'}</p>
                  <p className="text-sm font-black text-gray-900 flex items-center gap-1">
                    Account
                    <svg className={`w-3 h-3 transition-transform ${isAccountOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
                  </p>
                </div>
              </button>

              <button
                type="button"
                className="lg:hidden inline-flex min-h-11 min-w-11 items-center justify-center rounded-full bg-gray-50 p-2 transition-colors hover:bg-gray-100 touch-manipulation focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-green-600/20"
                onClick={toggleAccountMenu}
                aria-expanded={isAccountOpen}
                aria-controls="account-menu"
                aria-haspopup="menu"
                aria-label="Account menu"
              >
                <svg className="w-6 h-6 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
              </button>

              {isAccountOpen && (
                <div id="account-menu" role="menu" aria-label="Account" className="absolute right-0 z-50 mt-2 w-48 max-w-[calc(100vw-1.5rem)] rounded-xl border border-gray-100 bg-white py-1 shadow-lg animate-in fade-in slide-in-from-top-2">
                  {user ? (
                    <>
                      <Link
                        href="/dashboard/user"
                        role="menuitem"
                        className="flex min-h-11 items-center px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium lg:min-h-0"
                        onClick={closeAccountMenu}
                      >
                        Dashboard
                      </Link>
                      <Link
                        href="/dashboard/user?tab=orders"
                        role="menuitem"
                        className="flex min-h-11 items-center px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium lg:min-h-0"
                        onClick={closeAccountMenu}
                      >
                        My Orders
                      </Link>
                      <Link
                        href="/dashboard/user?tab=wishlist"
                        role="menuitem"
                        className="flex min-h-11 items-center px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium lg:min-h-0"
                        onClick={closeAccountMenu}
                      >
                        Wishlist
                      </Link>
                      {isAdmin && (
                        <Link
                          href="/dashboard/admin"
                          role="menuitem"
                          className="flex min-h-11 items-center px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium border-t border-gray-50 lg:min-h-0"
                          onClick={closeAccountMenu}
                        >
                          Admin Panel
                        </Link>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => { handleLogout(); closeAccountMenu(); }}
                        className="mt-1 flex min-h-11 w-full items-center border-t border-gray-50 px-4 py-2 text-left text-sm font-bold text-red-600 hover:bg-red-50 lg:min-h-0"
                      >
                        Sign Out
                      </button>
                    </>
                  ) : (
                    <>
                      <Link
                        href="/auth/login"
                        role="menuitem"
                        className="flex min-h-11 items-center px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium lg:min-h-0"
                        onClick={closeAccountMenu}
                      >
                        Sign In
                      </Link>
                      <Link
                        href="/auth/login"
                        role="menuitem"
                        className="flex min-h-11 items-center px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium lg:min-h-0"
                        onClick={closeAccountMenu}
                      >
                        Create Account
                      </Link>
                    </>
                  )}
                </div>
              )}
            </div>

            {isAccountOpen && typeof document !== "undefined" && createPortal(
              <button
                type="button"
                tabIndex={-1}
                aria-label="Dismiss account menu"
                className="fixed inset-0 z-40 cursor-default border-0 bg-transparent p-0 lg:hidden"
                onClick={closeAccountMenu}
              />,
              document.body
            )}

            {/* Guides Link */}
            <Link href="/guides" className="hidden lg:flex items-center gap-2 group hover:text-[#22c55e] transition-colors">
              <svg className="w-6 h-6 text-gray-600 group-hover:text-[#22c55e]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
              <p className="text-sm font-black text-gray-900 flex items-center gap-1 group-hover:text-[#22c55e]">
                Guides
              </p>
            </Link>

            {/* Help Dropdown */}
            <div className="relative" ref={helpRef}>
              <button
                type="button"
                className="hidden lg:flex items-center gap-2 group rounded-xl text-left hover:text-[#22c55e] transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-green-600/20"
                onClick={() => setIsHelpOpen(!isHelpOpen)}
                aria-expanded={isHelpOpen}
                aria-controls="help-menu"
              >
                <svg className="w-6 h-6 text-gray-600 group-hover:text-[#22c55e]" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8.228 9c.549-1.165 2.03-2 3.772-2 2.21 0 4 1.343 4 3 0 1.4-1.278 2.575-3.006 2.907-.542.104-.994.54-.994 1.093m0 3h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                <p className="text-sm font-black text-gray-900 flex items-center gap-1 group-hover:text-[#22c55e]">
                  Help
                  <svg className={`w-3 h-3 transition-transform ${isHelpOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" /></svg>
                </p>
              </button>

              {/* Help Dropdown Menu */}
              {isHelpOpen && (
                <div id="help-menu" className="absolute right-0 mt-2 w-48 bg-white rounded-xl shadow-lg border border-gray-100 py-1 animate-in fade-in slide-in-from-top-2 z-50">
                  <Link
                    href="/help"
                    className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium"
                    onClick={() => setIsHelpOpen(false)}
                  >
                    Help Center
                  </Link>
                  <Link
                    href="/contact"
                    className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium"
                    onClick={() => setIsHelpOpen(false)}
                  >
                    Contact Us
                  </Link>
                  <Link
                    href="/help"
                    className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium"
                    onClick={() => setIsHelpOpen(false)}
                  >
                    FAQs
                  </Link>
                  <Link
                    href="/privacy"
                    className="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-melagri-primary font-medium border-t border-gray-50"
                    onClick={() => setIsHelpOpen(false)}
                  >
                    Privacy Policy
                  </Link>
                </div>
              )}
            </div>

            {/* Cart */}
            <button type="button" onClick={toggleCart} aria-label={`Open cart${cartCount ? `, ${cartCount} item${cartCount === 1 ? "" : "s"}` : ""}`} className="flex items-center gap-2 group rounded-xl focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-green-600/20">
              <div className="relative p-2 bg-gray-50 rounded-full group-hover:bg-gray-100 transition-colors">
                <svg className="w-6 h-6 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
                {cartCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-5 w-5 bg-orange-500 text-white text-[10px] font-bold flex items-center justify-center rounded-full shadow-md border-2 border-white">
                    {cartCount}
                  </span>
                )}
              </div>
              <span className="hidden lg:block text-sm font-black text-gray-900 uppercase tracking-widest">Cart</span>
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Search Bar - Permanent (New) */}
      <div className="md:hidden container-custom py-2 pb-3 bg-white border-b border-gray-100">
        <SmartSearch />
      </div>

      <ChristmasLights />
    </header>
  );
}

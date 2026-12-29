import './globals.css';
import type { ReactNode } from 'react';
import localFont from 'next/font/local';
import { ToastProvider } from '../components/Toast';
import { THEME_BOOT } from '../components/ThemeToggle';

// Brand typefaces (guidelines §17): Poppins for the product, Kaisei Decol for editorial display.
// The files are Google Fonts' own Latin ones (SIL Open Font License 1.1), kept here because the build used
// to download them and one bad answer from Google failed the deploy (2026-12-29).
const poppins = localFont({
  src: [
    { path: './fonts/Poppins-400.woff2', weight: '400' },
    { path: './fonts/Poppins-500.woff2', weight: '500' },
    { path: './fonts/Poppins-600.woff2', weight: '600' },
    { path: './fonts/Poppins-700.woff2', weight: '700' },
  ],
  variable: '--font-poppins',
  display: 'swap',
});
const kaisei = localFont({
  src: [
    { path: './fonts/KaiseiDecol-400.woff2', weight: '400' },
    { path: './fonts/KaiseiDecol-700.woff2', weight: '700' },
  ],
  variable: '--font-kaisei',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
  preload: false, // empty-state headlines only — not worth preloading on every page
});
// Brand mono (guidelines §17) — order numbers, account numbers, IDs. One file holds both weights.
const mono = localFont({
  src: [{ path: './fonts/JetBrainsMono-400-500.woff2', weight: '400 500' }],
  variable: '--font-mono',
  display: 'swap',
  preload: false,
});
const PRODUCT_NAME = process.env.NEXT_PUBLIC_PRODUCT_NAME || 'Sahulatcart';

export const metadata = {
  title: `${PRODUCT_NAME} — Merchant Dashboard`,
  description: 'Merchant Dashboard',
  icons: { icon: '/favicon.svg', apple: '/apple-touch-icon.png' },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // suppressHydrationWarning: the boot script sets data-theme on <html> before React hydrates.
    <html lang="en" className={`${poppins.variable} ${kaisei.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        {/* Installable (P3): Web Push on iPhone works only from a Home Screen install (iOS 16.4+). */}
        <link rel="manifest" href="/manifest.json" />
        <meta name="theme-color" content="#249E87" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content={PRODUCT_NAME} />
      </head>
      <body>
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}

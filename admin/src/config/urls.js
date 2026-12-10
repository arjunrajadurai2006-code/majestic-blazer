/**
 * Cross-Deployment URL Configuration for Majestic Blazer Atelier Admin Console
 *
 * Production Customer Storefront: https://majestic-blazer.vercel.app
 * Fallback precedence:
 *   1. VITE_CUSTOMER_APP_URL (Primary recommended variable)
 *   2. VITE_STOREFRONT_URL (Legacy variable for backward compatibility)
 *   3. Local dev host check (http://localhost:5173 in development)
 *   4. Production default domain (https://majestic-blazer.vercel.app)
 */
export const CUSTOMER_APP_URL = (() => {
  const envUrl = (import.meta.env.VITE_CUSTOMER_APP_URL || import.meta.env.VITE_STOREFRONT_URL || '').trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'majesticblazer.com' || host === 'www.majesticblazer.com' || host === 'majesticblazer.in' || host === 'www.majesticblazer.in') {
      return window.location.origin;
    }
    // If mounted under /admin on a unified host, customer storefront is same origin root
    if (window.location.pathname.startsWith('/admin')) {
      return window.location.origin;
    }
    // When testing local unified router (e.g. localhost:8787), route customer to worker root
    if ((host === 'localhost' || host === '127.0.0.1') && window.location.port === '8787') {
      return window.location.origin;
    }
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://localhost:5173';
    }
  }
  return 'https://majestic-blazer.vercel.app';
})();

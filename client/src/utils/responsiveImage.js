import { API_BASE } from '../services/api';

/**
 * Generates responsive srcSet attributes for local static WebP assets under /assets/.
 * External URLs and uploaded media paths are left untouched.
 */
const RESPONSIVE_FOLDERS = ['/assets/products/', '/assets/collections/', '/assets/craftsmanship/', '/assets/editorial/', '/assets/brand/'];

export const FALLBACK_PRODUCT_IMAGE = '/assets/products/imperial-navy-velvet-front.webp';

/**
 * Resolves backend-hosted media paths (/api/upload/... or /uploads/...) against
 * the configured API origin when frontend and backend are on separate hosts.
 */
export function resolveMediaUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('/api/') || url.startsWith('/uploads/')) {
    if (API_BASE.startsWith('http://') || API_BASE.startsWith('https://')) {
      try {
        return `${new URL(API_BASE).origin}${url}`;
      } catch {
        return url;
      }
    }
  }
  return url;
}

export function handleImageError(e) {
  const img = e.currentTarget;
  if (img.dataset.fallbackApplied) return;
  img.dataset.fallbackApplied = '1';
  img.srcset = '';
  img.src = FALLBACK_PRODUCT_IMAGE;
}

export function getResponsiveWebpSrcSet(src) {
  if (!src || typeof src !== 'string') return undefined;
  if (!src.endsWith('.webp')) return undefined;
  const matchesFolder = RESPONSIVE_FOLDERS.some((prefix) => src.startsWith(prefix));
  if (!matchesFolder) return undefined;

  const base = src.slice(0, -5);
  return `${base}-480w.webp 480w, ${base}-800w.webp 800w, ${src} 1200w`;
}

import { api } from './api';

export const DEFAULT_BRAND_TAGLINE = 'STYLE THAT SPEAKS.';

let cachedTagline = null;
let pendingRequest = null;

/**
 * Returns the latest cached Official Tagline or the default fallback.
 */
export function getCachedBrandTagline() {
  return cachedTagline || DEFAULT_BRAND_TAGLINE;
}

/**
 * Fetches the public Official Tagline from /api/settings, deduplicating concurrent requests
 * and preserving any previously loaded tagline if a transient API error occurs.
 */
export async function fetchBrandTagline() {
  if (!pendingRequest) {
    pendingRequest = api('/settings', { auth: false })
      .then((res) => {
        const raw = res?.data?.brand_tagline;
        if (typeof raw === 'string' && raw.trim()) {
          cachedTagline = raw.trim().toUpperCase();
        }
        return cachedTagline || DEFAULT_BRAND_TAGLINE;
      })
      .catch(() => cachedTagline || DEFAULT_BRAND_TAGLINE)
      .finally(() => {
        pendingRequest = null;
      });
  }
  return pendingRequest;
}

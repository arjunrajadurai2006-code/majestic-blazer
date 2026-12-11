import { createContext, useContext, useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { api, tokenStore } from '../services/api';
import { useAuth } from './AuthContext';

const WishlistContext = createContext(null);
const LEGACY_WISHLIST_LOCAL_KEY = 'mb_wishlist_ids';
const LEGACY_WISHLIST_ITEMS_KEY = 'mb_wishlist_items';

export function WishlistProvider({ children }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const [wishlistIds, setWishlistIds] = useState([]);
  const [wishlistItems, setWishlistItems] = useState([]);
  const [loading, setLoading] = useState(false);

  const loadWishlist = useCallback(async (overrideUserId = null) => {
    const activeUserId = overrideUserId || userIdRef.current;
    if (!activeUserId && !tokenStore.get()) return;
    setLoading(true);
    try {
      const res = await api.get('/wishlist');
      // Prevent stale response from populating state if user logged out or switched accounts mid-flight
      if (!tokenStore.get() || (userIdRef.current && activeUserId && userIdRef.current !== activeUserId)) {
        return;
      }
      const backendItems = res.data || [];
      setWishlistItems(backendItems);
      setWishlistIds(backendItems.map((i) => i.product_id || i.id));
    } catch (e) {
      console.error('Failed to fetch wishlist', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_WISHLIST_LOCAL_KEY);
      localStorage.removeItem(LEGACY_WISHLIST_ITEMS_KEY);
    } catch {
      // ignore storage errors
    }

    // Always clear previous user's wishlist immediately on auth state change
    setWishlistIds([]);
    setWishlistItems([]);

    if (userId) {
      loadWishlist(userId);
    } else {
      setLoading(false);
    }
  }, [userId, loadWishlist]);

  const toggleWishlist = useCallback(async (product) => {
    if (!userIdRef.current || !tokenStore.get()) return;
    const productId = product?.id || product?.product_id;
    if (!productId) return;

    const isPresent = wishlistIds.includes(productId);
    if (isPresent) {
      setWishlistIds((prev) => prev.filter((id) => id !== productId));
      setWishlistItems((prev) => prev.filter((i) => (i.product_id || i.id) !== productId));
      await api.delete(`/wishlist/${productId}`).catch(() => {});
    } else {
      setWishlistIds((prev) => [...new Set([...prev, productId])]);
      const newItem = {
        product_id: productId,
        id: productId,
        name: product.name,
        slug: product.slug,
        sale_price: product.sale_price,
        is_purchasable: product.is_purchasable,
        image_url: product.image_url || product.images?.[0]?.url,
      };
      setWishlistItems((prev) => {
        const filtered = prev.filter((i) => (i.product_id || i.id) !== productId);
        return [...filtered, newItem];
      });
      await api.post('/wishlist', { productId }).catch(() => {});
    }
  }, [wishlistIds]);

  const isWishlisted = useCallback((productId) => wishlistIds.includes(productId), [wishlistIds]);

  const value = useMemo(() => ({
    wishlistIds,
    wishlistItems,
    wishlistCount: wishlistIds.length,
    toggleWishlist,
    isWishlisted,
    loadWishlist,
    loading,
  }), [wishlistIds, wishlistItems, toggleWishlist, isWishlisted, loadWishlist, loading]);

  return <WishlistContext.Provider value={value}>{children}</WishlistContext.Provider>;
}

export const useWishlist = () => useContext(WishlistContext);

import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../services/api';
import { useAuth } from './AuthContext';

const CartContext = createContext(null);
const LEGACY_CART_KEY = 'mb_cart_v2';
const LEGACY_COUPON_KEY = 'mb_applied_coupon';
const getCartStorageKey = (userId) => (userId ? `mb_cart_v2_user_${userId}` : null);
const getCouponStorageKey = (userId) => (userId ? `mb_applied_coupon_user_${userId}` : null);

function readStoredCart(userId) {
  const key = getCartStorageKey(userId);
  if (!key) return [];
  try {
    const saved = localStorage.getItem(key);
    const parsed = saved ? JSON.parse(saved) : [];
    return Array.isArray(parsed) ? parsed.filter((i) => i && i.type === 'buy') : [];
  } catch {
    return [];
  }
}

function readStoredCoupon(userId) {
  const key = getCouponStorageKey(userId);
  if (!key) return null;
  try {
    const saved = localStorage.getItem(key);
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
}

export function CartProvider({ children }) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const loadedUserIdRef = useRef(null);

  const [items, setItems] = useState([]);
  const [appliedCoupon, setAppliedCoupon] = useState(null);

  // Clear any legacy unscoped cart/coupon keys and sync cart state with authenticated user
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_CART_KEY);
      localStorage.removeItem(LEGACY_COUPON_KEY);
    } catch {
      // ignore storage errors
    }

    if (!userId) {
      loadedUserIdRef.current = null;
      setItems([]);
      setAppliedCoupon(null);
      return;
    }

    const storedItems = readStoredCart(userId);
    const storedCoupon = readStoredCoupon(userId);
    loadedUserIdRef.current = userId;
    setItems(storedItems);
    setAppliedCoupon(storedCoupon);
  }, [userId]);

  useEffect(() => {
    if (!userId || loadedUserIdRef.current !== userId) return;
    const key = getCartStorageKey(userId);
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify(items));
    } catch (e) {
      console.error('Failed to save cart to localStorage', e);
    }
  }, [items, userId]);

  useEffect(() => {
    if (!userId || loadedUserIdRef.current !== userId) return;
    const key = getCouponStorageKey(userId);
    if (!key) return;
    try {
      if (appliedCoupon) {
        localStorage.setItem(key, JSON.stringify(appliedCoupon));
      } else {
        localStorage.removeItem(key);
      }
    } catch (e) {
      console.error('Failed to save coupon to localStorage', e);
    }
  }, [appliedCoupon, userId]);

  const addToCart = (product, variant, quantity = 1, authUserId = null) => {
    const activeUserId = authUserId || userIdRef.current;
    if (!activeUserId) {
      return { updated: false, quantity: 0, blocked: true };
    }

    const key = `buy_${product.id}_${variant.id}`;
    const baseItems = loadedUserIdRef.current === activeUserId ? items : readStoredCart(activeUserId);
    const existing = baseItems.find((i) => i.key === key);
    const maxStock = variant.stock_quantity || 10;
    const isUpdated = Boolean(existing);
    const finalQty = existing
      ? Math.min(existing.quantity + quantity, maxStock)
      : Math.min(quantity, maxStock);

    const buildUpdatedList = (prev) => {
      const source = loadedUserIdRef.current === activeUserId ? prev : readStoredCart(activeUserId);
      const existingIndex = source.findIndex((i) => i.key === key);
      if (existingIndex > -1) {
        const updated = [...source];
        const newQty = Math.min(updated[existingIndex].quantity + quantity, maxStock);
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: newQty,
          maxQuantity: maxStock,
        };
        return updated;
      }
      return [
        ...source,
        {
          key,
          type: 'buy',
          productId: product.id,
          variantId: variant.id,
          name: product.name,
          slug: product.slug,
          color: product.color,
          size: variant.size,
          sku: variant.sku,
          price: Number(product.sale_price),
          imageUrl: product.image_url || product.images?.[0]?.url,
          quantity: Math.min(quantity, maxStock),
          maxQuantity: maxStock,
        },
      ];
    };

    const nextItems = buildUpdatedList(baseItems);
    try {
      const storageKey = getCartStorageKey(activeUserId);
      if (storageKey) {
        localStorage.setItem(storageKey, JSON.stringify(nextItems));
      }
    } catch (e) {
      console.error('Failed to persist cart to localStorage', e);
    }
    loadedUserIdRef.current = activeUserId;
    setItems(nextItems);

    return { updated: isUpdated, quantity: finalQty };
  };

  const updateQuantity = (key, quantity) => {
    if (!userIdRef.current) return;
    setItems((prev) =>
      prev
        .map((item) => {
          if (item.key !== key) return item;
          const newQty = Math.max(1, Math.min(quantity, item.maxQuantity || 10));
          return { ...item, quantity: newQty };
        })
        .filter(Boolean)
    );
  };

  const removeFromCart = (key) => {
    if (!userIdRef.current) return;
    setItems((prev) => prev.filter((i) => i.key !== key));
  };

  const clearCart = () => {
    setItems([]);
    setAppliedCoupon(null);
    const activeUserId = userIdRef.current;
    if (activeUserId) {
      try {
        localStorage.removeItem(getCartStorageKey(activeUserId));
        localStorage.removeItem(getCouponStorageKey(activeUserId));
      } catch {
        // ignore storage errors
      }
    }
  };

  const applyCoupon = async (code) => {
    if (!userIdRef.current) {
      throw new Error('Authentication required to apply coupon');
    }
    const cartTotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);

    const res = await api.post('/coupons/validate', { code, cartTotal });
    setAppliedCoupon(res.data);
    return res.data;
  };

  const removeCoupon = () => {
    if (!userIdRef.current) return;
    setAppliedCoupon(null);
  };

  const totals = useMemo(() => {
    const buySubtotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const cartTotal = buySubtotal;
    let discount = 0;
    if (appliedCoupon) {
      if (appliedCoupon.discountType === 'percentage') {
        discount = (cartTotal * appliedCoupon.discountValue) / 100;
        if (appliedCoupon.maxDiscount && discount > appliedCoupon.maxDiscount) {
          discount = appliedCoupon.maxDiscount;
        }
      } else {
        discount = appliedCoupon.discountAmount || appliedCoupon.discountValue;
      }
      discount = Math.min(discount, cartTotal);
    }

    const deliveryFee = 0; // Complimentary luxury delivery
    const totalPayable = Math.max(0, cartTotal - discount + deliveryFee);

    return {
      buySubtotal,
      rentSubtotal: 0,
      depositSubtotal: 0,
      cartTotal,
      discount,
      deliveryFee,
      totalPayable,
      itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
    };
  }, [items, appliedCoupon]);

  const value = useMemo(() => ({
    items,
    appliedCoupon,
    addToCart,
    updateQuantity,
    removeFromCart,
    clearCart,
    applyCoupon,
    removeCoupon,
    ...totals,
  }), [items, appliedCoupon, totals]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext);


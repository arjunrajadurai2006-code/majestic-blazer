import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Store,
  Search,
  UserPlus,
  UserCheck,
  Plus,
  Minus,
  Trash2,
  Receipt,
  Download,
  Share2,
  Printer,
  CheckCircle2,
  History,
  X,
} from 'lucide-react';
import { api, getApiUrl, resolveMediaUrl } from '../services/api';
import ThermalReceiptModal from '../components/ThermalReceiptModal';
import shared from '../styles/adminShared.module.css';
import styles from './PosSales.module.css';

const PAYMENT_METHODS = ['Cash', 'UPI', 'Card', 'Bank Transfer'];
const FALLBACK_IMG = 'https://placehold.co/400x400/111111/cccccc?text=Majestic+Blazer';

const formatCurrency = (amt) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(Number(amt || 0));

export default function PosSales() {
  const [activeTab, setActiveTab] = useState('pos'); // 'pos' | 'history'

  // Catalog state
  const [products, setProducts] = useState([]);
  const [productSearch, setProductSearch] = useState('');
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [selectedSizes, setSelectedSizes] = useState({}); // productId -> variantId

  // Customer state
  const [customers, setCustomers] = useState([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState(null);
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ fullName: '', phone: '' });
  const [registeringCustomer, setRegisteringCustomer] = useState(false);

  // Cart & pricing state
  const [cart, setCart] = useState([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [manualDiscount, setManualDiscount] = useState('');
  const [taxRate, setTaxRate] = useState(0);

  // Payment state
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [paymentStatus, setPaymentStatus] = useState('paid'); // 'paid' | 'pending'
  const [transactionRef, setTransactionRef] = useState('');
  const [saleNotes, setSaleNotes] = useState('');
  const [submittingSale, setSubmittingSale] = useState(false);
  const [requestKey, setRequestKey] = useState(() => `pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  // Feedback & post-sale documents
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [completedSale, setCompletedSale] = useState(null);

  // History & modals
  const [salesHistory, setSalesHistory] = useState([]);
  const [historySearch, setHistorySearch] = useState('');
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [selectedHistorySale, setSelectedHistorySale] = useState(null);
  const [thermalOrderId, setThermalOrderId] = useState(null);
  const [invoicePreviewRef, setInvoicePreviewRef] = useState(null);
  const [invoicePreviewUrl, setInvoicePreviewUrl] = useState('');
  const [invoicePreviewLoading, setInvoicePreviewLoading] = useState(false);
  const [invoicePreviewError, setInvoicePreviewError] = useState('');
  const invoiceIframeRef = useRef(null);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    if (!invoicePreviewRef) {
      setInvoicePreviewUrl('');
      setInvoicePreviewError('');
      setInvoicePreviewLoading(false);
      return () => {};
    }

    async function loadPreview() {
      setInvoicePreviewLoading(true);
      setInvoicePreviewError('');
      setInvoicePreviewUrl('');
      try {
        const { blobUrl } = await api.fetchBlob(
          `/invoices/${encodeURIComponent(invoicePreviewRef)}/pdf?type=invoice`,
          `Majestic-Blazer-Invoice-${invoicePreviewRef}.pdf`
        );
        if (!active) {
          window.URL.revokeObjectURL(blobUrl);
          return;
        }
        objectUrl = blobUrl;
        setInvoicePreviewUrl(blobUrl);
      } catch (err) {
        if (active) {
          setInvoicePreviewError(err.message || 'Authentication required to preview invoice.');
        }
      } finally {
        if (active) setInvoicePreviewLoading(false);
      }
    }

    loadPreview();
    return () => {
      active = false;
      if (objectUrl) window.URL.revokeObjectURL(objectUrl);
    };
  }, [invoicePreviewRef]);

  const handleDownloadInvoicePdf = async (invoiceNumber) => {
    if (!invoiceNumber) return;
    try {
      setError('');
      await api.download(
        `/invoices/${encodeURIComponent(invoiceNumber)}/pdf?type=invoice`,
        `Majestic-Blazer-Invoice-${invoiceNumber}.pdf`
      );
    } catch (err) {
      const msg = err.message || 'Failed to download invoice PDF';
      if (invoicePreviewRef) setInvoicePreviewError(msg);
      else setError(msg);
    }
  };

  const loadProducts = useCallback(async (q = '') => {
    try {
      setLoadingProducts(true);
      const res = await api.get(`/pos/products${q ? `?search=${encodeURIComponent(q)}` : ''}`);
      const list = res.data || [];
      setProducts(list);
      setSelectedSizes((prev) => {
        const next = { ...prev };
        for (const p of list) {
          if (!next[p.id] && p.variants?.length) {
            const firstInStock = p.variants.find((v) => v.stock_quantity > 0) || p.variants[0];
            next[p.id] = firstInStock.id;
          }
        }
        return next;
      });
    } catch (err) {
      setError(err.message || 'Failed to load POS catalog');
    } finally {
      setLoadingProducts(false);
    }
  }, []);

  const loadCustomers = useCallback(async (q = '') => {
    try {
      const res = await api.get(`/pos/customers${q ? `?search=${encodeURIComponent(q)}` : ''}`);
      setCustomers(res.data || []);
    } catch {
      // Keep quiet on background search
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const res = await api.get('/settings');
      const rate = Number(res.data?.tax_percentage || 0);
      setTaxRate(Number.isFinite(rate) && rate >= 0 ? rate : 0);
    } catch {
      setTaxRate(0);
    }
  }, []);

  const loadSalesHistory = useCallback(async (q = '') => {
    try {
      setLoadingHistory(true);
      const res = await api.get(`/pos/sales${q ? `?search=${encodeURIComponent(q)}` : ''}`);
      setSalesHistory(res.data || []);
    } catch (err) {
      setError(err.message || 'Failed to load POS sales history');
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    loadProducts('');
    loadCustomers('');
    loadSettings();
    loadSalesHistory('');
  }, [loadProducts, loadCustomers, loadSettings, loadSalesHistory]);

  const handleRegisterCustomer = async (e) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setRegisteringCustomer(true);
    try {
      const res = await api.post('/pos/customers', newCustomer);
      setSelectedCustomer(res.data);
      setShowNewCustomer(false);
      setNewCustomer({ fullName: '', phone: '' });
      setSuccessMsg(`Registered and selected customer: ${res.data.full_name}`);
      loadCustomers(customerSearch);
    } catch (err) {
      setError(err.message || 'Failed to register customer');
    } finally {
      setRegisteringCustomer(false);
    }
  };

  const addToCart = (product, explicitVariantId = null) => {
    setError('');
    const variantId = explicitVariantId || selectedSizes[product.id];
    const variant = (product.variants || []).find((v) => v.id === variantId);
    if (!variant) {
      setError('Please select a blazer size first.');
      return;
    }
    if (variant.stock_quantity <= 0) {
      setError(`"${product.name}" (Size ${variant.size}) is out of stock.`);
      return;
    }

    setCart((prev) => {
      const idx = prev.findIndex((c) => c.variantId === variant.id);
      if (idx >= 0) {
        if (prev[idx].quantity + 1 > variant.stock_quantity) {
          setError(`Only ${variant.stock_quantity} unit(s) available for ${product.name} (${variant.size}).`);
          return prev;
        }
        return prev.map((c, i) => (i === idx ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          productId: product.id,
          variantId: variant.id,
          name: product.name,
          imageUrl: product.image_url || FALLBACK_IMG,
          sku: variant.sku,
          size: variant.size,
          unitPrice: Number(product.sale_price),
          availableStock: variant.stock_quantity,
          quantity: 1,
        },
      ];
    });
  };

  const handleProductDragStart = (e, product) => {
    const variantId = selectedSizes[product.id];
    e.dataTransfer.setData(
      'application/json',
      JSON.stringify({ productId: product.id, variantId })
    );
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleDropZoneDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!isDragOver) setIsDragOver(true);
  };

  const handleDropZoneDragLeave = () => {
    setIsDragOver(false);
  };

  const handleDropZoneDrop = (e) => {
    e.preventDefault();
    setIsDragOver(false);
    try {
      const raw = e.dataTransfer.getData('application/json');
      if (!raw) return;
      const { productId, variantId } = JSON.parse(raw);
      const product = products.find((p) => p.id === productId);
      if (product) {
        addToCart(product, variantId);
      }
    } catch {
      // Ignore invalid drop payload
    }
  };

  const updateCartQty = (variantId, delta) => {
    setError('');
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.variantId !== variantId) return item;
          const nextQty = item.quantity + delta;
          if (nextQty <= 0) return null;
          if (nextQty > item.availableStock) {
            setError(`Insufficient stock for ${item.name} (${item.size}). Available: ${item.availableStock}`);
            return item;
          }
          return { ...item, quantity: nextQty };
        })
        .filter(Boolean)
    );
  };

  const removeCartItem = (variantId) => {
    setCart((prev) => prev.filter((item) => item.variantId !== variantId));
  };

  const subtotal = useMemo(
    () => Math.round(cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0) * 100) / 100,
    [cart]
  );

  const discountAmount = useMemo(() => {
    if (appliedCoupon) return Math.min(subtotal, Number(appliedCoupon.discountAmount || 0));
    const parsed = Number(manualDiscount || 0);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(subtotal, Math.round(parsed * 100) / 100);
  }, [appliedCoupon, manualDiscount, subtotal]);

  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const taxAmount = Math.round(((taxableAmount * taxRate) / 100) * 100) / 100;
  const finalTotal = Math.max(0, Math.round((taxableAmount + taxAmount) * 100) / 100);

  const handleApplyCoupon = async () => {
    if (!couponInput.trim() || subtotal <= 0) return;
    setError('');
    try {
      const res = await api.post('/coupons/validate', { code: couponInput.trim(), cartTotal: subtotal });
      setAppliedCoupon(res.data);
      setManualDiscount('');
      setSuccessMsg(`Coupon ${res.data.code} applied (-${formatCurrency(res.data.discountAmount)})`);
    } catch (err) {
      setError(err.message || 'Invalid coupon code');
    }
  };

  const handleCompleteSale = async (e) => {
    e.preventDefault();
    if (submittingSale) return;
    setError('');
    setSuccessMsg('');

    if (!selectedCustomer) {
      setError('Please select or register a customer before completing the sale.');
      return;
    }
    if (!cart.length || subtotal <= 0) {
      setError('Please add at least one product to the sale.');
      return;
    }
    const rawDiscount = appliedCoupon ? 0 : Number(manualDiscount || 0);
    if (!appliedCoupon && (Number.isNaN(rawDiscount) || rawDiscount < 0 || rawDiscount > subtotal)) {
      setError('Authorized discount must be between ₹0 and the sale subtotal.');
      return;
    }
    if (!Number.isFinite(finalTotal) || finalTotal <= 0) {
      setError('Payable total must be greater than ₹0.00 to complete a sale.');
      return;
    }
    if (paymentMethod === 'UPI' && paymentStatus === 'paid' && transactionRef.trim().length < 4) {
      setError('Please enter a valid UPI transaction / reference ID (at least 4 characters).');
      return;
    }

    setSubmittingSale(true);
    try {
      const res = await api.post('/pos/sales', {
        customerId: selectedCustomer.id,
        items: cart.map((c) => ({ variantId: c.variantId, quantity: c.quantity })),
        paymentMethod,
        paymentStatus,
        transactionRef: transactionRef.trim(),
        couponCode: appliedCoupon?.code || '',
        manualDiscount: appliedCoupon ? 0 : rawDiscount,
        notes: saleNotes.trim(),
        clientRequestId: requestKey,
      });

      const sale = res.data;
      setCompletedSale(sale);
      setSuccessMsg(`Walk-in sale ${sale.order.order_number} recorded (${sale.invoice.invoice_number}).`);
      setCart([]);
      setAppliedCoupon(null);
      setCouponInput('');
      setManualDiscount('');
      setTransactionRef('');
      setSaleNotes('');
      setRequestKey(`pos_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

      // Refresh inventory & sales history, then navigate to Sales History & open receipt
      loadProducts(productSearch);
      await loadSalesHistory('');
      setHistorySearch('');
      setActiveTab('history');
      if (sale.order?.id) {
        setThermalOrderId(sale.order.id);
      }
    } catch (err) {
      setError(err.message || 'Failed to complete POS sale');
    } finally {
      setSubmittingSale(false);
    }
  };

  const handleShareDocument = async (title, url) => {
    try {
      if (navigator.share) {
        await navigator.share({ title, url });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
        setSuccessMsg('Document link copied to clipboard.');
      }
    } catch {
      // User cancelled share dialog
    }
  };

  return (
    <div>
      <div className={shared.pageHeader}>
        <div>
          <h1>POS / Walk-in Sales</h1>
          <p className={shared.subtitle}>
            In-store billing, registered patron checkout, live inventory deduction &amp; thermal/A4 documents
          </p>
        </div>
        <div className={shared.headerActions}>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === 'pos' ? styles.tabBtnActive : ''}`}
            onClick={() => setActiveTab('pos')}
          >
            <Store size={15} /> New Walk-in Sale
          </button>
          <button
            type="button"
            className={`${styles.tabBtn} ${activeTab === 'history' ? styles.tabBtnActive : ''}`}
            onClick={() => {
              setActiveTab('history');
              loadSalesHistory(historySearch);
            }}
          >
            <History size={15} /> POS Sales History ({salesHistory.length})
          </button>
        </div>
      </div>

      {error && (
        <div className={`${shared.badge} ${shared.badgeDanger}`} style={{ marginBottom: '1rem', display: 'block', padding: '10px 14px' }}>
          {error}
        </div>
      )}
      {successMsg && (
        <div className={`${shared.badge} ${shared.badgeSuccess}`} style={{ marginBottom: '1rem', display: 'block', padding: '10px 14px' }}>
          {successMsg}
        </div>
      )}

      {completedSale && activeTab === 'pos' && (
        <div className={styles.receiptBanner}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, color: '#111111' }}>
              <CheckCircle2 size={18} color="#16a34a" />
              <span>Sale Completed: {completedSale.order.order_number}</span>
            </div>
            <div style={{ fontSize: '0.84rem', color: '#475569', marginTop: '4px' }}>
              Patron: <strong>{completedSale.customer?.full_name}</strong> | Invoice: <strong>{completedSale.invoice?.invoice_number}</strong> | Total: <strong>{formatCurrency(completedSale.order.total)}</strong>
            </div>
          </div>
          <div className={styles.actionRow}>
            <button
              type="button"
              className={shared.btnPrimary}
              onClick={() => setThermalOrderId(completedSale.order.id)}
            >
              <Receipt size={14} /> Thermal Receipt
            </button>
            <button
              type="button"
              className={shared.btnSecondary}
              onClick={() => handleDownloadInvoicePdf(completedSale.invoice?.invoice_number)}
            >
              <Download size={14} /> Download PDF
            </button>
            <button
              type="button"
              className={shared.btnSecondary}
              onClick={() =>
                handleShareDocument(
                  `Invoice ${completedSale.invoice?.invoice_number}`,
                  getApiUrl(`/invoices/${completedSale.invoice?.invoice_number}/pdf?type=invoice`)
                )
              }
            >
              <Share2 size={14} /> Share
            </button>
          </div>
        </div>
      )}

      {activeTab === 'pos' ? (
        <div className={styles.posGrid}>
          {/* LEFT SECTION: PRODUCT SELECTION */}
          <div className={styles.panel}>
            <h2 className={styles.panelTitle}>
              <span>1. Product Selection</span>
              <span style={{ fontSize: '0.78rem', fontWeight: 500, color: '#666666' }}>{products.length} items</span>
            </h2>

            <div className={shared.filterBar} style={{ marginBottom: '0.5rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', flex: 1 }}>
                <Search size={17} color="#777" style={{ marginRight: '8px' }} />
                <input
                  type="text"
                  className={shared.searchInput}
                  placeholder="Search blazer by name, SKU, or color..."
                  value={productSearch}
                  onChange={(e) => {
                    setProductSearch(e.target.value);
                    loadProducts(e.target.value);
                  }}
                />
              </div>
            </div>

            {loadingProducts ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: '#777' }}>Loading store inventory...</div>
            ) : products.length === 0 ? (
              <div className={shared.emptyState}>No matching active blazers found.</div>
            ) : (
              <div className={styles.productGrid}>
                {products.map((p) => {
                  const selectedVariant = (p.variants || []).find((v) => v.id === selectedSizes[p.id]) || p.variants?.[0];
                  const avail = Number(selectedVariant?.stock_quantity || 0);
                  return (
                    <div
                      key={p.id}
                      className={styles.productCard}
                      draggable={Boolean(selectedVariant && avail > 0)}
                      onDragStart={(e) => handleProductDragStart(e, p)}
                      style={{ cursor: selectedVariant && avail > 0 ? 'grab' : 'default' }}
                    >
                      <img
                        src={resolveMediaUrl(p.image_url || FALLBACK_IMG)}
                        alt={p.name}
                        className={styles.productThumb}
                        onError={(e) => {
                          if (!e.currentTarget.dataset.fb) {
                            e.currentTarget.dataset.fb = '1';
                            e.currentTarget.src = FALLBACK_IMG;
                          }
                        }}
                      />
                      <div className={styles.productName}>{p.name}</div>
                      <div className={styles.productMeta}>
                        <span>SKU: {selectedVariant?.sku || '—'}</span>
                        <span className={styles.priceTag}>{formatCurrency(p.sale_price)}</span>
                      </div>

                      <div className={styles.sizePills}>
                        {(p.variants || []).map((v) => (
                          <button
                            key={v.id}
                            type="button"
                            onClick={() => setSelectedSizes((prev) => ({ ...prev, [p.id]: v.id }))}
                            className={`${styles.sizePill} ${selectedVariant?.id === v.id ? styles.sizePillSelected : ''} ${v.stock_quantity <= 0 ? styles.sizePillOut : ''}`}
                          >
                            {v.size}
                          </button>
                        ))}
                      </div>

                      <div className={styles.productMeta}>
                        <span>Stock ({selectedVariant?.size || '—'}):</span>
                        <strong style={{ color: avail > 0 ? '#15803d' : '#b91c1c' }}>
                          {avail > 0 ? `${avail} available` : 'Out of stock'}
                        </strong>
                      </div>

                      <button
                        type="button"
                        className={shared.btnPrimary}
                        disabled={!selectedVariant || avail <= 0}
                        onClick={() => addToCart(p)}
                        style={{ width: '100%', justifyContent: 'center', opacity: !selectedVariant || avail <= 0 ? 0.5 : 1 }}
                      >
                        <Plus size={14} /> Add to Sale
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* RIGHT SECTION: CURRENT SALE */}
          <form className={styles.panel} onSubmit={handleCompleteSale}>
            <h2 className={styles.panelTitle}>
              <span>2. Current Walk-in Sale</span>
            </h2>

            {/* Customer Selection & Registration */}
            <div className={styles.customerBox}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <strong style={{ fontSize: '0.84rem', color: '#111111' }}>Registered Customer *</strong>
                <button
                  type="button"
                  className={shared.btnSecondary}
                  style={{ padding: '4px 10px', fontSize: '0.76rem' }}
                  onClick={() => setShowNewCustomer((v) => !v)}
                >
                  <UserPlus size={13} /> {showNewCustomer ? 'Select Existing' : 'New Customer'}
                </button>
              </div>

              {showNewCustomer ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <input
                    type="text"
                    className={shared.input}
                    placeholder="Full Name *"
                    value={newCustomer.fullName}
                    onChange={(e) => setNewCustomer((prev) => ({ ...prev, fullName: e.target.value }))}
                  />
                  <input
                    type="tel"
                    className={shared.input}
                    placeholder="Phone Number (10-15 digits) *"
                    value={newCustomer.phone}
                    onChange={(e) => setNewCustomer((prev) => ({ ...prev, phone: e.target.value }))}
                  />
                  <button
                    type="button"
                    className={shared.btnPrimary}
                    disabled={registeringCustomer}
                    onClick={handleRegisterCustomer}
                  >
                    {registeringCustomer ? 'Registering...' : 'Save & Select Customer'}
                  </button>
                </div>
              ) : (
                <>
                  {selectedCustomer && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', background: '#0a0a0a', color: '#ffffff', borderRadius: '6px', marginBottom: '8px', fontSize: '0.82rem' }}>
                      <div>
                        <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <UserCheck size={14} /> {selectedCustomer.full_name}
                        </div>
                        <div style={{ color: '#cccccc', fontSize: '0.76rem' }}>
                          {selectedCustomer.phone || 'No phone'}{selectedCustomer.email ? ` • ${selectedCustomer.email}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedCustomer(null)}
                        style={{ background: 'transparent', border: 'none', color: '#ffffff', cursor: 'pointer' }}
                        aria-label="Clear selected customer"
                      >
                        <X size={15} />
                      </button>
                    </div>
                  )}

                  <input
                    type="text"
                    className={shared.input}
                    placeholder="Search customer by name, phone, or email..."
                    value={customerSearch}
                    onChange={(e) => {
                      setCustomerSearch(e.target.value);
                      loadCustomers(e.target.value);
                    }}
                  />
                  <div className={styles.customerList}>
                    {customers.length === 0 ? (
                      <div style={{ padding: '10px', fontSize: '0.8rem', color: '#777' }}>No customers found. Register a new customer above.</div>
                    ) : (
                      customers.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className={styles.customerOption}
                          onClick={() => setSelectedCustomer(c)}
                        >
                          <div>
                            <div style={{ fontWeight: 600, color: '#111' }}>{c.full_name}</div>
                            <div style={{ color: '#666', fontSize: '0.75rem' }}>{c.phone || '—'}{c.email ? ` • ${c.email}` : ''}</div>
                          </div>
                          <span style={{ fontSize: '0.74rem', color: '#555' }}>Select</span>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Cart Items (Drag & Drop Zone) */}
            <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: '6px', color: '#111111' }}>
              Sale Items ({cart.reduce((s, i) => s + i.quantity, 0)})
            </div>
            <div
              className={`${styles.dropZone} ${isDragOver ? styles.dropZoneActive : ''}`}
              onDragOver={handleDropZoneDragOver}
              onDragLeave={handleDropZoneDragLeave}
              onDrop={handleDropZoneDrop}
              data-testid="pos-sale-dropzone"
            >
              {cart.length === 0 ? (
                <div style={{ padding: '14px', textAlign: 'center', fontSize: '0.82rem', color: '#777' }}>
                  Drag blazers here or click Add to Sale from the product catalog on the left.
                </div>
              ) : (
                <div className={styles.cartList} style={{ marginBottom: 0 }}>
                  {cart.map((item) => (
                    <div key={item.variantId} className={styles.cartRow}>
                      <img
                        src={resolveMediaUrl(item.imageUrl || FALLBACK_IMG)}
                        alt={item.name}
                        className={styles.cartThumb}
                        onError={(e) => {
                          if (!e.currentTarget.dataset.fb) {
                            e.currentTarget.dataset.fb = '1';
                            e.currentTarget.src = FALLBACK_IMG;
                          }
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: '0.84rem', color: '#111' }}>{item.name}</div>
                        <div style={{ fontSize: '0.75rem', color: '#666' }}>
                          Size {item.size} • {item.sku} • {formatCurrency(item.unitPrice)}
                        </div>
                      </div>
                      <div className={styles.cartLineTotal}>
                        {formatCurrency(item.unitPrice * item.quantity)}
                      </div>
                      <div className={styles.qtyCtrl}>
                        <button type="button" className={styles.qtyBtn} onClick={() => updateCartQty(item.variantId, -1)} aria-label="Decrease quantity">
                          <Minus size={12} />
                        </button>
                        <span style={{ minWidth: '20px', textAlign: 'center', fontWeight: 600, fontSize: '0.84rem' }}>{item.quantity}</span>
                        <button type="button" className={styles.qtyBtn} onClick={() => updateCartQty(item.variantId, 1)} aria-label="Increase quantity">
                          <Plus size={12} />
                        </button>
                        <button type="button" className={styles.qtyBtn} onClick={() => removeCartItem(item.variantId)} aria-label="Remove item">
                          <Trash2 size={12} color="#b91c1c" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Coupon / Discount */}
            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
              <input
                type="text"
                className={shared.input}
                placeholder="Coupon code (optional)"
                value={couponInput}
                onChange={(e) => setCouponInput(e.target.value)}
              />
              <button type="button" className={shared.btnSecondary} onClick={handleApplyCoupon}>
                Apply
              </button>
              {appliedCoupon && (
                <button type="button" className={shared.btnSecondary} onClick={() => { setAppliedCoupon(null); setCouponInput(''); }}>
                  Clear
                </button>
              )}
            </div>

            {!appliedCoupon && (
              <div className={shared.formGroup} style={{ marginBottom: '0.75rem' }}>
                <label style={{ fontSize: '0.78rem' }}>Authorized Discount (INR, optional)</label>
                <input
                  type="number"
                  min="0"
                  max={subtotal || undefined}
                  step="1"
                  className={shared.input}
                  placeholder="0"
                  disabled={cart.length === 0}
                  value={manualDiscount}
                  onChange={(e) => setManualDiscount(e.target.value)}
                />
              </div>
            )}

            {/* Payment Method & Confirmation */}
            <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: '6px', color: '#111111' }}>
              Payment Method *
            </div>
            <div className={styles.methodGrid}>
              {PAYMENT_METHODS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`${styles.methodBtn} ${paymentMethod === m ? styles.methodBtnActive : ''}`}
                  onClick={() => setPaymentMethod(m)}
                >
                  {m}
                </button>
              ))}
            </div>

            {paymentMethod !== 'Cash' && (
              <div className={shared.formGroup} style={{ marginBottom: '0.75rem' }}>
                <label style={{ fontSize: '0.78rem' }}>Transaction / Reference ID ({paymentMethod})</label>
                <input
                  type="text"
                  className={shared.input}
                  placeholder="e.g. UTR / Auth Code / Ref #"
                  value={transactionRef}
                  onChange={(e) => setTransactionRef(e.target.value)}
                />
              </div>
            )}

            <div className={shared.formGroup} style={{ marginBottom: '0.75rem' }}>
              <label style={{ fontSize: '0.78rem' }}>Payment Confirmation Status</label>
              <select className={shared.select} value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)}>
                <option value="paid">Paid — Payment Receipt Confirmed</option>
                <option value="pending">Pending — Payment Awaited</option>
              </select>
            </div>

            <div className={shared.formGroup} style={{ marginBottom: '0.75rem' }}>
              <label style={{ fontSize: '0.78rem' }}>Sale / Fitting Notes (optional)</label>
              <input
                type="text"
                className={shared.input}
                placeholder="Sleeve tailoring notes or remark..."
                value={saleNotes}
                onChange={(e) => setSaleNotes(e.target.value)}
              />
            </div>

            {/* Summary */}
            <div className={styles.summaryBox}>
              <div className={styles.summaryRow}>
                <span>Subtotal</span>
                <span>{formatCurrency(subtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div className={styles.summaryRow} style={{ color: '#15803d' }}>
                  <span>Discount {appliedCoupon ? `(${appliedCoupon.code})` : ''}</span>
                  <span>-{formatCurrency(discountAmount)}</span>
                </div>
              )}
              <div className={styles.summaryRow}>
                <span>Taxable Amount</span>
                <span>{formatCurrency(taxableAmount)}</span>
              </div>
              <div className={styles.summaryRow}>
                <span>GST ({taxRate}%)</span>
                <span>{formatCurrency(taxAmount)}</span>
              </div>
              <div className={styles.summaryTotal}>
                <span>Payable Total</span>
                <span>{formatCurrency(finalTotal)}</span>
              </div>
            </div>

            <button
              type="submit"
              className={shared.btnPrimary}
              disabled={submittingSale || !cart.length || !selectedCustomer || finalTotal <= 0}
              style={{ width: '100%', justifyContent: 'center', marginTop: '1rem', padding: '12px' }}
            >
              {submittingSale ? 'Processing Walk-in Sale...' : `Complete POS Sale (${formatCurrency(finalTotal)})`}
            </button>
          </form>
        </div>
      ) : (
        /* POS SALES HISTORY */
        <div className={styles.panel}>
          <div className={shared.filterBar}>
            <div style={{ display: 'flex', alignItems: 'center', flex: 1 }}>
              <Search size={17} color="#777" style={{ marginRight: '8px' }} />
              <input
                type="text"
                className={shared.searchInput}
                placeholder="Search POS sales by order #, invoice #, patron name, phone..."
                value={historySearch}
                onChange={(e) => {
                  setHistorySearch(e.target.value);
                  loadSalesHistory(e.target.value);
                }}
              />
            </div>
          </div>

          {loadingHistory ? (
            <div style={{ padding: '2rem', textAlign: 'center', color: '#777' }}>Loading POS sales history...</div>
          ) : salesHistory.length === 0 ? (
            <div className={shared.emptyState}>No walk-in POS sales recorded yet.</div>
          ) : (
            <div className={shared.tableWrap}>
              <table className={shared.table}>
                <thead>
                  <tr>
                    <th>POS Order #</th>
                    <th>Date &amp; Time</th>
                    <th>Customer</th>
                    <th>Items</th>
                    <th>Total</th>
                    <th>Payment</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {salesHistory.map((sale) => (
                    <tr key={sale.id}>
                      <td>
                        <strong>{sale.order_number}</strong>
                        <div style={{ fontSize: '0.74rem', color: '#666' }}>{sale.invoice_number || '—'}</div>
                      </td>
                      <td style={{ fontSize: '0.8rem', color: '#555' }}>
                        {new Date(sale.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{sale.customer_name}</div>
                        <div style={{ fontSize: '0.75rem', color: '#666' }}>{sale.customer_phone || sale.customer_email}</div>
                      </td>
                      <td style={{ fontSize: '0.8rem' }}>
                        {(sale.items || []).map((it, idx) => (
                          <div key={idx}>{it.productName} ({it.size}) × {it.quantity}</div>
                        ))}
                      </td>
                      <td><strong>{formatCurrency(sale.total)}</strong></td>
                      <td>
                        <div>{sale.payment_method}</div>
                        <span className={`${shared.badge} ${sale.payment_status === 'paid' ? shared.badgeSuccess : shared.badgeWarning}`}>
                          {sale.payment_status === 'paid' ? 'paid' : 'pending'}
                        </span>
                      </td>
                      <td>
                        <span className={`${shared.badge} ${sale.sale_status === 'delivered' ? shared.badgeSuccess : shared.badgeWarning}`}>
                          {sale.sale_status}
                        </span>
                      </td>
                      <td>
                        <div className={styles.actionRow}>
                          <button type="button" className={shared.btnSecondary} style={{ padding: '5px 8px', fontSize: '0.75rem' }} onClick={() => setSelectedHistorySale(sale)}>
                            Details
                          </button>
                          <button type="button" className={shared.btnSecondary} style={{ padding: '5px 8px', fontSize: '0.75rem' }} onClick={() => setThermalOrderId(sale.id)}>
                            <Receipt size={13} /> Receipt
                          </button>
                          {sale.invoice_number && (
                            <>
                              <button type="button" className={shared.btnSecondary} style={{ padding: '5px 8px', fontSize: '0.75rem' }} onClick={() => setInvoicePreviewRef(sale.invoice_number)}>
                                <Printer size={13} /> Invoice
                              </button>
                              <button
                                type="button"
                                className={shared.btnSecondary}
                                style={{ padding: '5px 8px', fontSize: '0.75rem' }}
                                onClick={() => handleDownloadInvoicePdf(sale.invoice_number)}
                              >
                                <Download size={13} /> PDF
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sale Details Modal */}
      {selectedHistorySale && (
        <div className={shared.modalOverlay}>
          <div className={shared.modalContent}>
            <div className={shared.modalHeader}>
              <h2>POS Sale Details — {selectedHistorySale.order_number}</h2>
              <button type="button" className={shared.closeBtn} onClick={() => setSelectedHistorySale(null)}>&times;</button>
            </div>
            <p style={{ fontSize: '0.88rem', marginBottom: '0.5rem' }}>
              <strong>Customer:</strong> {selectedHistorySale.customer_name} ({selectedHistorySale.customer_phone}{selectedHistorySale.customer_email ? ` • ${selectedHistorySale.customer_email}` : ''})
            </p>
            <p style={{ fontSize: '0.88rem', marginBottom: '0.5rem' }}>
              <strong>Invoice:</strong> {selectedHistorySale.invoice_number} | <strong>Payment:</strong> {selectedHistorySale.payment_method} ({selectedHistorySale.payment_status})
            </p>
            {selectedHistorySale.provider_payment_id && (
              <p style={{ fontSize: '0.84rem', color: '#555', marginBottom: '0.75rem' }}>
                <strong>Reference:</strong> {selectedHistorySale.provider_payment_id}
              </p>
            )}
            <div className={shared.tableWrap}>
              <table className={shared.table}>
                <thead>
                  <tr><th>Item</th><th>Size</th><th>Qty</th><th>Rate</th></tr>
                </thead>
                <tbody>
                  {(selectedHistorySale.items || []).map((it, i) => (
                    <tr key={i}>
                      <td>{it.productName}</td>
                      <td>{it.size}</td>
                      <td>{it.quantity}</td>
                      <td>{formatCurrency(it.unitPrice)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ marginTop: '1rem', textAlign: 'right', fontSize: '0.92rem' }}>
              Subtotal: {formatCurrency(selectedHistorySale.subtotal)} | Discount: -{formatCurrency(selectedHistorySale.discount)} | GST: {formatCurrency(selectedHistorySale.tax)} | <strong>Total: {formatCurrency(selectedHistorySale.total)}</strong>
            </div>
          </div>
        </div>
      )}

      {/* A4 Invoice Preview & Print Modal */}
      {invoicePreviewRef && (
        <div className={shared.modalOverlay}>
          <div className={shared.modalContent} style={{ maxWidth: '860px', width: '95%' }}>
            <div className={shared.modalHeader}>
              <h2>A4 Invoice — {invoicePreviewRef}</h2>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {invoicePreviewUrl && (
                  <button
                    type="button"
                    className={shared.btnSecondary}
                    onClick={() => invoiceIframeRef.current?.contentWindow?.print()}
                  >
                    <Printer size={14} /> Print A4
                  </button>
                )}
                <button
                  type="button"
                  className={shared.btnPrimary}
                  onClick={() => handleDownloadInvoicePdf(invoicePreviewRef)}
                  disabled={invoicePreviewLoading}
                >
                  <Download size={14} /> Download / Print A4 PDF
                </button>
                <button type="button" className={shared.closeBtn} onClick={() => setInvoicePreviewRef(null)}>&times;</button>
              </div>
            </div>
            {invoicePreviewLoading ? (
              <div style={{ padding: '3rem', textAlign: 'center', color: '#555' }}>Loading authenticated A4 invoice preview...</div>
            ) : invoicePreviewError ? (
              <div className={`${shared.badge} ${shared.badgeDanger}`} style={{ display: 'block', padding: '14px 16px', margin: '1rem 0' }}>
                {invoicePreviewError}
              </div>
            ) : invoicePreviewUrl ? (
              <iframe
                ref={invoiceIframeRef}
                title={`Invoice ${invoicePreviewRef}`}
                src={invoicePreviewUrl}
                style={{ width: '100%', height: '65vh', border: '1px solid #e5e7eb', borderRadius: '6px' }}
              />
            ) : null}
          </div>
        </div>
      )}

      {/* Existing 80mm Thermal Receipt Modal */}
      {thermalOrderId && (
        <ThermalReceiptModal
          orderId={thermalOrderId}
          lookupType="order"
          onClose={() => setThermalOrderId(null)}
        />
      )}
    </div>
  );
}

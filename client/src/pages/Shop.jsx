import { useEffect, useState, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SlidersHorizontal, X, RotateCcw } from 'lucide-react';
import ProductCard from '../components/common/ProductCard';
import QuickViewModal from '../components/common/QuickViewModal';
import CategoryShowcase from '../components/shop/CategoryShowcase';
import ChestSizeSlider from '../components/shop/ChestSizeSlider';
import { api } from '../services/api';
import { useDocumentSeo } from '../utils/seo';
import styles from './Shop.module.css';

const SIZES = ['36R', '38R', '40R', '42R', '44R'];
const COLORS = ['Midnight Navy', 'Onyx Black', 'Charcoal Grey', 'Wine Burgundy', 'Sand Tan', 'Oxford Navy'];

export default function Shop() {
  useDocumentSeo({
    title: 'Shop Tailored Blazers | MAJESTIC BLAZER',
    description:
      'Explore hand-canvassed formal blazers, midnight velvets, double-breasted classics, and black-tie tuxedos with complimentary master alterations.',
    path: '/shop',
  });

  const [searchParams, setSearchParams] = useSearchParams();

  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoriesError, setCategoriesError] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [quickViewProduct, setQuickViewProduct] = useState(null);
  const filterToggleBtnRef = useRef(null);

  // Filter states derived from search params
  const currentCategory = searchParams.get('category') || '';
  const currentSearch = searchParams.get('search') || '';
  const currentColor = searchParams.get('color') || '';
  const currentSize = searchParams.get('size') || '';
  const currentSort = searchParams.get('sort') || 'newest';
  const currentPage = Math.max(1, Number(searchParams.get('page')) || 1);
  const currentMinPrice = searchParams.get('minPrice') || '';
  const currentMaxPrice = searchParams.get('maxPrice') || '';

  const [minPriceDraft, setMinPriceDraft] = useState(currentMinPrice);
  const [maxPriceDraft, setMaxPriceDraft] = useState(currentMaxPrice);

  useEffect(() => {
    setMinPriceDraft(currentMinPrice);
  }, [currentMinPrice]);

  useEffect(() => {
    setMaxPriceDraft(currentMaxPrice);
  }, [currentMaxPrice]);

  const handleQuickView = useCallback((prod) => setQuickViewProduct(prod), []);

  // Prevent background scroll and allow Escape key to close mobile filter drawer
  useEffect(() => {
    if (!mobileFilterOpen) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileFilterOpen(false);
        requestAnimationFrame(() => filterToggleBtnRef.current?.focus());
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileFilterOpen]);

  // Load categories from backend API
  useEffect(() => {
    let active = true;
    setCategoriesLoading(true);
    api.get('/categories')
      .then((res) => {
        if (!active) return;
        setCategories(res.data || []);
        setCategoriesError(false);
      })
      .catch(() => {
        if (!active) return;
        setCategoriesError(true);
      })
      .finally(() => {
        if (active) setCategoriesLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Fetch products when query params change
  useEffect(() => {
    let active = true;
    async function fetchProducts() {
      setLoading(true);
      try {
        const query = new URLSearchParams();
        if (currentCategory) query.set('category', currentCategory);
        if (currentSearch) query.set('search', currentSearch);
        if (currentColor) query.set('color', currentColor);
        if (currentSize) query.set('size', currentSize);
        if (currentSort) query.set('sort', currentSort);
        if (currentMinPrice) query.set('minPrice', currentMinPrice);
        if (currentMaxPrice) query.set('maxPrice', currentMaxPrice);
        query.set('page', currentPage);
        query.set('limit', 12);

        const res = await api.get(`/products?${query.toString()}`);
        if (!active) return;
        setProducts(res.data || []);
        setTotal(res.meta?.total || 0);
      } catch (err) {
        if (!active) return;
        console.error('Failed to load products', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    fetchProducts();
    return () => {
      active = false;
    };
  }, [searchParams]);

  const updateParam = useCallback((key, val) => {
    const next = new URLSearchParams(searchParams);
    if (val) {
      next.set(key, val);
    } else {
      next.delete(key);
    }
    if (key !== 'page') {
      next.set('page', '1'); // reset page on filter change
    }
    setSearchParams(next);
  }, [searchParams, setSearchParams]);

  // Debounce price inputs so typing doesn't trigger an API fetch on every keystroke (improves INP)
  useEffect(() => {
    if (minPriceDraft === currentMinPrice) return;
    const timer = setTimeout(() => updateParam('minPrice', minPriceDraft), 300);
    return () => clearTimeout(timer);
  }, [minPriceDraft, currentMinPrice, updateParam]);

  useEffect(() => {
    if (maxPriceDraft === currentMaxPrice) return;
    const timer = setTimeout(() => updateParam('maxPrice', maxPriceDraft), 300);
    return () => clearTimeout(timer);
  }, [maxPriceDraft, currentMaxPrice, updateParam]);

  const clearAllFilters = () => {
    setSearchParams(new URLSearchParams());
  };

  const hasActiveFilters = Boolean(
    currentCategory || currentSearch || currentColor || currentSize || currentMinPrice || currentMaxPrice
  );

  return (
    <div className={styles.page}>
      {/* Header Banner */}
      <div className={styles.header}>
        <div className="container">
          <span className={styles.eyebrow}>THE MAJESTIC WARDROBE</span>
          <h1>Tailored Blazers</h1>
          <p className={styles.subtitle}>
            Explore our curated inventory of hand-canvassed formal blazers, midnight velvets, and black-tie tuxedos.
            Available for purchase with complimentary bespoke alterations.
          </p>
        </div>
      </div>

      <div className={`container ${styles.main}`}>
        {/* Mobile Filter Toggle */}
        <div className={styles.mobileBar}>
          <button
            ref={filterToggleBtnRef}
            type="button"
            className={styles.filterToggleBtn}
            aria-expanded={mobileFilterOpen}
            onClick={() => setMobileFilterOpen((v) => !v)}
          >
            <SlidersHorizontal size={18} aria-hidden="true" />
            <span>Filters {hasActiveFilters && '• Active'}</span>
          </button>

          <div className={styles.sortMobileWrap}>
            <select
              value={currentSort}
              onChange={(e) => updateParam('sort', e.target.value)}
              className={styles.sortSelect}
              aria-label="Sort blazers"
            >
              <option value="newest">Sort: Newest</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="rating">Top Rated</option>
            </select>
          </div>
        </div>

        <div className={styles.layout}>
          {/* Filter Sidebar */}
          <aside
            className={`${styles.sidebar} ${mobileFilterOpen ? styles.mobileOpen : ''}`}
            role={mobileFilterOpen ? 'dialog' : undefined}
            aria-modal={mobileFilterOpen ? 'true' : undefined}
            aria-label="Product filters"
          >
            <div className={styles.sidebarHeader}>
              <h3>Filters</h3>
              <div className={styles.sidebarHeaderActions}>
                {hasActiveFilters && (
                  <button type="button" onClick={clearAllFilters} className={styles.clearBtn}>
                    <RotateCcw size={14} aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                )}
                <button
                  type="button"
                  className={styles.closeMobileBtn}
                  aria-label="Close filters"
                  onClick={() => {
                    setMobileFilterOpen(false);
                    requestAnimationFrame(() => filterToggleBtnRef.current?.focus());
                  }}
                >
                  <X size={20} aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Categories Filter */}
            <div className={styles.filterGroup}>
              <CategoryShowcase
                categories={categories}
                loading={categoriesLoading}
                apiError={categoriesError}
                selectedCategory={currentCategory}
                onSelectCategory={(slug) => updateParam('category', slug)}
              />
            </div>

            {/* Interactive Chest Size Slider */}
            <div className={styles.filterGroup}>
              <ChestSizeSlider
                sizes={SIZES}
                value={currentSize}
                onChange={(nextSize) => updateParam('size', nextSize)}
              />
            </div>

            {/* Color Filter */}
            <div className={styles.filterGroup}>
              <h4>Shade & Colour</h4>
              <div className={styles.colorList}>
                {COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    className={`${styles.colorChip} ${currentColor === col ? styles.colorActive : ''}`}
                    aria-pressed={currentColor === col}
                    onClick={() => updateParam('color', currentColor === col ? '' : col)}
                  >
                    {col}
                  </button>
                ))}
              </div>
            </div>

            {/* Price Range */}
            <div className={styles.filterGroup}>
              <h4>Price Range (₹)</h4>
              <div className={styles.priceInputs}>
                <input
                  type="number"
                  placeholder="Min"
                  aria-label="Minimum price"
                  value={minPriceDraft}
                  onChange={(e) => setMinPriceDraft(e.target.value)}
                  className={styles.priceInput}
                />
                <span className={styles.priceDash}>–</span>
                <input
                  type="number"
                  placeholder="Max"
                  aria-label="Maximum price"
                  value={maxPriceDraft}
                  onChange={(e) => setMaxPriceDraft(e.target.value)}
                  className={styles.priceInput}
                />
              </div>
            </div>

            <button
              type="button"
              className={styles.applyMobileBtn}
              onClick={() => setMobileFilterOpen(false)}
            >
              Apply & View Results
            </button>
          </aside>

          {/* Catalog Content Area */}
          <div className={styles.content}>
            {/* Desktop Top Toolbar */}
            <div className={styles.toolbar}>
              <span className={styles.resultCount}>
                Showing <strong>{products.length}</strong> of <strong>{total}</strong> luxury blazers
              </span>

              <div className={styles.sortDesktopWrap}>
                <label htmlFor="sort-select">Sort by:</label>
                <select
                  id="sort-select"
                  value={currentSort}
                  onChange={(e) => updateParam('sort', e.target.value)}
                  className={styles.sortSelect}
                >
                  <option value="newest">Newest Additions</option>
                  <option value="price_asc">Price: Low to High</option>
                  <option value="price_desc">Price: High to Low</option>
                  <option value="rating">Top Rated</option>
                </select>
              </div>
            </div>

            {/* Active filter badges */}
            {hasActiveFilters && (
              <div className={styles.activePills}>
                {currentCategory && (
                  <span className={styles.pill}>
                    Category: {categories.find((c) => c.slug === currentCategory)?.name || currentCategory}
                    <button
                      type="button"
                      aria-label="Remove category filter"
                      onClick={() => updateParam('category', '')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {currentSize && (
                  <span className={styles.pill}>
                    Size: {currentSize}
                    <button
                      type="button"
                      aria-label="Remove size filter"
                      onClick={() => updateParam('size', '')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {currentColor && (
                  <span className={styles.pill}>
                    Colour: {currentColor}
                    <button
                      type="button"
                      aria-label="Remove colour filter"
                      onClick={() => updateParam('color', '')}
                    >
                      ×
                    </button>
                  </span>
                )}
                {currentSearch && (
                  <span className={styles.pill}>
                    Search: "{currentSearch}"
                    <button
                      type="button"
                      aria-label="Remove search filter"
                      onClick={() => updateParam('search', '')}
                    >
                      ×
                    </button>
                  </span>
                )}
                <button type="button" onClick={clearAllFilters} className={styles.clearAllLink}>
                  Clear all filters
                </button>
              </div>
            )}

            {/* Products Grid */}
            {loading ? (
              <div className={styles.grid}>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <div key={n} className={styles.skeleton} />
                ))}
              </div>
            ) : products.length > 0 ? (
              <div className={styles.grid}>
                {products.map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    onQuickView={handleQuickView}
                  />
                ))}
              </div>
            ) : (
              <div className={styles.empty}>
                <h3>No blazers match your filters</h3>
                <p>Try removing some filters or searching for alternative terms like "navy", "velvet", or "tuxedo".</p>
                <button onClick={clearAllFilters} className={styles.resetBtn}>
                  Reset All Filters
                </button>
              </div>
            )}

            {/* Pagination */}
            {total > 12 && (() => {
              const totalPages = Math.max(1, Math.ceil(total / 12));
              return (
                <div className={styles.pagination}>
                  <button
                    type="button"
                    disabled={currentPage <= 1 || loading}
                    onClick={() => {
                      if (currentPage > 1) updateParam('page', String(currentPage - 1));
                    }}
                    className={styles.pageBtn}
                  >
                    Previous
                  </button>
                  <span className={styles.pageInfo}>
                    Page {currentPage} of {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= totalPages || loading}
                    onClick={() => {
                      if (currentPage < totalPages) updateParam('page', String(currentPage + 1));
                    }}
                    className={styles.pageBtn}
                  >
                    Next
                  </button>
                </div>
              );
            })()}
          </div>
        </div>
      </div>

      <QuickViewModal
        productSummary={quickViewProduct}
        isOpen={Boolean(quickViewProduct)}
        onClose={() => setQuickViewProduct(null)}
      />
    </div>
  );
}

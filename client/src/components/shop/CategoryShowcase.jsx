import { useMemo } from 'react';
import styles from './CategoryShowcase.module.css';

const OFFLINE_FALLBACK_CATEGORIES = [
  { id: 'fallback-formal-blazers', name: 'Formal Blazers', slug: 'formal-blazers' },
  { id: 'fallback-casual-blazers', name: 'Casual Blazers', slug: 'casual-blazers' },
  { id: 'fallback-wedding-partywear', name: 'Wedding & Partywear', slug: 'wedding-partywear' },
  { id: 'fallback-casual-smart', name: 'Casual & Smart Blazers', slug: 'casual-smart' },
  { id: 'fallback-wedding-blazers', name: 'Wedding Blazers', slug: 'wedding-blazers' },
  { id: 'fallback-partywear-blazers', name: 'Partywear Blazers', slug: 'partywear-blazers' },
  { id: 'fallback-tuxedos-black-tie', name: 'Tuxedos & Black Tie', slug: 'tuxedos-black-tie' },
  { id: 'fallback-premium-blazers', name: 'Premium Blazers', slug: 'premium-blazers' },
  { id: 'fallback-business-blazers', name: 'Business Blazers', slug: 'business-blazers' },
];

export default function CategoryShowcase({
  categories = [],
  loading = false,
  apiError = false,
  selectedCategory = '',
  onSelectCategory,
}) {
  const normalizedCategories = useMemo(() => {
    const source = categories.length > 0
      ? categories
      : (!loading && apiError ? OFFLINE_FALLBACK_CATEGORIES : []);

    const seen = new Set();
    const deduped = [];
    for (const cat of source) {
      const slug = String(cat?.slug || '').trim();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      deduped.push(cat);
    }
    return deduped;
  }, [categories, loading, apiError]);

  return (
    <div className={styles.wrapper} aria-labelledby="shop-category-heading">
      <div className={styles.headerRow}>
        <h4 id="shop-category-heading" className={styles.heading}>
          Categories
        </h4>
        {selectedCategory && (
          <button
            type="button"
            className={styles.clearBtn}
            onClick={() => onSelectCategory('')}
          >
            Reset
          </button>
        )}
      </div>

      {loading && normalizedCategories.length === 0 ? (
        <div className={styles.list} aria-busy="true">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className={styles.skeletonItem} />
          ))}
        </div>
      ) : (
        <ul className={styles.list} role="list" aria-label="Blazer categories">
          {normalizedCategories.map((cat) => {
            const isSelected = selectedCategory === cat.slug;
            const count = Number(cat.products_count);

            return (
              <li key={cat.id || cat.slug}>
                <button
                  type="button"
                  className={`${styles.item} ${isSelected ? styles.itemActive : ''}`}
                  aria-pressed={isSelected}
                  onClick={() => onSelectCategory(isSelected ? '' : cat.slug)}
                >
                  <span className={styles.itemName}>{cat.name}</span>
                  {Number.isFinite(count) && count > 0 && (
                    <span className={styles.count}>{count}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

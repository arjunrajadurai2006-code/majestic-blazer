import styles from '../styles/adminShared.module.css';

export default function Pagination({ page, totalPages, total, limit = 20, loading = false, onPageChange }) {
  const safeTotal = Number(total || 0);
  const safeTotalPages = Math.max(1, Number(totalPages) || Math.ceil(safeTotal / limit) || 1);
  if (safeTotal <= limit && safeTotalPages <= 1 && page <= 1) return null;

  const start = safeTotal === 0 ? 0 : (page - 1) * limit + 1;
  const end = Math.min(safeTotal, page * limit);

  return (
    <div className={styles.pagination} role="navigation" aria-label="Pagination">
      <button
        type="button"
        className={styles.btnSecondary}
        disabled={loading || page <= 1}
        onClick={() => {
          if (page > 1 && !loading) onPageChange(page - 1);
        }}
      >
        Previous
      </button>

      <span className={styles.pageInfo}>
        Page <strong>{page}</strong> of <strong>{safeTotalPages}</strong>
        {safeTotal > 0 ? ` (${start}–${end} of ${safeTotal})` : ''}
      </span>

      <button
        type="button"
        className={styles.btnSecondary}
        disabled={loading || page >= safeTotalPages}
        onClick={() => {
          if (page < safeTotalPages && !loading) onPageChange(page + 1);
        }}
      >
        Next
      </button>
    </div>
  );
}

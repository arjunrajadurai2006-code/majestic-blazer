import { useEffect, useState } from 'react';
import { FileText, Download, Printer, Search, RefreshCw, Receipt } from 'lucide-react';
import { api } from '../services/api';
import Pagination from '../components/Pagination';
import ThermalReceiptModal from '../components/ThermalReceiptModal';
import styles from '../styles/adminShared.module.css';

export default function Invoices() {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [error, setError] = useState('');
  const [thermalReceiptInvoiceId, setThermalReceiptInvoiceId] = useState(null);

  const loadInvoices = async (targetPage = page, targetSearch = search) => {
    try {
      setLoading(true);
      setError('');
      const q = new URLSearchParams();
      q.set('page', String(targetPage));
      q.set('limit', '20');
      if (targetSearch.trim()) q.set('search', targetSearch.trim());

      const res = await api.get(`/invoices/all?${q.toString()}`);
      setInvoices(res.data || []);
      const totalCount = res.meta?.total || 0;
      setTotal(totalCount);
      setTotalPages(res.meta?.totalPages || Math.max(1, Math.ceil(totalCount / 20)));
    } catch (err) {
      setError(err.message || 'Failed to load invoices');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadInvoices(page, search);
    }, 200);
    return () => clearTimeout(timer);
  }, [page, search]);

  const handleDownloadInvoice = async (inv) => {
    try {
      setError('');
      const ref = inv.invoice_number || inv.id;
      await api.download(
        `/invoices/${encodeURIComponent(ref)}/pdf?type=invoice`,
        `Majestic-Blazer-Invoice-${ref}.pdf`
      );
    } catch (err) {
      setError(err.message || 'Failed to download invoice PDF');
    }
  };

  const formatCurrency = (amt) =>
    new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amt || 0);

  const filteredInvoices = invoices;

  return (
    <div>
      <div className={styles.pageHeader}>
        <div>
          <h1>Tax Invoices Archive</h1>
          <p className={styles.subtitle}>Official GST-compliant tax invoices and sartorial purchase bills</p>
        </div>
        <div className={styles.headerActions}>
          <button className={styles.btnSecondary} onClick={() => loadInvoices(page, search)}>
            <RefreshCw size={14} /> Refresh Archive
          </button>
        </div>
      </div>

      {error && <div className={`${styles.badge} ${styles.badgeDanger}`} style={{ marginBottom: '1rem', display: 'block' }}>{error}</div>}

      {/* Filter and Search Bar */}
      <div className={styles.filterBar}>
        <div style={{ display: 'flex', alignItems: 'center', flex: 1 }}>
          <Search size={18} color="#888" style={{ marginRight: '8px' }} />
          <input
            type="text"
            className={styles.searchInput}
            placeholder="Search by invoice #, patron name, or order ref..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>

      {/* Invoices Table */}
      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Invoice Number</th>
              <th>Transaction Type</th>
              <th>Reference</th>
              <th>Patron</th>
              <th>Issued Date</th>
              <th>Subtotal</th>
              <th>Security Deposit</th>
              <th>Tax (GST)</th>
              <th>Total Amount</th>
              <th>Download PDF</th>
            </tr>
          </thead>
          <tbody>
            {filteredInvoices.length > 0 ? (
              filteredInvoices.map(inv => {
                return (
                  <tr key={inv.id}>
                    <td>
                      <strong style={{ color: '#111111', letterSpacing: '0.05em' }}>
                        {inv.invoice_number}
                      </strong>
                    </td>
                    <td>
                      <span className={`${styles.badge} ${styles.badgeDefault}`}>Purchase</span>
                    </td>
                    <td style={{ color: '#666666', fontSize: '0.85rem' }}>
                      {inv.order_number ? `#${inv.order_number}` : '—'}
                    </td>
                    <td>
                      <span style={{ fontWeight: 500, color: '#111111' }}>{inv.customer_name || 'Client'}</span>
                    </td>
                    <td style={{ color: '#666666', fontSize: '0.85rem' }}>
                      {new Date(inv.issued_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </td>
                    <td>{formatCurrency(inv.subtotal_amount)}</td>
                    <td>
                      {Number(inv.deposit_amount) > 0 ? (
                        <span style={{ color: '#111111', fontWeight: 600 }}>
                          {formatCurrency(inv.deposit_amount)}
                        </span>
                      ) : (
                        <span style={{ color: '#888888' }}>—</span>
                      )}
                    </td>
                    <td>{formatCurrency(inv.tax_amount)}</td>
                    <td>
                      <strong style={{ color: '#111111', fontSize: '0.95rem' }}>
                        {formatCurrency(inv.total_amount)}
                      </strong>
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          onClick={() => handleDownloadInvoice(inv)}
                          className={styles.btnSecondary}
                          style={{ padding: '0.35rem 0.65rem' }}
                          title="Download Official A4 PDF"
                        >
                          <Download size={14} /> PDF
                        </button>
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          style={{ padding: '0.35rem 0.65rem' }}
                          onClick={() => setThermalReceiptInvoiceId(inv.invoice_number || inv.id)}
                          title="Generate / Print 80mm Thermal Receipt"
                        >
                          <Receipt size={14} /> Thermal
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan="10" className={styles.emptyState}>
                  {loading ? 'Retrieving invoices archive...' : 'No invoices found matching query.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        page={page}
        totalPages={totalPages}
        total={total}
        limit={20}
        loading={loading}
        onPageChange={(nextPage) => setPage(nextPage)}
      />

      {/* 80mm Thermal Receipt Modal */}
      {thermalReceiptInvoiceId && (
        <ThermalReceiptModal
          orderId={thermalReceiptInvoiceId}
          lookupType="invoice"
          onClose={() => setThermalReceiptInvoiceId(null)}
        />
      )}
    </div>
  );
}

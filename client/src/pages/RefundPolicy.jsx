import { Link } from 'react-router-dom';
import { useDocumentSeo } from '../utils/seo';
import { BUSINESS } from '../components/layout/Footer';
import styles from './Legal.module.css';

export default function RefundPolicy() {
  useDocumentSeo({
    title: 'Refund, Return & Cancellation Policy | MAJESTIC BLAZER',
    description:
      'Clear guidelines for order cancellations, return eligibility, damaged or incorrect items, size exchanges, and refund processing at Majestic Blazer.',
    path: '/refund-policy',
  });

  return (
    <div className={`container ${styles.page}`}>
      <span className={styles.eyebrow}>CUSTOMER PROTECTION</span>
      <h1>Refund, Return &amp; Cancellation Policy</h1>
      <p className={styles.updated}>Effective &amp; Last Updated: November 26, 2026</p>

      <nav className={styles.toc} aria-label="Refund, Return and Cancellation Policy sections">
        <div className={styles.tocTitle}>Contents</div>
        <ul className={styles.tocList}>
          <li><a href="#rp-cancellation">1. Order Cancellation</a></li>
          <li><a href="#rp-eligibility">2. Return Eligibility</a></li>
          <li><a href="#rp-damaged">3. Damaged, Defective or Incorrect Items</a></li>
          <li><a href="#rp-refunds">4. Refund Procedure</a></li>
          <li><a href="#rp-exchanges">5. Size Exchanges</a></li>
          <li><a href="#rp-exclusions">6. Non-Refundable Situations</a></li>
          <li><a href="#rp-support">7. Support &amp; Grievance Contact</a></li>
        </ul>
      </nav>

      <div className={styles.content}>
        <section id="rp-cancellation">
          <h2>1. Order Cancellation</h2>
          <ul>
            <li>
              <strong>Cancelling a Pending Order:</strong> While your order is in <strong>Pending</strong> status,
              you may cancel it directly from your{' '}
              <Link to="/orders" className={styles.inlineLink}>
                Order History
              </Link>{' '}
              page by selecting the order and submitting a cancellation reason.
            </li>
            <li>
              <strong>After Confirmation or Dispatch:</strong> Once an order is confirmed, packed, or dispatched,
              self-cancellation is no longer available online. Please contact our support team immediately at{' '}
              <a href={`tel:+91${BUSINESS.phone}`} className={styles.inlineLink}>
                +91 {BUSINESS.phone}
              </a>{' '}
              or{' '}
              <a href={`mailto:${BUSINESS.email}`} className={styles.inlineLink}>
                {BUSINESS.email}
              </a>{' '}
              with your order number; if the parcel has not yet been handed over to the courier, we will assist
              with cancellation.
            </li>
            <li>
              <strong>Unfulfilled Orders:</strong> If we are unable to fulfill an order (for example, due to a
              stock discrepancy or quality inspection issue prior to dispatch), we will notify you and cancel the
              order, and any amount already paid will be refunded.
            </li>
          </ul>
        </section>

        <section id="rp-eligibility">
          <h2>2. Return Eligibility</h2>
          <p>
            To keep our garments in pristine sartorial condition for every patron, returned items must meet the
            following conditions unless the product arrived damaged, defective, or incorrect:
          </p>
          <ul>
            <li>The garment must be unused, unworn, unwashed, and unaltered.</li>
            <li>Original brand tags, labels, and protective packaging must remain intact.</li>
            <li>Proof of purchase (order number or invoice) must be provided with your request.</li>
            <li>
              To initiate a return request, contact our support team via email, telephone, or our{' '}
              <Link to="/contact" className={styles.inlineLink}>
                Boutique &amp; Contact
              </Link>{' '}
              page with your order number and reason for return.
            </li>
          </ul>
        </section>

        <section id="rp-damaged">
          <h2>3. Damaged, Defective or Incorrect Products</h2>
          <p>
            If you receive a blazer that is damaged in transit, has a manufacturing defect, or does not match the
            style or size you ordered:
          </p>
          <ul>
            <li>
              <strong>How to Report:</strong> Contact us promptly at{' '}
              <a href={`mailto:${BUSINESS.email}`} className={styles.inlineLink}>
                {BUSINESS.email}
              </a>{' '}
              or{' '}
              <a href={`tel:+91${BUSINESS.phone}`} className={styles.inlineLink}>
                +91 {BUSINESS.phone}
              </a>{' '}
              with your order number.
            </li>
            <li>
              <strong>Verification Evidence:</strong> Our team may request clear photographs of the garment, tags,
              and outer packaging to review the issue accurately.
            </li>
            <li>
              <strong>Available Remedies:</strong> Upon verification, we will arrange a replacement, size/item
              exchange, or refund in accordance with applicable Indian consumer protection law.
            </li>
          </ul>
        </section>

        <section id="rp-refunds">
          <h2>4. Refund Procedure</h2>
          <ul>
            <li>
              <strong>Review &amp; Approval:</strong> Refunds are reviewed and processed by our support and
              operations team after order cancellation verification or inspection of a returned item. Approval and
              status updates are communicated to your registered email or phone number.
            </li>
            <li>
              <strong>Online Payments (Razorpay):</strong> Approved refunds for orders paid online are initiated
              back to your original payment method through Razorpay. Final credit timing depends on Razorpay and
              your issuing bank or payment network.
            </li>
            <li>
              <strong>Cash on Delivery (COD) Orders:</strong> For eligible refunds on paid COD orders, our support
              team will coordinate refund transfer to your verified bank account or UPI details.
            </li>
          </ul>
        </section>

        <section id="rp-exchanges">
          <h2>5. Exchanges</h2>
          <p>
            If you require a different chest size, please contact our support team with your order number. Size
            exchanges are subject to stock availability in the requested size and inspection of the returned
            garment in unused condition with original tags intact. Courier or in-store exchange arrangements will
            be confirmed by our team when your exchange request is approved.
          </p>
        </section>

        <section id="rp-exclusions">
          <h2>6. Non-Refundable Situations &amp; Statutory Rights</h2>
          <p>
            Subject to applicable law, returns or refunds may be declined if a garment has been worn, washed,
            stained, altered outside our atelier, or damaged after delivery, or if original tags and proof of
            purchase are missing.
          </p>
          <p>
            Nothing in this policy restricts or removes your non-waivable statutory rights as a consumer under the{' '}
            <strong>Consumer Protection Act, 2019</strong> and applicable Indian e-commerce rules regarding
            defective goods, false descriptions, or unfair trade practices.
          </p>
        </section>

        <section id="rp-support">
          <h2>7. Customer Support &amp; Grievance Contact</h2>
          <div className={styles.highlightBox}>
            <h3>MAJESTIC BLAZER — Returns, Cancellations &amp; Grievance Desk</h3>
            <p>
              Address: {BUSINESS.address}, Tamil Nadu, India
              <br />
              Phone:{' '}
              <a href={`tel:+91${BUSINESS.phone}`} className={styles.inlineLink}>
                +91 {BUSINESS.phone}
              </a>
              <br />
              Email:{' '}
              <a href={`mailto:${BUSINESS.email}`} className={styles.inlineLink}>
                {BUSINESS.email}
              </a>
              <br />
              Hours: {BUSINESS.hours}
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

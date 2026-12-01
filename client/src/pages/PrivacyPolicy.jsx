import { Link } from 'react-router-dom';
import { useDocumentSeo } from '../utils/seo';
import { BUSINESS } from '../components/layout/Footer';
import styles from './Legal.module.css';

export default function PrivacyPolicy() {
  useDocumentSeo({
    title: 'Privacy Policy | MAJESTIC BLAZER',
    description:
      'Learn how Majestic Blazer collects, uses, secures, and protects personal data across our luxury menswear storefront and customer support channels.',
    path: '/privacy-policy',
  });

  return (
    <div className={`container ${styles.page}`}>
      <span className={styles.eyebrow}>LEGAL POLICIES</span>
      <h1>Privacy Policy</h1>
      <p className={styles.updated}>Effective &amp; Last Updated: November 26, 2026</p>

      <nav className={styles.toc} aria-label="Privacy Policy sections">
        <div className={styles.tocTitle}>Contents</div>
        <ul className={styles.tocList}>
          <li><a href="#pp-intro">1. Introduction &amp; Scope</a></li>
          <li><a href="#pp-collected">2. Information We Collect</a></li>
          <li><a href="#pp-purpose">3. Why We Collect &amp; Use Data</a></li>
          <li><a href="#pp-payment">4. Payment Privacy (Razorpay)</a></li>
          <li><a href="#pp-sharing">5. Service Providers &amp; Data Sharing</a></li>
          <li><a href="#pp-security">6. Retention &amp; Security Practices</a></li>
          <li><a href="#pp-cookies">7. Cookies, Storage &amp; Analytics</a></li>
          <li><a href="#pp-rights">8. Your Rights &amp; Contact Details</a></li>
        </ul>
      </nav>

      <div className={styles.content}>
        <section id="pp-intro">
          <h2>1. Introduction &amp; Scope</h2>
          <p>
            <strong>MAJESTIC BLAZER</strong> (&ldquo;we&rdquo;, &ldquo;our&rdquo;, or &ldquo;us&rdquo;) operates the online
            menswear storefront at{' '}
            <a href="https://majestic-blazer-id.vercel.app" className={styles.inlineLink}>
              https://majestic-blazer-id.vercel.app
            </a>{' '}
            and our boutique located at {BUSINESS.address}, Tamil Nadu, India. This Privacy Policy explains what
            personal information we actually collect when you browse, create an account, place an order, or contact
            us, how that information is used and protected, and how you may contact us regarding your data.
          </p>
        </section>

        <section id="pp-collected">
          <h2>2. Information We Collect</h2>
          <p>
            Depending on how you interact with our storefront, we collect only the information necessary to provide
            our products and services:
          </p>
          <ul>
            <li>
              <strong>Account &amp; Identity Details:</strong> Full name, email address, telephone number, and
              account password (stored in hashed form—never in plain text).
            </li>
            <li>
              <strong>Delivery &amp; Billing Addresses:</strong> Recipient name, phone number, street address, city,
              state, postal code, and delivery/fitting notes you choose to provide at checkout or in your profile.
            </li>
            <li>
              <strong>Orders, Preferences &amp; Wishlist:</strong> Purchased items, selected blazer sizes, order
              numbers, order status history, invoices, and saved wishlist items.
            </li>
            <li>
              <strong>Payment References:</strong> Selected payment method (e.g., Razorpay online payment or Cash
              on Delivery), transaction/order reference identifiers, payment amount, and payment status.
            </li>
            <li>
              <strong>Customer Support &amp; Enquiries:</strong> Name, email, telephone number, subject, and message
              content submitted through our{' '}
              <Link to="/contact" className={styles.inlineLink}>
                Boutique &amp; Contact
              </Link>{' '}
              page or sent to our support email or phone.
            </li>
          </ul>
        </section>

        <section id="pp-purpose">
          <h2>3. Why We Collect &amp; Use Information</h2>
          <p>We process your personal information strictly for legitimate e-commerce and support purposes:</p>
          <ul>
            <li>Creating, authenticating, and securing your customer account.</li>
            <li>Processing orders, generating order invoices, and coordinating product delivery.</li>
            <li>Verifying payment completion and preventing duplicate or unauthorized transactions.</li>
            <li>Responding to tailoring enquiries, order questions, cancellation requests, and return/refund reviews.</li>
            <li>Maintaining transaction, tax, and accounting records as required under applicable Indian law.</li>
            <li>Maintaining website reliability, security, and core storefront functionality.</li>
          </ul>
        </section>

        <section id="pp-payment">
          <h2>4. Payment Privacy &amp; Razorpay Integration</h2>
          <p>
            Online payments on our storefront are processed through <strong>Razorpay</strong>. When you choose
            online payment at checkout, your payment instrument details (such as card number, CVV, expiry date, UPI
            PIN, or net-banking credentials) are entered directly into Razorpay&rsquo;s checkout interface and
            handled by Razorpay.
          </p>
          <p>
            <strong>MAJESTIC BLAZER</strong> does <strong>not</strong> collect, process, or store full card
            numbers, CVV codes, or banking passwords in our database. We retain only payment gateway reference
            identifiers, transaction status, payment method category, and payable amount so we can confirm orders,
            reconcile invoices, and process approved refunds.
          </p>
        </section>

        <section id="pp-sharing">
          <h2>5. Service Providers &amp; Data Sharing</h2>
          <p>
            We do not sell or rent customer personal data. Your information is shared only with essential
            infrastructure and service providers required to operate the storefront and fulfill your order:
          </p>
          <ul>
            <li>
              <strong>Razorpay:</strong> Receives order and customer contact/payment details necessary to process
              online payments and approved refunds.
            </li>
            <li>
              <strong>Vercel:</strong> Hosts our customer and admin web applications.
            </li>
            <li>
              <strong>Railway:</strong> Hosts our backend API server that processes storefront requests.
            </li>
            <li>
              <strong>Aiven PostgreSQL:</strong> Stores encrypted-in-transit application records including user
              profiles, addresses, orders, invoices, and payment status metadata.
            </li>
            <li>
              <strong>Courier &amp; Delivery Partners:</strong> Receive recipient name, delivery address, and
              contact phone number solely to dispatch and deliver your order.
            </li>
          </ul>
        </section>

        <section id="pp-security">
          <h2>6. Data Retention &amp; Security Practices</h2>
          <p>
            We implement reasonable technical and organizational safeguards—including HTTPS encrypted transport,
            hashed account passwords, token-based authentication, and role-based access controls restricting
            administrative records to authorized personnel. While no online system can guarantee absolute immunity
            against all threats, we actively monitor access controls and review suspected personal-data incidents
            promptly to contain risk and notify affected individuals where required by law.
          </p>
          <p>
            We retain personal data only as long as needed to maintain your active account, fulfill orders, resolve
            disputes, and satisfy legal, tax, and accounting obligations.
          </p>
        </section>

        <section id="pp-cookies">
          <h2>7. Cookies, Browser Storage &amp; Analytics</h2>
          <p>
            Our storefront does <strong>not</strong> use third-party advertising pixels, behavioral tracking
            cookies, or external analytics scripts.
          </p>
          <p>
            We use essential browser storage (<code>localStorage</code> and <code>sessionStorage</code>) solely for
            core functionality—specifically keeping you signed in, preserving your shopping cart and guest wishlist
            items, and supporting in-app navigation state. Because only strictly necessary storage is used, no
            optional advertising cookie consent banner is required.
          </p>
        </section>

        <section id="pp-rights">
          <h2>8. Your Privacy Rights &amp; Contact Details</h2>
          <p>
            Subject to applicable Indian law (including the Digital Personal Data Protection Act, 2023 and its
            phased implementation schedule), you may request access to, correction or updating of, or erasure of
            your personal data (where not required to be retained by law), or raise a privacy concern or grievance
            by contacting us directly:
          </p>
          <div className={styles.highlightBox}>
            <h3>MAJESTIC BLAZER — Customer Support &amp; Privacy Contact</h3>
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

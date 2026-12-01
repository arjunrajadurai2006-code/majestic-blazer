import { Link } from 'react-router-dom';
import { useDocumentSeo } from '../utils/seo';
import { BUSINESS } from '../components/layout/Footer';
import styles from './Legal.module.css';

export default function TermsAndConditions() {
  useDocumentSeo({
    title: 'Terms & Conditions | MAJESTIC BLAZER',
    description:
      'Terms and Conditions governing purchases, payments, deliveries, cancellations, consumer rights, and storefront use on Majestic Blazer.',
    path: '/terms-and-conditions',
  });

  return (
    <div className={`container ${styles.page}`}>
      <span className={styles.eyebrow}>LEGAL AGREEMENT</span>
      <h1>Terms &amp; Conditions</h1>
      <p className={styles.updated}>Effective &amp; Last Updated: November 26, 2026</p>

      <nav className={styles.toc} aria-label="Terms and Conditions sections">
        <div className={styles.tocTitle}>Contents</div>
        <ul className={styles.tocList}>
          <li><a href="#tc-acceptance">1. Introduction &amp; Acceptance</a></li>
          <li><a href="#tc-identity">2. Business Identity &amp; Contact</a></li>
          <li><a href="#tc-accounts">3. Eligibility &amp; Accounts</a></li>
          <li><a href="#tc-products">4. Products, Sizing &amp; Pricing</a></li>
          <li><a href="#tc-orders">5. Orders &amp; Payment Verification</a></li>
          <li><a href="#tc-shipping">6. Shipping, Cancellations &amp; Returns</a></li>
          <li><a href="#tc-ip">7. Intellectual Property &amp; Misuse</a></li>
          <li><a href="#tc-liability">8. Liability &amp; Consumer Rights</a></li>
          <li><a href="#tc-law">9. Governing Law &amp; Grievance Contact</a></li>
        </ul>
      </nav>

      <div className={styles.content}>
        <section id="tc-acceptance">
          <h2>1. Introduction &amp; Acceptance</h2>
          <p>
            Welcome to <strong>MAJESTIC BLAZER</strong> (&ldquo;Style That Speaks&rdquo;). These Terms &amp;
            Conditions govern your access to and use of our website at{' '}
            <a href="https://majestic-blazer-id.vercel.app" className={styles.inlineLink}>
              https://majestic-blazer-id.vercel.app
            </a>{' '}
            and any purchase of menswear garments made through our storefront. By accessing the website or placing
            an order, you agree to these Terms, our{' '}
            <Link to="/privacy-policy" className={styles.inlineLink}>
              Privacy Policy
            </Link>
            , and our{' '}
            <Link to="/refund-policy" className={styles.inlineLink}>
              Refund, Return &amp; Cancellation Policy
            </Link>
            .
          </p>
        </section>

        <section id="tc-identity">
          <h2>2. Business Identity &amp; Contact Information</h2>
          <p>
            This storefront is operated by <strong>MAJESTIC BLAZER</strong> from our physical boutique at{' '}
            {BUSINESS.address}, Tamil Nadu, India. You may contact our team at{' '}
            <a href={`tel:+91${BUSINESS.phone}`} className={styles.inlineLink}>
              +91 {BUSINESS.phone}
            </a>{' '}
            or{' '}
            <a href={`mailto:${BUSINESS.email}`} className={styles.inlineLink}>
              {BUSINESS.email}
            </a>{' '}
            during business hours ({BUSINESS.hours}).
          </p>
        </section>

        <section id="tc-accounts">
          <h2>3. Customer Eligibility &amp; Account Responsibilities</h2>
          <ul>
            <li>
              <strong>Eligibility:</strong> Purchases may only be made by individuals legally competent to enter
              into binding contracts under the Indian Contract Act, 1872.
            </li>
            <li>
              <strong>Accurate Information:</strong> You agree to provide accurate, current, and complete contact,
              billing, and delivery details when registering or placing an order.
            </li>
            <li>
              <strong>Account Security:</strong> You are responsible for safeguarding your account password and
              promptly notifying us if you suspect unauthorized access to your account.
            </li>
          </ul>
        </section>

        <section id="tc-products">
          <h2>4. Product Descriptions, Sizing, Availability &amp; Pricing</h2>
          <ul>
            <li>
              <strong>Product Presentation:</strong> We take care to display garment photographs, fabric details,
              fit descriptions, and colours accurately; minor visual variations may occur due to lighting or screen
              display settings.
            </li>
            <li>
              <strong>Stock Availability:</strong> All items and chest sizes are subject to stock availability.
              Adding an item to your cart does not reserve inventory until an order is placed.
            </li>
            <li>
              <strong>Pricing &amp; Charges:</strong> All prices are listed in Indian Rupees (INR). Applicable taxes,
              discounts, and any delivery charges are shown in the order summary prior to final confirmation.
            </li>
          </ul>
        </section>

        <section id="tc-orders">
          <h2>5. Order Placement, Acceptance &amp; Payment Verification</h2>
          <p>
            Submitting an order constitutes an offer to purchase. Order acceptance is subject to stock verification
            and payment confirmation.
          </p>
          <ul>
            <li>
              <strong>Payment Methods:</strong> We support online payments via Razorpay (where enabled) and Cash on
              Delivery (where available).
            </li>
            <li>
              <strong>Payment Verification:</strong> Online payments are verified cryptographically through Razorpay
              before an order is confirmed. If a payment fails or cannot be verified, the order will not be
              confirmed.
            </li>
            <li>
              <strong>Order Invoices:</strong> An official itemized order invoice is generated for your transaction
              and can be accessed from your{' '}
              <Link to="/orders" className={styles.inlineLink}>
                Order History
              </Link>{' '}
              page.
            </li>
          </ul>
        </section>

        <section id="tc-shipping">
          <h2>6. Shipping, Order Cancellation &amp; Returns</h2>
          <p>
            Orders are dispatched to the shipping address provided at checkout, or coordinated through our
            Coimbatore boutique where applicable. Delivery timeframes may vary by destination and courier
            availability.
          </p>
          <p>
            For complete rules on cancelling a pending order, reporting damaged or incorrect garments, requesting
            returns or size exchanges, and how refunds are processed, please review our dedicated{' '}
            <Link to="/refund-policy" className={styles.inlineLink}>
              Refund, Return &amp; Cancellation Policy
            </Link>
            .
          </p>
        </section>

        <section id="tc-ip">
          <h2>7. Intellectual Property, Prohibited Use &amp; Site Availability</h2>
          <ul>
            <li>
              <strong>Brand &amp; Content:</strong> The MAJESTIC BLAZER name, tagline, product photography, copy,
              and website design are proprietary to Majestic Blazer and may not be copied, scraped, or reused for
              commercial purposes without prior written permission.
            </li>
            <li>
              <strong>Prohibited Activities:</strong> You must not misuse the website, attempt unauthorized access
              to accounts or administrative endpoints, submit fraudulent orders or payment data, or disrupt service
              availability.
            </li>
            <li>
              <strong>Service Availability:</strong> While we strive for continuous uptime, temporary interruptions
              may occur for maintenance, updates, or third-party infrastructure issues.
            </li>
          </ul>
        </section>

        <section id="tc-liability">
          <h2>8. Limitation of Liability &amp; Statutory Consumer Rights</h2>
          <p>
            Nothing in these Terms &amp; Conditions limits, excludes, or waives any mandatory statutory rights
            available to you as a consumer under the <strong>Consumer Protection Act, 2019</strong>, the{' '}
            <strong>Consumer Protection (E-Commerce) Rules, 2020</strong>, or other applicable laws of India.
          </p>
          <p>
            To the extent permitted by applicable law, Majestic Blazer is not liable for indirect or consequential
            losses arising from courier delays beyond our reasonable control, inaccurate delivery details supplied
            by the customer, or temporary technical unavailability of the website.
          </p>
        </section>

        <section id="tc-law">
          <h2>9. Governing Law, Updates &amp; Customer Support</h2>
          <p>
            These Terms &amp; Conditions are governed by the laws of India, and disputes shall be subject to the
            jurisdiction of competent courts in Coimbatore, Tamil Nadu, India, without prejudice to consumer forum
            jurisdiction under applicable Indian law. We may update these Terms periodically; the updated effective
            date will always appear at the top of this page.
          </p>
          <div className={styles.highlightBox}>
            <h3>Customer Support &amp; Grievance Contact</h3>
            <p>
              <strong>MAJESTIC BLAZER</strong>
              <br />
              {BUSINESS.address}, Tamil Nadu, India
              <br />
              Phone:{' '}
              <a href={`tel:+91${BUSINESS.phone}`} className={styles.inlineLink}>
                +91 {BUSINESS.phone}
              </a>{' '}
              | Email:{' '}
              <a href={`mailto:${BUSINESS.email}`} className={styles.inlineLink}>
                {BUSINESS.email}
              </a>
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

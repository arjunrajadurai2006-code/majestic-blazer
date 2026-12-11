function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatInr(amount) {
  const num = Number(amount || 0);
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function wrapEmailLayout({ preheader, title, subtitle, bodyHtml }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F7F7F7;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;color:#111111;">
  <span style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader || '')}</span>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F7F7;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background-color:#FFFFFF;border:1px solid #E5E5E5;">
          <tr>
            <td style="background-color:#080808;padding:28px 24px;text-align:center;">
              <div style="font-size:20px;font-weight:700;letter-spacing:0.22em;color:#FFFFFF;text-transform:uppercase;">MAJESTIC BLAZER</div>
              <div style="font-size:10px;letter-spacing:0.28em;color:#BDBDBD;text-transform:uppercase;margin-top:6px;">STYLE THAT SPEAKS</div>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 28px 20px 28px;border-bottom:1px solid #E5E5E5;">
              <h1 style="margin:0;font-size:22px;font-weight:600;color:#111111;letter-spacing:0.02em;">${escapeHtml(title)}</h1>
              ${subtitle ? `<p style="margin:8px 0 0 0;font-size:14px;color:#666666;line-height:1.5;">${escapeHtml(subtitle)}</p>` : ''}
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background-color:#F7F7F7;padding:20px 28px;border-top:1px solid #E5E5E5;text-align:center;">
              <p style="margin:0;font-size:12px;color:#666666;line-height:1.6;">
                MAJESTIC BLAZER · Bespoke Tailoring &amp; Luxury Menswear<br />
                This is an automated service message. Please do not share verification codes with anyone.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export function buildOtpVerificationEmail({ fullName, otp, expiryMinutes }) {
  const safeName = escapeHtml(fullName || 'Patron');
  const safeOtp = escapeHtml(otp);
  const mins = Number(expiryMinutes) || 10;

  const bodyHtml = `
    <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#111111;">
      Dear ${safeName},
    </p>
    <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#444444;">
      Use the one-time verification code below to complete your MAJESTIC BLAZER account registration.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;">
      <tr>
        <td align="center" style="background-color:#F7F7F7;border:1px solid #111111;padding:20px;">
          <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#666666;margin-bottom:8px;">Verification Code</div>
          <div style="font-size:32px;font-weight:700;letter-spacing:0.32em;color:#080808;font-family:monospace;">${safeOtp}</div>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 12px 0;font-size:13px;line-height:1.6;color:#666666;">
      This code expires in <strong>${mins} minute${mins === 1 ? '' : 's'}</strong>.
    </p>
    <p style="margin:0;font-size:13px;line-height:1.6;color:#666666;">
      If you did not request an account with MAJESTIC BLAZER, you can safely ignore this email.
    </p>
  `;

  return {
    subject: 'Verify Your MAJESTIC BLAZER Account',
    htmlContent: wrapEmailLayout({
      preheader: `Your MAJESTIC BLAZER verification code is valid for ${mins} minutes.`,
      title: 'Email Verification',
      subtitle: 'Confirm your email address to activate your patron profile.',
      bodyHtml,
    }),
    textContent: `Dear ${fullName || 'Patron'},\n\nYour MAJESTIC BLAZER verification code is: ${otp}\n\nThis code expires in ${mins} minutes. If you did not request this, please ignore this email.`,
  };
}

function buildItemsTableHtml(items = []) {
  const rows = items.map((item) => `
    <tr>
      <td style="padding:12px 8px;border-bottom:1px solid #E5E5E5;font-size:13px;color:#111111;">
        <strong>${escapeHtml(item.product_name || item.productName || 'Bespoke Blazer')}</strong>
        ${item.size ? `<div style="font-size:12px;color:#666666;margin-top:2px;">Size: ${escapeHtml(item.size)}</div>` : ''}
      </td>
      <td align="center" style="padding:12px 8px;border-bottom:1px solid #E5E5E5;font-size:13px;color:#111111;">${Number(item.quantity || 1)}</td>
      <td align="right" style="padding:12px 8px;border-bottom:1px solid #E5E5E5;font-size:13px;color:#111111;">${formatInr(item.unit_price ?? item.unitPrice ?? 0)}</td>
      <td align="right" style="padding:12px 8px;border-bottom:1px solid #E5E5E5;font-size:13px;font-weight:600;color:#111111;">${formatInr(item.line_total ?? item.lineTotal ?? 0)}</td>
    </tr>
  `).join('');

  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="border-collapse:collapse;margin:0 0 20px 0;">
      <thead>
        <tr style="background-color:#F7F7F7;">
          <th align="left" style="padding:10px 8px;border-bottom:1px solid #111111;font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#111111;">Garment</th>
          <th align="center" style="padding:10px 8px;border-bottom:1px solid #111111;font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#111111;">Qty</th>
          <th align="right" style="padding:10px 8px;border-bottom:1px solid #111111;font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#111111;">Price</th>
          <th align="right" style="padding:10px 8px;border-bottom:1px solid #111111;font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:#111111;">Total</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function formatDeliveryBlock(deliveryType, address) {
  if (deliveryType === 'pickup') {
    return 'Flagship Boutique Collection (In-Atelier Pickup)';
  }
  if (!address) {
    return 'Insured Luxury Courier Delivery';
  }
  const parts = [
    address.full_name || address.fullName,
    address.line1 || address.address_line1 || address.addressLine1,
    address.line2 || address.address_line2 || address.addressLine2,
    [address.city, address.state, address.pincode || address.postal_code || address.postalCode].filter(Boolean).join(', '),
    address.phone ? `Phone: ${address.phone}` : null,
  ].filter(Boolean);
  return parts.map(escapeHtml).join('<br />');
}

export function buildOrderConfirmationEmail({
  customerName,
  orderNumber,
  items = [],
  subtotal,
  discount,
  tax,
  shipping,
  total,
  paymentStatus = 'Paid',
  deliveryType = 'delivery',
  address = null,
}) {
  const bodyHtml = `
    <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#111111;">
      Dear ${escapeHtml(customerName || 'Patron')},
    </p>
    <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#444444;">
      Thank you for your order. Your payment has been verified and our master tailors have begun preparing your selection.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F7F7;border:1px solid #E5E5E5;margin:0 0 24px 0;">
      <tr>
        <td style="padding:16px;">
          <div style="font-size:12px;color:#666666;margin-bottom:4px;">ORDER REFERENCE</div>
          <div style="font-size:16px;font-weight:700;color:#111111;margin-bottom:10px;">${escapeHtml(orderNumber)}</div>
          <div style="font-size:13px;color:#111111;">Payment Status: <strong>${escapeHtml(paymentStatus)}</strong></div>
        </td>
      </tr>
    </table>
    ${buildItemsTableHtml(items)}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;">
      <tr><td style="padding:4px 0;font-size:13px;color:#666666;">Subtotal</td><td align="right" style="padding:4px 0;font-size:13px;color:#111111;">${formatInr(subtotal)}</td></tr>
      ${Number(discount) > 0 ? `<tr><td style="padding:4px 0;font-size:13px;color:#666666;">Discount</td><td align="right" style="padding:4px 0;font-size:13px;color:#111111;">-${formatInr(discount)}</td></tr>` : ''}
      ${Number(tax) > 0 ? `<tr><td style="padding:4px 0;font-size:13px;color:#666666;">Tax</td><td align="right" style="padding:4px 0;font-size:13px;color:#111111;">${formatInr(tax)}</td></tr>` : ''}
      <tr><td style="padding:4px 0;font-size:13px;color:#666666;">Delivery</td><td align="right" style="padding:4px 0;font-size:13px;color:#111111;">${Number(shipping) > 0 ? formatInr(shipping) : 'Complimentary'}</td></tr>
      <tr><td style="padding:10px 0 0 0;border-top:1px solid #111111;font-size:15px;font-weight:700;color:#111111;">Total Paid</td><td align="right" style="padding:10px 0 0 0;border-top:1px solid #111111;font-size:15px;font-weight:700;color:#111111;">${formatInr(total)}</td></tr>
    </table>
    <div style="background-color:#F7F7F7;border:1px solid #E5E5E5;padding:16px;font-size:13px;line-height:1.6;color:#333333;">
      <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#666666;margin-bottom:6px;">Delivery Information</div>
      ${formatDeliveryBlock(deliveryType, address)}
    </div>
  `;

  return {
    subject: `Order Confirmed — ${orderNumber} | MAJESTIC BLAZER`,
    htmlContent: wrapEmailLayout({
      preheader: `Your MAJESTIC BLAZER order ${orderNumber} is confirmed.`,
      title: 'Order Confirmed',
      subtitle: `Order ${orderNumber} has been verified and confirmed.`,
      bodyHtml,
    }),
    textContent: `Dear ${customerName || 'Patron'},\n\nYour MAJESTIC BLAZER order ${orderNumber} is confirmed.\nPayment Status: ${paymentStatus}\nTotal: ${formatInr(total)}\n\nThank you for choosing MAJESTIC BLAZER.`,
  };
}

export function buildOrderShippedEmail({
  customerName,
  orderNumber,
  items = [],
  total,
  trackingNumber,
  deliveryType = 'delivery',
  address = null,
}) {
  const bodyHtml = `
    <p style="margin:0 0 16px 0;font-size:15px;line-height:1.6;color:#111111;">
      Dear ${escapeHtml(customerName || 'Patron')},
    </p>
    <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#444444;">
      Your MAJESTIC BLAZER order <strong>${escapeHtml(orderNumber)}</strong> has been dispatched from our atelier and is on its way to you.
    </p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F7F7F7;border:1px solid #111111;margin:0 0 24px 0;">
      <tr>
        <td style="padding:16px;">
          <div style="font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#666666;margin-bottom:4px;">Tracking Reference</div>
          <div style="font-size:16px;font-weight:700;color:#080808;">${escapeHtml(trackingNumber || 'Assigned at Courier Dispatch')}</div>
        </td>
      </tr>
    </table>
    ${buildItemsTableHtml(items)}
    <div style="font-size:14px;font-weight:700;color:#111111;margin:0 0 20px 0;text-align:right;">
      Order Total: ${formatInr(total)}
    </div>
    <div style="background-color:#F7F7F7;border:1px solid #E5E5E5;padding:16px;font-size:13px;line-height:1.6;color:#333333;">
      <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#666666;margin-bottom:6px;">Shipping Destination</div>
      ${formatDeliveryBlock(deliveryType, address)}
    </div>
  `;

  return {
    subject: `Your Order Has Shipped — ${orderNumber} | MAJESTIC BLAZER`,
    htmlContent: wrapEmailLayout({
      preheader: `Order ${orderNumber} has shipped${trackingNumber ? ` (Tracking: ${trackingNumber})` : ''}.`,
      title: 'Order Shipped',
      subtitle: `Your tailored garments are in transit.`,
      bodyHtml,
    }),
    textContent: `Dear ${customerName || 'Patron'},\n\nYour MAJESTIC BLAZER order ${orderNumber} has shipped.\nTracking Number: ${trackingNumber || 'Assigned at dispatch'}\nOrder Total: ${formatInr(total)}\n\nThank you for choosing MAJESTIC BLAZER.`,
  };
}

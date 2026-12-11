import PDFDocument from 'pdfkit';

const RECEIPT_WIDTH = 226.77; // 80mm in points (1mm = 2.83465pt)
const LEFT_MARGIN = 10;
const RIGHT_MARGIN = 10;
const PRINTABLE_WIDTH = RECEIPT_WIDTH - LEFT_MARGIN - RIGHT_MARGIN; // 206.77 pt
const TOP_PADDING = 16;
const BOTTOM_PADDING = 24;

function decodeQrBuffer(qrCodeDataUrl) {
  if (!qrCodeDataUrl || typeof qrCodeDataUrl !== 'string') return null;
  const match = qrCodeDataUrl.match(/^data:image\/png;base64,(.+)$/);
  if (!match) return null;
  try {
    return Buffer.from(match[1], 'base64');
  } catch {
    return null;
  }
}

function renderReceiptContent(doc, data, qrBuffer) {
  const {
    business = {},
    invoice = {},
    items = [],
    financials = {},
    terms = [],
    footer = {},
  } = data || {};

  let y = TOP_PADDING;

  const drawDottedLine = () => {
    doc.dash(2, { space: 2 })
      .lineWidth(0.75)
      .strokeColor('#000000')
      .moveTo(LEFT_MARGIN, y + 3)
      .lineTo(RECEIPT_WIDTH - RIGHT_MARGIN, y + 3)
      .stroke();
    doc.undash();
    y += 9;
  };

  const drawSolidLine = (weight = 1) => {
    doc.lineWidth(weight)
      .strokeColor('#000000')
      .moveTo(LEFT_MARGIN, y)
      .lineTo(RECEIPT_WIDTH - RIGHT_MARGIN, y)
      .stroke();
  };

  const printCenter = (text, fontSize = 7.5, isBold = false) => {
    doc.fillColor('#000000')
      .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(fontSize)
      .text(text, LEFT_MARGIN, y, { align: 'center', width: PRINTABLE_WIDTH });
    y = doc.y;
  };

  const printRow = (label, value, isBold = false, fontSize = 7.5, valColor = '#000000', boldValue = isBold) => {
    const startY = y;
    doc.fillColor('#000000')
      .font(isBold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(fontSize)
      .text(label, LEFT_MARGIN, startY, { width: 90, align: 'left' });
    const leftEndY = doc.y;

    doc.fillColor(valColor)
      .font(boldValue ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(fontSize)
      .text(value, LEFT_MARGIN + 88, startY, { width: PRINTABLE_WIDTH - 88, align: 'right' });
    const rightEndY = doc.y;

    y = Math.max(leftEndY, rightEndY, startY + fontSize + 2) + 2;
  };

  // 1-4. BUSINESS HEADER (Name, Shop Address, Phone, Email)
  printCenter(business.name || 'MAJESTIC BLAZER', 12, true);
  y += 1.5;
  printCenter(business.tagline || 'STYLE THAT SPEAKS', 6.8, true);
  y += 2;
  printCenter(
    business.address || 'Majestic Blazer Shop – First Floor, Shop No. 99/6, Sathy Rd, Opp. to Saravana Bhavan Hotel, Kurumbapalayam, Coimbatore - 641107',
    6.5,
    false
  );
  y += 1;
  printCenter(`Phone: ${business.phone || '+91 8903238882'}`, 6.5, false);
  printCenter(`Email: ${business.email || 'contact@majesticblazer.com'}`, 6.5, false);
  y += 2;

  drawDottedLine();

  // 5-7. BILL OF SUPPLY, Invoice No & Date, Bill To
  printCenter(invoice.title || 'BILL OF SUPPLY', 8.5, true);
  y += 2;

  printRow('Invoice No:', invoice.invoiceNumber || 'INV-0001', true, 7.5);
  printRow('Order Ref:', invoice.orderNumber || 'N/A', false, 7.2, '#000000', true);
  printRow('Date:', invoice.date || new Date().toLocaleString('en-IN'), false, 7.2);
  printRow('Bill To:', invoice.customerName || 'Valued Patron', true, 7.5);
  if (invoice.customerPhone && invoice.customerPhone !== 'N/A') {
    printRow('Phone:', invoice.customerPhone, false, 7.2);
  }

  drawDottedLine();

  // 8. ITEM TABLE (#, Item, Qty, Rate, Amt)
  const colX = {
    num: LEFT_MARGIN,         // width 11
    item: LEFT_MARGIN + 12,   // width 86
    qty: LEFT_MARGIN + 100,   // width 22
    rate: LEFT_MARGIN + 123,  // width 40
    amt: LEFT_MARGIN + 164,   // width 42
  };

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.2);
  doc.text('#', colX.num, y, { width: 11, align: 'left' });
  doc.text('Item', colX.item, y, { width: 86, align: 'left' });
  doc.text('Qty', colX.qty, y, { width: 22, align: 'center' });
  doc.text('Rate', colX.rate, y, { width: 40, align: 'right' });
  doc.text('Amt', colX.amt, y, { width: 42, align: 'right' });
  y += 11;

  drawSolidLine(0.8);
  y += 4;

  items.forEach((item, idx) => {
    const itemNumber = String(item.index || idx + 1);
    const itemName = item.name || 'Tailored Garment';
    const itemSize = item.size ? ` (Size: ${item.size})` : '';
    const itemLabel = `${itemName}${itemSize}`;
    const qty = String(item.quantity || 1);
    const rate = Number(item.unitPrice || 0).toFixed(2);
    const amt = Number(item.lineTotal || 0).toFixed(2);

    const rowStartY = y;

    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7);
    doc.text(itemNumber, colX.num, rowStartY, { width: 11, align: 'left' });
    doc.text(itemLabel, colX.item, rowStartY, { width: 86, align: 'left' });
    const textEndY = doc.y;

    doc.font('Helvetica-Bold').fontSize(7);
    doc.text(qty, colX.qty, rowStartY, { width: 22, align: 'center' });
    doc.font('Helvetica').fontSize(7);
    doc.text(rate, colX.rate, rowStartY, { width: 40, align: 'right' });
    doc.font('Helvetica-Bold').fontSize(7.2);
    doc.text(amt, colX.amt, rowStartY, { width: 42, align: 'right' });

    y = Math.max(textEndY, rowStartY + 10) + 3.5;
  });

  drawDottedLine();

  // 9-11. Subtotal, Discount, Taxable Amount, GST/Tax, Total
  const fmt = (num) => `Rs. ${Number(num || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  printRow('Subtotal:', fmt(financials.subtotal), false, 7.5, '#000000', true);
  if (Number(financials.discount || 0) > 0) {
    printRow('Discount:', `-${fmt(financials.discount)}`, false, 7.5, '#000000', true);
  }
  printRow('Taxable Amount:', fmt(financials.taxableAmount), false, 7.5, '#000000', true);
  if (Number(financials.tax || 0) > 0) {
    printRow('GST / Tax:', fmt(financials.tax), false, 7.5, '#000000', true);
  }

  y += 2;
  drawSolidLine(1);
  y += 4;
  printRow('Total:', fmt(financials.total), true, 10);
  y += 1;
  drawSolidLine(1);
  y += 6;

  // 12-13. Payment Method, Status, Received, Balance Amount
  const amountReceived = Number(financials.amountReceived || 0);
  const balanceAmount = Number(financials.balanceAmount || 0);
  const payProvider = String(data.paymentInfo?.provider || 'N/A').toUpperCase();
  const payStatus = String(data.paymentInfo?.status || 'pending').toUpperCase();
  const isPaid = payStatus === 'PAID';

  const boxTop = y;
  const boxHeight = 22;
  doc.lineWidth(1).strokeColor('#000000').rect(LEFT_MARGIN, boxTop, PRINTABLE_WIDTH, boxHeight).stroke();

  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(6.2);
  doc.text('PAYMENT METHOD', LEFT_MARGIN + 5, boxTop + 3, { width: 115, align: 'left' });
  doc.font('Helvetica-Bold').fontSize(8.5);
  doc.text(payProvider, LEFT_MARGIN + 5, boxTop + 10.5, { width: 115, align: 'left' });

  const badgeW = 56;
  const badgeH = 14;
  const badgeX = RECEIPT_WIDTH - RIGHT_MARGIN - badgeW - 5;
  const badgeY = boxTop + 4;
  if (isPaid) {
    doc.rect(badgeX, badgeY, badgeW, badgeH).fill('#000000');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8);
    doc.text(payStatus, badgeX, badgeY + 3, { width: badgeW, align: 'center' });
  } else {
    doc.lineWidth(1).strokeColor('#000000').rect(badgeX, badgeY, badgeW, badgeH).stroke();
    doc.fillColor('#000000').font('Helvetica-Bold').fontSize(7.5);
    doc.text(payStatus, badgeX, badgeY + 3.5, { width: badgeW, align: 'center' });
  }

  y = boxTop + boxHeight + 6;
  printRow('Received:', fmt(amountReceived), true, 8, '#000000');
  printRow('Balance Amount:', fmt(balanceAmount), true, 8, '#000000');

  drawDottedLine();

  // 14. TERMS & CONDITIONS
  doc.fillColor('#000000').font('Helvetica-Bold').fontSize(6.5);
  doc.text('TERMS & CONDITIONS:', LEFT_MARGIN, y, { width: PRINTABLE_WIDTH, align: 'left' });
  y += 9;

  doc.font('Helvetica').fontSize(6);
  for (const t of terms) {
    doc.text(t, LEFT_MARGIN, y, { width: PRINTABLE_WIDTH, align: 'left' });
    y = doc.y + 2;
  }

  drawDottedLine();

  // 15. QR CODE
  if (qrBuffer) {
    const qrSize = 68;
    const qrX = (RECEIPT_WIDTH - qrSize) / 2;
    doc.image(qrBuffer, qrX, y + 2, { width: qrSize, height: qrSize });
    y += qrSize + 8;
  }

  // 16. THANK-YOU MESSAGE
  printCenter(footer.thankYou || 'Thank you for your purchase.', 7.8, true);
  y += 2;
  printCenter(footer.tagline || '*** STYLE THAT SPEAKS ***', 6.5, false);

  return Math.ceil(y + BOTTOM_PADDING);
}

/**
 * Measures the exact content-dependent height required for an 80mm thermal receipt
 * using a dry-run PDFKit pass so the final PDF never clips or spills onto a blank page.
 */
export function calculateThermalReceiptHeight(data) {
  const qrBuffer = decodeQrBuffer(data?.qrCodeDataUrl);
  const measureDoc = new PDFDocument({
    size: [RECEIPT_WIDTH, 8000],
    margin: LEFT_MARGIN,
    autoFirstPage: true,
  });
  const finalHeight = renderReceiptContent(measureDoc, data, qrBuffer);
  measureDoc.end();
  return Math.max(400, finalHeight);
}

/**
 * Generates an 80mm Thermal Receipt PDF buffer using PDFKit.
 *
 * @param {Object} data - Structured receipt payload
 * @returns {Promise<Buffer>}
 */
export function generateThermalReceiptPdf(data) {
  return new Promise((resolve, reject) => {
    try {
      const qrBuffer = decodeQrBuffer(data?.qrCodeDataUrl);
      const pageHeight = calculateThermalReceiptHeight(data);

      const doc = new PDFDocument({
        size: [RECEIPT_WIDTH, pageHeight],
        margin: LEFT_MARGIN,
        autoFirstPage: true,
      });

      const buffers = [];
      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', (err) => reject(err));

      renderReceiptContent(doc, data, qrBuffer);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

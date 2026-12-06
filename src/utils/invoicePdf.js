import { formatDate } from './formatters';

function inr(value) {
  return `Rs. ${Number(value || 0).toFixed(2)}`;
}

async function loadPdfModules() {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  return { jsPDF, autoTable };
}

export async function generateInvoicePdf(invoice, settings) {
  const { jsPDF, autoTable } = await loadPdfModules();
  const doc = new jsPDF();
  const businessName = settings?.business_name || 'Aminamma Gari Dairy';
  const tagline = settings?.tagline || 'Pure Freshness, Straight from Our Farm to Your Home.';

  // Header band
  doc.setFillColor(27, 94, 32);
  doc.rect(0, 0, 210, 36, 'F');
  doc.setTextColor(255, 253, 248);
  doc.setFontSize(17);
  doc.setFont('helvetica', 'bold');
  doc.text(doc.splitTextToSize(businessName, 182)[0], 14, 13);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(doc.splitTextToSize(tagline, 182)[0], 14, 20);
  if (settings?.contact_phone || settings?.business_address) {
    const contactText = [settings.contact_phone, settings.business_address].filter(Boolean).join(' | ');
    const contactLines = doc.splitTextToSize(contactText, 182).slice(0, 2);
    doc.text(contactLines, 14, 26);
  }

  // Invoice Title & Meta
  doc.setTextColor(20, 61, 24);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('CUSTOMER MILK BILL / INVOICE', 14, 46);

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(38, 42, 38);
  const cust = invoice.profiles || {};
  const addressParts = [
    cust.house_no,
    cust.street,
    cust.village,
    cust.town,
    cust.city,
    cust.district,
    cust.pincode,
  ].filter(Boolean);

  const custLines = doc.splitTextToSize(
    `Customer: ${cust.full_name || 'Customer'}${cust.customer_code ? ` (${cust.customer_code})` : ''}`,
    110
  );
  doc.text(custLines, 14, 54);
  const mobileY = 54 + custLines.length * 4.5 + 1.5;
  doc.text(`Mobile: ${cust.mobile || '—'}`, 14, mobileY);

  let tableStartY = 80;
  if (addressParts.length > 0) {
    const addrY = mobileY + 5.5;
    const addrLines = doc.splitTextToSize(`Address: ${addressParts.join(', ')}`, 110);
    doc.text(addrLines, 14, addrY);
    tableStartY = Math.max(tableStartY, addrY + addrLines.length * 4.5 + 5);
  } else {
    tableStartY = Math.max(tableStartY, mobileY + 8);
  }

  doc.text(`Invoice #: ${invoice.invoice_number}`, 196, 54, { align: 'right' });
  doc.text(
    `Period: ${formatDate(invoice.billing_period_start)} - ${formatDate(invoice.billing_period_end)}`,
    196,
    60,
    { align: 'right' }
  );
  doc.text(`Status: ${String(invoice.status || '').toUpperCase()}`, 196, 66, { align: 'right' });

  // Items table
  const items = invoice.invoice_items || [];
  autoTable(doc, {
    startY: tableStartY,
    head: [['Date', 'Description', 'Qty', 'Rate', 'Amount']],
    body: items.map((item) => [
      item.item_date ? formatDate(item.item_date) : '—',
      item.description,
      Number(item.quantity).toFixed(2),
      inr(item.unit_price),
      inr(item.line_total),
    ]),
    headStyles: { fillColor: [27, 94, 32], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [250, 246, 238] },
    styles: { fontSize: 9 },
  });

  let finalY = (doc.lastAutoTable?.finalY || tableStartY + 12) + 10;
  if (finalY + 54 > 272) {
    doc.addPage();
    finalY = 20;
  }
  doc.setFontSize(10);
  doc.text(`Current Bill Subtotal: ${inr(invoice.subtotal)}`, 196, finalY, { align: 'right' });
  doc.text(`Delivery Charges: ${inr(invoice.delivery_charges)}`, 196, finalY + 6, { align: 'right' });
  doc.text(`Adjustments: ${inr(invoice.adjustments)}`, 196, finalY + 12, { align: 'right' });
  doc.text(`Current Bill Total: ${inr(invoice.current_bill_total)}`, 196, finalY + 18, { align: 'right' });
  doc.text(`Previous Balance: ${inr(invoice.previous_balance)}`, 196, finalY + 24, { align: 'right' });
  doc.text(`Total Payable: ${inr(invoice.total_payable)}`, 196, finalY + 30, { align: 'right' });
  doc.text(`Payments Received: ${inr(invoice.amount_paid)}`, 196, finalY + 36, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(27, 94, 32);
  doc.text(`Current Bill Due: ${inr(invoice.outstanding_balance)}`, 196, finalY + 44, { align: 'right' });

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(90, 100, 90);
  doc.text(
    'Thank you for choosing Aminamma Gari Dairy. Billed strictly on actual delivered quantities.',
    14,
    280
  );

  doc.save(`${invoice.invoice_number}.pdf`);
}

export async function generatePaymentReceiptPdf(payment, settings) {
  const { jsPDF } = await loadPdfModules();
  const doc = new jsPDF();
  const businessName = settings?.business_name || 'Aminamma Gari Dairy';

  doc.setFillColor(27, 94, 32);
  doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(doc.splitTextToSize(businessName, 182)[0], 14, 13);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('OFFICIAL PAYMENT RECEIPT', 14, 22);

  doc.setTextColor(30, 30, 30);
  doc.setFontSize(11);
  let y = 42;
  doc.text(`Receipt Number: ${payment.receipt_number}`, 14, y);
  y += 8;
  doc.text(`Payment Date: ${formatDate(payment.payment_date)}`, 14, y);
  y += 8;

  const custLabel = `Customer: ${payment.profiles?.full_name || 'Customer'}${
    payment.profiles?.mobile ? ` (${payment.profiles.mobile})` : ''
  }`;
  const custLines = doc.splitTextToSize(custLabel, 180);
  doc.text(custLines, 14, y);
  y += custLines.length * 6 + 2;

  doc.text(`Payment Method: ${String(payment.payment_method || '').toUpperCase()}`, 14, y);
  y += 8;

  if (payment.invoices?.invoice_number) {
    doc.text(`Applied Invoice: ${payment.invoices.invoice_number}`, 14, y);
    y += 8;
  }

  if (payment.reference_number) {
    const refLines = doc.splitTextToSize(`Reference #: ${payment.reference_number}`, 180);
    doc.text(refLines, 14, y);
    y += refLines.length * 6 + 2;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(27, 94, 32);
  doc.text(`Amount Received: ${inr(payment.amount)}`, 14, y + 6);

  if (settings?.contact_phone) {
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(90, 100, 90);
    doc.text(`Support: ${settings.contact_phone}`, 14, 280);
  }

  doc.save(`${payment.receipt_number}.pdf`);
}

export async function generateTableReportPdf(title, subtitle, headers, rows, filename) {
  const { jsPDF, autoTable } = await loadPdfModules();
  const doc = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait' });
  doc.setFillColor(27, 94, 32);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(`Aminamma Gari Dairy — ${title}`, 14, 12);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text(subtitle || `Generated on ${formatDate(new Date())}`, 14, 19);

  autoTable(doc, {
    startY: 30,
    head: [headers],
    body: rows,
    headStyles: { fillColor: [27, 94, 32], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [250, 246, 238] },
    styles: { fontSize: 8 },
  });

  const baseName = String(filename || 'dairy-report').trim() || 'dairy-report';
  const safeFilename = baseName.toLowerCase().endsWith('.pdf') ? baseName : `${baseName}.pdf`;
  doc.save(safeFilename);
}

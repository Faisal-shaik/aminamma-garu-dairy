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

function triggerPdfBlobDownload(blob, filename) {
  if (!blob || Number(blob.size || 0) <= 0) {
    throw new Error('Cannot download an empty PDF file.');
  }
  const safeFilename = String(filename || 'report.pdf').trim() || 'report.pdf';
  if (typeof navigator !== 'undefined' && typeof navigator.msSaveOrOpenBlob === 'function') {
    navigator.msSaveOrOpenBlob(blob, safeFilename);
    return { filename: safeFilename, size: blob.size, mimeType: blob.type };
  }
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new Error('File download is not supported in this browser environment.');
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', safeFilename);
  link.setAttribute('rel', 'noopener');
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    if (link.parentNode) link.parentNode.removeChild(link);
    if (typeof URL.revokeObjectURL === 'function') {
      setTimeout(() => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // Ignore revocation errors
        }
      }, 4000);
    }
  }
  return { filename: safeFilename, size: blob.size, mimeType: blob.type };
}

function normalizeTableReportArgs(titleOrOptions, subtitle, headers, rows, filename) {
  if (titleOrOptions && typeof titleOrOptions === 'object' && !Array.isArray(titleOrOptions)) {
    return {
      title: titleOrOptions.title || 'Inventory Report',
      subtitle: titleOrOptions.subtitle || '',
      businessName: titleOrOptions.businessName || 'Aminamma Gari Dairy',
      reportDate: titleOrOptions.reportDate || formatDate(new Date()),
      dateRange: titleOrOptions.dateRange || '',
      totalsSummary: Array.isArray(titleOrOptions.totalsSummary) ? titleOrOptions.totalsSummary : [],
      headers: titleOrOptions.headers,
      rows: titleOrOptions.rows,
      filename: titleOrOptions.filename,
    };
  }
  return {
    title: titleOrOptions || 'Inventory Report',
    subtitle: subtitle || '',
    businessName: 'Aminamma Gari Dairy',
    reportDate: formatDate(new Date()),
    dateRange: '',
    totalsSummary: [],
    headers,
    rows,
    filename,
  };
}

export async function buildTableReportPdfBlob(titleOrOptions, subtitle, headers, rows, filename) {
  const opts = normalizeTableReportArgs(titleOrOptions, subtitle, headers, rows, filename);
  if (!Array.isArray(opts.headers) || opts.headers.length === 0) {
    throw new Error('Cannot generate PDF: report headers are missing.');
  }
  if (!Array.isArray(opts.rows)) {
    throw new Error('Cannot generate PDF: report rows must be an array.');
  }

  const { jsPDF, autoTable } = await loadPdfModules();
  const doc = new jsPDF({ orientation: opts.headers.length > 6 ? 'landscape' : 'portrait' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  doc.setFillColor(27, 94, 32);
  doc.rect(0, 0, pageWidth, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  const titleText = doc.splitTextToSize(`${opts.businessName} — ${opts.title}`, pageWidth - 28)[0];
  doc.text(titleText, 14, 11);
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  const metaParts = [
    opts.dateRange ? `Range: ${opts.dateRange}` : opts.subtitle,
    `Report Date: ${opts.reportDate}`,
  ].filter(Boolean);
  const subtitleText = doc.splitTextToSize(metaParts.join('  |  '), pageWidth - 28)[0];
  doc.text(subtitleText, 14, 19);

  const normalizedRows = opts.rows.map((row) =>
    Array.isArray(row)
      ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell)))
      : row && typeof row === 'object'
      ? opts.headers.map((h) => (row[h] === null || row[h] === undefined ? '' : String(row[h])))
      : []
  );

  autoTable(doc, {
    startY: 34,
    margin: { bottom: 18 },
    head: [opts.headers.map((h) => String(h))],
    body: normalizedRows,
    headStyles: { fillColor: [27, 94, 32], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [250, 246, 238] },
    styles: { fontSize: 8 },
  });

  if (opts.totalsSummary.length > 0) {
    let summaryY = (doc.lastAutoTable?.finalY || 42) + 8;
    const neededHeight = opts.totalsSummary.length * 5.5 + 14;
    if (summaryY + neededHeight > pageHeight - 16) {
      doc.addPage();
      summaryY = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(16, 43, 36);
    doc.text('Report Summary & Totals:', 14, summaryY);
    summaryY += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    for (const line of opts.totalsSummary) {
      const wrapped = doc.splitTextToSize(String(line), pageWidth - 28);
      doc.text(wrapped, 14, summaryY);
      summaryY += wrapped.length * 4.8 + 1;
    }
  }

  const totalPages = typeof doc.getNumberOfPages === 'function' ? doc.getNumberOfPages() : 1;
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(90, 100, 90);
    doc.text(`${opts.businessName} • Report Date: ${opts.reportDate}`, 14, pageHeight - 8);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - 14, pageHeight - 8, { align: 'right' });
  }

  const baseName = String(opts.filename || 'dairy-report').trim() || 'dairy-report';
  const safeFilename = baseName.toLowerCase().endsWith('.pdf') ? baseName : `${baseName}.pdf`;
  const arrayBuffer = doc.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.byteLength === 0) {
    throw new Error('Generated PDF document is empty.');
  }
  const pdfSignature = String.fromCharCode(...bytes.slice(0, 5));
  if (pdfSignature !== '%PDF-') {
    throw new Error('Generated file is not a valid PDF document.');
  }
  const blob = typeof Blob !== 'undefined' ? new Blob([bytes], { type: 'application/pdf' }) : null;
  return { filename: safeFilename, bytes, blob, size: bytes.byteLength, mimeType: 'application/pdf' };
}

export async function generateTableReportPdf(titleOrOptions, subtitle, headers, rows, filename) {
  const result = await buildTableReportPdfBlob(titleOrOptions, subtitle, headers, rows, filename);
  if (!result.blob) {
    throw new Error('Browser Blob API is unavailable for PDF download.');
  }
  return triggerPdfBlobDownload(result.blob, result.filename);
}

export async function buildLabourPaymentReceiptPdfBlob(payment, labourer, settings, labels = {}) {
  if (!payment || (!payment.id && !payment.receipt_number)) {
    throw new Error('Cannot generate receipt PDF: payment record is missing.');
  }
  const asciiOrFallback = (val, fallback) => {
    const str = String(val || '').trim();
    return str && /^[\x20-\x7E]+$/.test(str) ? str : fallback;
  };
  const { jsPDF } = await loadPdfModules();
  const doc = new jsPDF();
  const businessName = asciiOrFallback(settings?.business_name, 'Aminamma Gari Dairy');

  doc.setFillColor(23, 61, 50);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setTextColor(255, 253, 248);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(doc.splitTextToSize(businessName, 182)[0], 14, 14);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(asciiOrFallback(labels.title, 'LABOUR WAGE / SALARY PAYMENT RECEIPT').toUpperCase(), 14, 23);

  doc.setTextColor(20, 43, 36);
  doc.setFontSize(11);
  let y = 46;
  const rows = [
    `${asciiOrFallback(labels.receiptNumber, 'Receipt Number')}: ${payment.receipt_number || '—'}`,
    `${asciiOrFallback(labels.paymentDate, 'Payment Date')}: ${payment.payment_date ? formatDate(payment.payment_date) : '—'}`,
    `${asciiOrFallback(labels.salaryMonth, 'Salary Month')}: ${payment.period_month || '—'}`,
    `${asciiOrFallback(labels.labourer, 'Labourer')}: ${payment.labourer_name_snapshot || labourer?.full_name || 'Labourer'}${labourer?.labour_code ? ` (${labourer.labour_code})` : ''}`,
    `${asciiOrFallback(labels.jobRole, 'Job Role')}: ${labourer?.job_role || 'Farm Staff'} | ${asciiOrFallback(labels.mobile, 'Mobile')}: ${labourer?.mobile || '—'}`,
    `${asciiOrFallback(labels.paymentMethod, 'Payment Method')}: ${String(payment.payment_method || '').replace(/_/g, ' ').toUpperCase() || '—'}`,
    `${asciiOrFallback(labels.referenceNo, 'Reference #')}: ${payment.reference_number || 'N/A'}`,
    `${asciiOrFallback(labels.amountPaid, 'Amount Paid')}: ${inr(payment.amount)}`,
    `${asciiOrFallback(labels.status, 'Status')}: ${payment.is_reversed ? 'REVERSED' : 'PAID'}`,
  ];
  for (const entry of rows) {
    const wrapped = doc.splitTextToSize(entry, 182);
    doc.text(wrapped, 14, y);
    y += wrapped.length * 6 + 2;
  }
  if (payment.remarks) {
    const wrappedRemarks = doc.splitTextToSize(`${asciiOrFallback(labels.remarks, 'Remarks')}: ${payment.remarks}`, 182);
    doc.text(wrappedRemarks, 14, y);
  }

  doc.setFontSize(8.5);
  doc.setTextColor(90, 100, 90);
  doc.text('Generated by Aminamma Gari Dairy Admin Portal — Official Staff Wage Receipt.', 14, 280);

  const safeReceipt = String(payment.receipt_number || payment.id || 'labour-receipt')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '-');
  const safeFilename = `${safeReceipt || 'labour-receipt'}.pdf`;
  const bytes = new Uint8Array(doc.output('arraybuffer'));
  if (bytes.byteLength === 0) {
    throw new Error('Generated PDF receipt is empty.');
  }
  if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') {
    throw new Error('Generated file is not a valid PDF document.');
  }
  const blob = typeof Blob !== 'undefined' ? new Blob([bytes], { type: 'application/pdf' }) : null;
  return { filename: safeFilename, bytes, blob, size: bytes.byteLength, mimeType: 'application/pdf' };
}

export async function generateLabourPaymentReceiptPdf(payment, labourer, settings, labels = {}) {
  const result = await buildLabourPaymentReceiptPdfBlob(payment, labourer, settings, labels);
  if (!result.blob) {
    throw new Error('Browser Blob API is unavailable for PDF download.');
  }
  return triggerPdfBlobDownload(result.blob, result.filename);
}

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDate } from './formatters';

function inr(value) {
  return `Rs. ${Number(value || 0).toFixed(2)}`;
}

export function generateInvoicePdf(invoice, settings) {
  const doc = new jsPDF();
  const businessName = settings?.business_name || 'Aminamma Gari Dairy';
  const tagline = settings?.tagline || 'Pure Freshness, Straight from Our Farm to Your Home.';

  // Header band
  doc.setFillColor(27, 94, 32);
  doc.rect(0, 0, 210, 34, 'F');
  doc.setTextColor(255, 253, 248);
  doc.setFontSize(18);
  doc.setFont('helvetica', 'bold');
  doc.text(businessName, 14, 15);
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'normal');
  doc.text(tagline, 14, 22);
  if (settings?.contact_phone || settings?.business_address) {
    doc.text(
      [settings.contact_phone, settings.business_address].filter(Boolean).join(' | '),
      14,
      28
    );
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

  doc.text(`Customer: ${cust.full_name || 'Customer'} (${cust.customer_code || ''})`, 14, 54);
  doc.text(`Mobile: ${cust.mobile || '—'}`, 14, 60);
  let tableStartY = 78;
  if (addressParts.length > 0) {
    const addrLines = doc.splitTextToSize(`Address: ${addressParts.join(', ')}`, 110);
    doc.text(addrLines, 14, 66);
    tableStartY = Math.max(78, 66 + addrLines.length * 4.5 + 4);
  }

  doc.text(`Invoice #: ${invoice.invoice_number}`, 135, 54);
  doc.text(`Period: ${formatDate(invoice.billing_period_start)} - ${formatDate(invoice.billing_period_end)}`, 135, 60);
  doc.text(`Status: ${String(invoice.status || '').toUpperCase()}`, 135, 66);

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

  let finalY = doc.lastAutoTable.finalY + 10;
  if (finalY + 52 > 272) {
    doc.addPage();
    finalY = 20;
  }
  doc.setFontSize(10);
  doc.text(`Current Bill Subtotal: ${inr(invoice.subtotal)}`, 125, finalY);
  doc.text(`Delivery Charges: ${inr(invoice.delivery_charges)}`, 125, finalY + 6);
  doc.text(`Adjustments: ${inr(invoice.adjustments)}`, 125, finalY + 12);
  doc.text(`Current Bill Total: ${inr(invoice.current_bill_total)}`, 125, finalY + 18);
  doc.text(`Previous Balance: ${inr(invoice.previous_balance)}`, 125, finalY + 24);
  doc.text(`Total Payable: ${inr(invoice.total_payable)}`, 125, finalY + 30);
  doc.text(`Payments Received: ${inr(invoice.amount_paid)}`, 125, finalY + 36);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(27, 94, 32);
  doc.text(`Current Bill Due: ${inr(invoice.outstanding_balance)}`, 125, finalY + 44);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(90, 100, 90);
  doc.text('Thank you for choosing Aminamma Gari Dairy. Billed strictly on actual delivered quantities.', 14, 280);

  doc.save(`${invoice.invoice_number}.pdf`);
}

export function generatePaymentReceiptPdf(payment, settings) {
  const doc = new jsPDF();
  const businessName = settings?.business_name || 'Aminamma Gari Dairy';

  doc.setFillColor(27, 94, 32);
  doc.rect(0, 0, 210, 28, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.text(businessName, 14, 13);
  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text('OFFICIAL PAYMENT RECEIPT', 14, 21);

  doc.setTextColor(30, 30, 30);
  doc.setFontSize(11);
  doc.text(`Receipt Number: ${payment.receipt_number}`, 14, 42);
  doc.text(`Payment Date: ${formatDate(payment.payment_date)}`, 14, 50);
  doc.text(`Customer: ${payment.profiles?.full_name || 'Customer'} (${payment.profiles?.mobile || ''})`, 14, 58);
  doc.text(`Payment Method: ${String(payment.payment_method || '').toUpperCase()}`, 14, 66);
  if (payment.reference_number) {
    doc.text(`Reference #: ${payment.reference_number}`, 14, 74);
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(27, 94, 32);
  doc.text(`Amount Received: ${inr(payment.amount)}`, 14, 88);

  doc.save(`${payment.receipt_number}.pdf`);
}

export function generateTableReportPdf(title, subtitle, headers, rows, filename) {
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
    styles: { fontSize: 8.5 },
  });

  doc.save(filename || 'dairy-report.pdf');
}

import { getTodayIST } from './istDate';

export const ROUND_MONEY = (val) => Number(Number(val || 0).toFixed(2));
export const ROUND_HOURS = (val) => Number(Number(val || 0).toFixed(2));

export const LABOUR_ATTENDANCE_STATUSES = [
  { value: 'present', label: 'Present', multiplier: 1.0 },
  { value: 'half_day', label: 'Half Day', multiplier: 0.5 },
  { value: 'paid_leave', label: 'Paid Leave', multiplier: 1.0 },
  { value: 'unpaid_leave', label: 'Unpaid Leave', multiplier: 0.0 },
  { value: 'absent', label: 'Absent', multiplier: 0.0 },
];

export const LABOUR_WAGE_TYPES = [
  { value: 'daily', label: 'Daily Wage' },
  { value: 'monthly', label: 'Monthly Salary' },
];

export const LABOUR_PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
];

export const LABOUR_ADJUSTMENT_TYPES = [
  { value: 'advance', label: 'Advance Payment' },
  { value: 'deduction', label: 'Salary Deduction' },
  { value: 'bonus_allowance', label: 'Bonus / Allowance' },
];

export function getDaysInMonth(periodMonth) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(periodMonth || ''));
  if (!match) return 30;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return new Date(Date.UTC(year, month, 0)).getUTCDate() || 30;
}

export function getAttendanceMultiplier(status) {
  const hit = LABOUR_ATTENDANCE_STATUSES.find((s) => s.value === status);
  return hit ? hit.multiplier : 0;
}

/**
 * Computes earned base wage & overtime pay for a single attendance entry.
 */
export function calculateAttendanceEarnings({
  wageType,
  wageRate,
  overtimeRate = 0,
  status,
  attendanceDate,
  overtimeHours = 0,
}) {
  const rate = Number(wageRate || 0);
  const otRate = Number(overtimeRate || 0);
  const otHrs = Number(overtimeHours || 0);
  const mult = getAttendanceMultiplier(status);
  const monthKey = String(attendanceDate || getTodayIST()).slice(0, 7);
  const daysInMonth = getDaysInMonth(monthKey);

  const baseWage =
    wageType === 'daily'
      ? ROUND_MONEY(rate * mult)
      : ROUND_MONEY((rate / Math.max(daysInMonth, 1)) * mult);

  const overtimePay = ROUND_MONEY(Math.max(0, otHrs) * Math.max(0, otRate));
  return {
    baseWage,
    overtimePay,
    totalPay: ROUND_MONEY(baseWage + overtimePay),
  };
}

/**
 * Computes complete monthly/period salary summary for one labourer:
 * earned wages + overtime + bonuses - advances - deductions - payments = pendingBalance
 */
export function computeLabourPayrollSummary(
  labourer,
  { attendance = [], adjustments = [], payments = [], periodMonth = '' } = {}
) {
  const matchMonth = (d) => !periodMonth || String(d || '').slice(0, 7) === periodMonth;

  const myAtt = (attendance || []).filter(
    (a) => a.labourer_id === labourer.id && matchMonth(a.attendance_date)
  );
  const myAdj = (adjustments || []).filter(
    (a) =>
      a.labourer_id === labourer.id &&
      (!periodMonth || a.period_month === periodMonth || matchMonth(a.adjustment_date))
  );
  const myPay = (payments || []).filter(
    (p) =>
      p.labourer_id === labourer.id &&
      !p.is_reversed &&
      (!periodMonth || p.period_month === periodMonth || matchMonth(p.payment_date))
  );

  let presentDays = 0;
  let halfDays = 0;
  let paidLeaveDays = 0;
  let unpaidLeaveDays = 0;
  let absentDays = 0;
  let overtimeHours = 0;
  let baseWagesEarned = 0;
  let overtimeEarned = 0;

  for (const a of myAtt) {
    if (a.status === 'present') presentDays += 1;
    else if (a.status === 'half_day') halfDays += 1;
    else if (a.status === 'paid_leave') paidLeaveDays += 1;
    else if (a.status === 'unpaid_leave' || a.status === 'leave') unpaidLeaveDays += 1;
    else if (a.status === 'absent') absentDays += 1;

    overtimeHours += Number(a.overtime_hours || 0);
    if (a.calculated_base_wage !== undefined && a.calculated_base_wage !== null) {
      baseWagesEarned += Number(a.calculated_base_wage);
      overtimeEarned += Number(a.calculated_overtime_pay || 0);
    } else {
      const calc = calculateAttendanceEarnings({
        wageType: a.wage_type_snapshot || labourer.wage_type,
        wageRate: a.wage_rate_snapshot ?? labourer.wage_rate,
        overtimeRate: a.overtime_rate_snapshot ?? labourer.overtime_hourly_rate,
        status: a.status,
        attendanceDate: a.attendance_date,
        overtimeHours: a.overtime_hours,
      });
      baseWagesEarned += calc.baseWage;
      overtimeEarned += calc.overtimePay;
    }
  }

  let advancesTotal = 0;
  let deductionsTotal = 0;
  let bonusesTotal = 0;
  for (const adj of myAdj) {
    const amt = Number(adj.amount || 0);
    if (adj.adjustment_type === 'advance') advancesTotal += amt;
    else if (adj.adjustment_type === 'deduction') deductionsTotal += amt;
    else if (adj.adjustment_type === 'bonus_allowance') bonusesTotal += amt;
  }

  const paidTotal = myPay.reduce((s, p) => s + Number(p.amount || 0), 0);
  const grossEarned = ROUND_MONEY(baseWagesEarned + overtimeEarned + bonusesTotal);
  const netPayable = ROUND_MONEY(grossEarned - advancesTotal - deductionsTotal);
  const pendingBalance = ROUND_MONEY(netPayable - paidTotal);

  let paymentStatus = 'paid';
  if (netPayable > 0 && paidTotal <= 0) {
    paymentStatus = 'pending';
  } else if (pendingBalance > 0.01) {
    paymentStatus = 'partially_paid';
  } else if (netPayable <= 0 && advancesTotal === 0) {
    paymentStatus = 'settled';
  }

  return {
    labourerId: labourer.id,
    periodMonth,
    presentDays,
    halfDays,
    paidLeaveDays,
    unpaidLeaveDays,
    absentDays,
    effectivePaidDays: ROUND_HOURS(presentDays + paidLeaveDays + halfDays * 0.5),
    totalMarkedDays: myAtt.length,
    overtimeHours: ROUND_HOURS(overtimeHours),
    baseWagesEarned: ROUND_MONEY(baseWagesEarned),
    overtimeEarned: ROUND_MONEY(overtimeEarned),
    bonusesTotal: ROUND_MONEY(bonusesTotal),
    grossEarned,
    advancesTotal: ROUND_MONEY(advancesTotal),
    deductionsTotal: ROUND_MONEY(deductionsTotal),
    netPayable,
    paidTotal: ROUND_MONEY(paidTotal),
    pendingBalance,
    paymentStatus,
  };
}

/**
 * Computes Admin Dashboard KPIs & series for Labour Management.
 */
export function computeLabourDashboardSummary(
  labourers = [],
  attendance = [],
  adjustments = [],
  payments = [],
  todayStr = getTodayIST()
) {
  const activeLabourers = (labourers || []).filter((l) => l.is_active !== false);
  const currentMonth = String(todayStr).slice(0, 7);

  const todayAtt = (attendance || []).filter((a) => a.attendance_date === todayStr);
  let presentToday = 0;
  let halfDayToday = 0;
  let paidLeaveToday = 0;
  let unpaidLeaveToday = 0;
  let absentToday = 0;
  let todayLabourCost = 0;

  for (const a of todayAtt) {
    if (a.status === 'present') presentToday += 1;
    else if (a.status === 'half_day') halfDayToday += 1;
    else if (a.status === 'paid_leave') paidLeaveToday += 1;
    else if (a.status === 'unpaid_leave' || a.status === 'leave') unpaidLeaveToday += 1;
    else if (a.status === 'absent') absentToday += 1;

    todayLabourCost += Number(a.calculated_base_wage || 0) + Number(a.calculated_overtime_pay || 0);
  }

  let monthNetPayable = 0;
  let monthAdvances = 0;
  let monthPendingBalance = 0;
  const payrollByLabourer = [];

  for (const l of labourers || []) {
    const s = computeLabourPayrollSummary(l, {
      attendance,
      adjustments,
      payments,
      periodMonth: currentMonth,
    });
    if (l.is_active !== false || s.totalMarkedDays > 0 || s.paidTotal > 0 || s.pendingBalance > 0) {
      monthNetPayable += Math.max(0, s.netPayable);
      monthAdvances += s.advancesTotal;
      monthPendingBalance += Math.max(0, s.pendingBalance);
      payrollByLabourer.push({ labourer: l, summary: s });
    }
  }

  return {
    kpis: {
      totalActiveLabourers: activeLabourers.length,
      presentToday,
      halfDayToday,
      paidLeaveToday,
      unpaidLeaveToday,
      absentToday,
      todayLabourCost: ROUND_MONEY(todayLabourCost),
      currentMonthSalaryPayable: ROUND_MONEY(monthNetPayable),
      totalAdvances: ROUND_MONEY(monthAdvances),
      pendingSalaryPayments: ROUND_MONEY(monthPendingBalance),
    },
    payrollByLabourer,
  };
}

/**
 * Generates report headers, rows, and summary totals for all 5 Labour reports.
 */
export function buildLabourReportData(
  reportType,
  {
    labourers = [],
    attendance = [],
    adjustments = [],
    payments = [],
    targetDate = getTodayIST(),
    periodMonth = getTodayIST().slice(0, 7),
    selectedLabourerId = null,
    t = null,
  } = {}
) {
  const mapById = new Map((labourers || []).map((l) => [l.id, l]));
  const lbl = (key, fallback) => (typeof t === 'function' ? t(key, fallback) : fallback) || fallback;

  if (reportType === 'daily_attendance') {
    const rows = (attendance || [])
      .filter((a) => a.attendance_date === targetDate)
      .map((a) => ({
        Date: a.attendance_date,
        Code: mapById.get(a.labourer_id)?.labour_code || '—',
        Name: a.labourer_name_snapshot || mapById.get(a.labourer_id)?.full_name || 'Labourer',
        Status: String(a.status || '').replace(/_/g, ' ').toUpperCase(),
        'Check-In': a.check_in_time || '—',
        'Check-Out': a.check_out_time || '—',
        'Overtime (h)': ROUND_HOURS(a.overtime_hours).toFixed(2),
        'Wage Earned (Rs)': ROUND_MONEY(
          Number(a.calculated_base_wage || 0) + Number(a.calculated_overtime_pay || 0)
        ).toFixed(2),
      }));
    const totalCost = rows.reduce((s, r) => s + Number(r['Wage Earned (Rs)'] || 0), 0);
    const exportTitle = `Daily Labour Attendance Report (${targetDate})`;
    const exportTotalsSummary = [
      `Entries Recorded: ${rows.length}`,
      `Total Daily Labour Cost: Rs. ${ROUND_MONEY(totalCost).toFixed(2)}`,
    ];
    return {
      title: `${lbl('labourModule.reports.types.daily_attendance', 'Daily Attendance Report')} (${targetDate})`,
      exportTitle,
      headers: ['Date', 'Code', 'Name', 'Status', 'Check-In', 'Check-Out', 'Overtime (h)', 'Wage Earned (Rs)'],
      rows,
      totalsSummary: [
        `${lbl('labourModule.reports.summary.entriesRecorded', 'Entries Recorded')}: ${rows.length}`,
        `${lbl('labourModule.reports.summary.totalDailyCost', 'Total Daily Labour Cost')}: Rs. ${ROUND_MONEY(totalCost).toFixed(2)}`,
      ],
      exportTotalsSummary,
    };
  }

  if (reportType === 'monthly_salary') {
    let totalGross = 0;
    let totalAdvances = 0;
    let totalPaid = 0;
    let totalPending = 0;
    const rows = (labourers || []).map((l) => {
      const s = computeLabourPayrollSummary(l, { attendance, adjustments, payments, periodMonth });
      totalGross += s.grossEarned;
      totalAdvances += s.advancesTotal;
      totalPaid += s.paidTotal;
      totalPending += Math.max(0, s.pendingBalance);
      return {
        Code: l.labour_code,
        Name: l.full_name,
        Role: l.job_role,
        Type: l.wage_type.toUpperCase(),
        'Present / Half': `${s.presentDays} / ${s.halfDays}`,
        'OT (h)': s.overtimeHours.toFixed(2),
        'Gross (Rs)': s.grossEarned.toFixed(2),
        'Advances (Rs)': s.advancesTotal.toFixed(2),
        'Deductions (Rs)': s.deductionsTotal.toFixed(2),
        'Paid (Rs)': s.paidTotal.toFixed(2),
        'Pending (Rs)': s.pendingBalance.toFixed(2),
        Status: s.paymentStatus.replace(/_/g, ' ').toUpperCase(),
      };
    });
    const exportTitle = `Monthly Labour Salary Report (${periodMonth})`;
    const exportTotalsSummary = [
      `Month: ${periodMonth} | Labourers: ${rows.length}`,
      `Gross Earned: Rs. ${ROUND_MONEY(totalGross).toFixed(2)} | Advances: Rs. ${ROUND_MONEY(totalAdvances).toFixed(2)}`,
      `Paid: Rs. ${ROUND_MONEY(totalPaid).toFixed(2)} | Outstanding Balance: Rs. ${ROUND_MONEY(totalPending).toFixed(2)}`,
    ];
    return {
      title: `${lbl('labourModule.reports.types.monthly_salary', 'Monthly Labour Salary Report')} (${periodMonth})`,
      exportTitle,
      headers: [
        'Code',
        'Name',
        'Role',
        'Type',
        'Present / Half',
        'OT (h)',
        'Gross (Rs)',
        'Advances (Rs)',
        'Deductions (Rs)',
        'Paid (Rs)',
        'Pending (Rs)',
        'Status',
      ],
      rows,
      totalsSummary: [
        `${lbl('labourModule.reports.summary.monthLabel', 'Month')}: ${periodMonth} | ${lbl('labourModule.reports.summary.labourersCount', 'Labourers')}: ${rows.length}`,
        `${lbl('labourModule.reports.summary.grossEarned', 'Gross Earned')}: Rs. ${ROUND_MONEY(totalGross).toFixed(2)} | ${lbl('labourModule.reports.summary.advances', 'Advances')}: Rs. ${ROUND_MONEY(totalAdvances).toFixed(2)}`,
        `${lbl('labourModule.reports.summary.paid', 'Paid')}: Rs. ${ROUND_MONEY(totalPaid).toFixed(2)} | ${lbl('labourModule.reports.summary.outstandingBalance', 'Outstanding Balance')}: Rs. ${ROUND_MONEY(totalPending).toFixed(2)}`,
      ],
      exportTotalsSummary,
    };
  }

  if (reportType === 'payment_history') {
    const filtered = (payments || []).filter(
      (p) => (!selectedLabourerId || p.labourer_id === selectedLabourerId) && (!periodMonth || p.period_month === periodMonth)
    );
    const activeSum = filtered.filter((p) => !p.is_reversed).reduce((s, p) => s + Number(p.amount || 0), 0);
    const rows = filtered.map((p) => ({
      'Receipt #': p.receipt_number,
      Date: p.payment_date,
      Month: p.period_month,
      Labourer: p.labourer_name_snapshot || mapById.get(p.labourer_id)?.full_name || 'Labourer',
      Method: String(p.payment_method || '').replace(/_/g, ' ').toUpperCase(),
      Reference: p.reference_number || '—',
      'Amount (Rs)': ROUND_MONEY(p.amount).toFixed(2),
      Status: p.is_reversed ? 'REVERSED' : 'COMPLETED',
    }));
    const exportTitle = 'Labour Payment History Report';
    const exportTotalsSummary = [
      `Payments Shown: ${rows.length}`,
      `Net Completed Payouts: Rs. ${ROUND_MONEY(activeSum).toFixed(2)}`,
    ];
    return {
      title: lbl('labourModule.reports.types.payment_history', 'Labour-Wise Payment History'),
      exportTitle,
      headers: ['Receipt #', 'Date', 'Month', 'Labourer', 'Method', 'Reference', 'Amount (Rs)', 'Status'],
      rows,
      totalsSummary: [
        `${lbl('labourModule.reports.summary.paymentsShown', 'Payments Shown')}: ${rows.length}`,
        `${lbl('labourModule.reports.summary.netCompletedPayouts', 'Net Completed Payouts')}: Rs. ${ROUND_MONEY(activeSum).toFixed(2)}`,
      ],
      exportTotalsSummary,
    };
  }

  if (reportType === 'advance_report') {
    const filtered = (adjustments || []).filter(
      (a) => a.adjustment_type === 'advance' && (!periodMonth || a.period_month === periodMonth)
    );
    const totalAdv = filtered.reduce((s, a) => s + Number(a.amount || 0), 0);
    const rows = filtered.map((a) => ({
      Date: a.adjustment_date,
      Month: a.period_month,
      Labourer: a.labourer_name_snapshot || mapById.get(a.labourer_id)?.full_name || 'Labourer',
      Method: String(a.payment_method || 'cash').replace(/_/g, ' ').toUpperCase(),
      Reference: a.reference_number || '—',
      'Advance (Rs)': ROUND_MONEY(a.amount).toFixed(2),
      Reason: a.reason,
    }));
    const exportTitle = `Labour Advance Payment Report (${periodMonth})`;
    const exportTotalsSummary = [
      `Advance Entries: ${rows.length}`,
      `Total Advances: Rs. ${ROUND_MONEY(totalAdv).toFixed(2)}`,
    ];
    return {
      title: `${lbl('labourModule.reports.types.advance_report', 'Advance Payment Report')} (${periodMonth})`,
      exportTitle,
      headers: ['Date', 'Month', 'Labourer', 'Method', 'Reference', 'Advance (Rs)', 'Reason'],
      rows,
      totalsSummary: [
        `${lbl('labourModule.reports.summary.advanceEntries', 'Advance Entries')}: ${rows.length}`,
        `${lbl('labourModule.reports.summary.totalAdvances', 'Total Advances')}: Rs. ${ROUND_MONEY(totalAdv).toFixed(2)}`,
      ],
      exportTotalsSummary,
    };
  }

  // Outstanding Salary Report (default fallback)
  const outRows = [];
  let grandPending = 0;
  for (const l of labourers || []) {
    const s = computeLabourPayrollSummary(l, { attendance, adjustments, payments, periodMonth });
    if (s.pendingBalance > 0.01) {
      grandPending += s.pendingBalance;
      outRows.push({
        Code: l.labour_code,
        Name: l.full_name,
        Mobile: l.mobile,
        Role: l.job_role,
        'Net Payable (Rs)': s.netPayable.toFixed(2),
        'Paid (Rs)': s.paidTotal.toFixed(2),
        'Pending (Rs)': s.pendingBalance.toFixed(2),
      });
    }
  }
  const exportTitle = `Outstanding Labour Salary Report (${periodMonth})`;
  const exportTotalsSummary = [
    `Labourers with Pending Dues: ${outRows.length}`,
    `Total Pending Salary: Rs. ${ROUND_MONEY(grandPending).toFixed(2)}`,
  ];
  return {
    title: `${lbl('labourModule.reports.types.outstanding_salary', 'Outstanding Salary Report')} (${periodMonth})`,
    exportTitle,
    headers: ['Code', 'Name', 'Mobile', 'Role', 'Net Payable (Rs)', 'Paid (Rs)', 'Pending (Rs)'],
    rows: outRows,
    totalsSummary: [
      `${lbl('labourModule.reports.summary.labourersWithPendingDues', 'Labourers with Pending Dues')}: ${outRows.length}`,
      `${lbl('labourModule.reports.summary.totalPendingSalary', 'Total Pending Salary')}: Rs. ${ROUND_MONEY(grandPending).toFixed(2)}`,
    ],
    exportTotalsSummary,
  };
}

export function exportLabourRowsToCsv(filename, headers, rows) {
  if (!Array.isArray(headers) || headers.length === 0) {
    throw new Error('Cannot export CSV: report headers are missing.');
  }
  if (!Array.isArray(rows)) {
    throw new Error('Cannot export CSV: report rows must be an array.');
  }
  const normalizedRows = rows.map((row) =>
    Array.isArray(row) ? row : row && typeof row === 'object' ? headers.map((h) => row[h] ?? '') : []
  );
  const escapeCell = (val) => {
    const str = val === null || val === undefined ? '' : String(val);
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...normalizedRows.map((r) => r.map(escapeCell).join(',')),
  ].join('\r\n');
  const rawName = String(filename || 'labour-report').trim() || 'labour-report';
  const safeFilename = rawName.toLowerCase().endsWith('.csv') ? rawName : `${rawName}.csv`;
  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return { filename: safeFilename, size: blob.size, mimeType: blob.type, csvContent };
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', safeFilename);
  link.style.display = 'none';
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    if (link.parentNode) link.parentNode.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  return { filename: safeFilename, size: blob.size, mimeType: blob.type, csvContent };
}

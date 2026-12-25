import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as labourService from '../../services/labourService';
import { buildLabourPaymentReceiptPdfBlob } from '../invoicePdf';
import { en } from '../../translations/en';
import { te } from '../../translations/te';
import {
  buildLabourReportData,
  calculateAttendanceEarnings,
  computeLabourDashboardSummary,
  computeLabourPayrollSummary,
  exportLabourRowsToCsv,
} from '../labourHelpers';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('Labour Management — Wage, Payroll, Reports & Migration 021 Security', () => {
  it('calculates daily wages, monthly proration, half-day, and overtime accurately', () => {
    const daily = calculateAttendanceEarnings({
      wageType: 'daily',
      wageRate: 500,
      overtimeRate: 100,
      status: 'half_day',
      attendanceDate: '2026-12-15',
      overtimeHours: 2,
    });
    expect(daily.baseWage).toBe(250);
    expect(daily.overtimePay).toBe(200);
    expect(daily.totalPay).toBe(450);

    const monthly = calculateAttendanceEarnings({
      wageType: 'monthly',
      wageRate: 15500,
      overtimeRate: 80,
      status: 'present',
      attendanceDate: '2026-12-10', // December has 31 days -> 500/day
      overtimeHours: 1.5,
    });
    expect(monthly.baseWage).toBe(500);
    expect(monthly.overtimePay).toBe(120);
    expect(monthly.totalPay).toBe(620);
    const monthlyPaidLeave = calculateAttendanceEarnings({
      wageType: 'monthly',
      wageRate: 15500,
      overtimeRate: 80,
      status: 'paid_leave',
      attendanceDate: '2026-12-11',
      overtimeHours: 0,
    });
    expect(monthlyPaidLeave.baseWage).toBe(500);

    const monthlyUnpaidLeave = calculateAttendanceEarnings({
      wageType: 'monthly',
      wageRate: 15500,
      overtimeRate: 80,
      status: 'unpaid_leave',
      attendanceDate: '2026-12-12',
      overtimeHours: 0,
    });
    expect(monthlyUnpaidLeave.baseWage).toBe(0);
  });

  it('computes payroll pending balance, advances, deductions, paid/unpaid leave, and dashboard KPIs cleanly', () => {
    const l1 = { id: 'l1', labour_code: 'LBR-1001', full_name: 'Ramesh', job_role: 'Milker', mobile: '9000000001', wage_type: 'daily', wage_rate: 600, overtime_hourly_rate: 100, is_active: true };
    const l2 = { id: 'l2', labour_code: 'LBR-1002', full_name: 'Suresh', job_role: 'Feeder', mobile: '9000000002', wage_type: 'daily', wage_rate: 500, overtime_hourly_rate: 0, is_active: true };

    const attendance = [
      { id: 'a1', labourer_id: 'l1', attendance_date: '2026-12-22', status: 'present', overtime_hours: 1, calculated_base_wage: 600, calculated_overtime_pay: 100 },
      { id: 'a3', labourer_id: 'l1', attendance_date: '2026-12-21', status: 'paid_leave', overtime_hours: 0, calculated_base_wage: 600, calculated_overtime_pay: 0 },
      { id: 'a4', labourer_id: 'l1', attendance_date: '2026-12-20', status: 'unpaid_leave', overtime_hours: 0, calculated_base_wage: 0, calculated_overtime_pay: 0 },
      { id: 'a2', labourer_id: 'l2', attendance_date: '2026-12-22', status: 'absent', overtime_hours: 0, calculated_base_wage: 0, calculated_overtime_pay: 0 },
    ];
    const adjustments = [
      { id: 'j1', labourer_id: 'l1', adjustment_date: '2026-12-22', period_month: '2026-12', adjustment_type: 'advance', amount: 200, reason: 'Festival advance' },
      { id: 'j2', labourer_id: 'l1', adjustment_date: '2026-12-22', period_month: '2026-12', adjustment_type: 'deduction', amount: 50, reason: 'Late damage' },
    ];
    const payments = [
      { id: 'p1', receipt_number: 'LBR-PAY-202612-1001', labourer_id: 'l1', payment_date: '2026-12-22', period_month: '2026-12', amount: 300, payment_method: 'cash', is_reversed: false },
    ];

    const s1 = computeLabourPayrollSummary(l1, { attendance, adjustments, payments, periodMonth: '2026-12' });
    expect(s1.paidLeaveDays).toBe(1);
    expect(s1.unpaidLeaveDays).toBe(1);
    expect(s1.effectivePaidDays).toBe(2);
    expect(s1.grossEarned).toBe(1300); // 700 + 600 (paid leave) + 0 (unpaid leave)
    expect(s1.netPayable).toBe(1050); // 1300 - 200 - 50
    expect(s1.pendingBalance).toBe(750); // 1050 - 300
    expect(s1.paymentStatus).toBe('partially_paid');

    const dash = computeLabourDashboardSummary([l1, l2], attendance, adjustments, payments, '2026-12-22');
    expect(dash.kpis.totalActiveLabourers).toBe(2);
    expect(dash.kpis.presentToday).toBe(1);
    expect(dash.kpis.absentToday).toBe(1);
    expect(dash.kpis.todayLabourCost).toBe(700);
    expect(dash.kpis.currentMonthSalaryPayable).toBe(1050);
    expect(dash.kpis.totalAdvances).toBe(200);
    expect(dash.kpis.pendingSalaryPayments).toBe(750);

    for (const rptType of ['daily_attendance', 'monthly_salary', 'payment_history', 'outstanding_salary', 'advance_report']) {
      const rpt = buildLabourReportData(rptType, { labourers: [l1, l2], attendance, adjustments, payments, targetDate: '2026-12-22', periodMonth: '2026-12' });
      expect(rpt.headers.length).toBeGreaterThan(3);
    }

    const csv = exportLabourRowsToCsv('test-labour.csv', ['Code', 'Name'], [['LBR-1001', 'Ramesh']]);
    expect(csv.csvContent).toContain('LBR-1001,Ramesh');
  });

  it('enforces admin-only RLS, least-privilege grants for authenticated & service_role, immutable financial guards, and clean search_path in Migration 021', async () => {
    const sqlPath = path.join(ROOT, 'supabase/migrations/021_labour_management_module.sql');
    expect(fs.existsSync(sqlPath)).toBe(true);
    const sql = fs.readFileSync(sqlPath, 'utf8');

    expect(sql).toContain("CHECK (status IN ('present', 'half_day', 'paid_leave', 'unpaid_leave', 'absent'))");
    expect(sql).toContain('CONSTRAINT uq_labour_attendance_labourer_date UNIQUE (labourer_id, attendance_date)');
    expect(sql).toContain('Reversed payment receipt "%" cannot be modified or un-reversed');

    // Exact least-privilege grants including service_role revocation
    expect(sql).toContain('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated, service_role;');
    expect(sql).toContain('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO authenticated;');
    expect(sql).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role;');
    expect(sql).toContain('REVOKE ALL ON TABLE public.labour_audit_log FROM PUBLIC, anon, authenticated, service_role;');
    expect(sql).toContain('GRANT SELECT ON TABLE public.labour_audit_log TO authenticated;');
    expect(sql).toContain('GRANT SELECT, INSERT ON TABLE public.labour_audit_log TO service_role;');
    expect(sql).toContain('REVOKE ALL ON SEQUENCE public.labour_code_seq FROM PUBLIC, anon, authenticated, service_role;');
    expect(sql).toContain('GRANT USAGE ON SEQUENCE public.labour_code_seq TO authenticated, service_role;');
    expect(sql).toContain('REVOKE ALL ON SEQUENCE public.labour_payment_receipt_seq FROM PUBLIC, anon, authenticated, service_role;');
    expect(sql).toContain('GRANT USAGE ON SEQUENCE public.labour_payment_receipt_seq TO authenticated, service_role;');

    // Immutable financial guards on labour_adjustments & labour_payments
    expect(sql).toContain("IF TG_TABLE_NAME = 'labour_adjustments' AND TG_OP = 'UPDATE' THEN");
    expect(sql).toContain('OR NEW.adjustment_type IS DISTINCT FROM OLD.adjustment_type');
    expect(sql).toContain('OR NEW.period_month IS DISTINCT FROM OLD.period_month');
    expect(sql).toContain('OR NEW.reference_number IS DISTINCT FROM OLD.reference_number');
    expect(sql).toContain('NEW.reversed_by_payment_id IS DISTINCT FROM OLD.reversed_by_payment_id');

    // Timezone-safe DATE::TIMESTAMP proration and JSONB profile-delete guard
    expect(sql).toContain("DATE_TRUNC('month', NEW.attendance_date::TIMESTAMP)");
    expect(sql).not.toContain('attendance_date::TIMESTAMPTZ');
    expect(sql).toContain("(to_jsonb(NEW) - 'recorded_by' - 'updated_at') = (to_jsonb(OLD) - 'recorded_by' - 'updated_at')");

    expect(sql).toContain('CREATE POLICY "Admin view labour_audit_log"');
    expect(sql).toContain('SET search_path = pg_catalog, public, pg_temp');

    // Frontend route, navigation, i18n, and receipt PDF utility integration checks
    const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');
    const layoutSrc = fs.readFileSync(path.join(ROOT, 'src/layouts/AdminLayout.jsx'), 'utf8');
    const titleSrc = fs.readFileSync(path.join(ROOT, 'src/components/common/RouteTitleManager.jsx'), 'utf8');
    const pageSrc = fs.readFileSync(path.join(ROOT, 'src/pages/admin/AdminLabourPage.jsx'), 'utf8');
    const svcSrc = fs.readFileSync(path.join(ROOT, 'src/services/labourService.js'), 'utf8');

    expect(appSrc).toContain('AdminLabourPage');
    expect(appSrc).toContain('<Route path="labour" element={<AdminLabourPage />} />');
    expect(layoutSrc).toContain("to: '/admin/labour'");
    expect(layoutSrc).toContain("t('admin.labourManagement')");
    expect(titleSrc).toContain("'/admin/labour'");
    expect(pageSrc).toContain('useLanguage');
    expect(pageSrc).not.toContain('019_labour_management_module.sql');
    expect(svcSrc).toContain('../utils/invoicePdf');

    const pdf = await buildLabourPaymentReceiptPdfBlob(
      {
        id: 'pay-1',
        receipt_number: 'LBR-PAY-202612-1001',
        payment_date: '2026-12-22',
        period_month: '2026-12',
        labourer_name_snapshot: 'Ramesh',
        payment_method: 'upi',
        reference_number: 'UTR-LAB-01',
        amount: 750,
        is_reversed: false,
        remarks: 'Monthly settlement',
      },
      { labour_code: 'LBR-1001', job_role: 'Milker', mobile: '9000000001' },
      { business_name: 'Aminamma Gari Dairy' }
    );
    expect(pdf.filename).toBe('LBR-PAY-202612-1001.pdf');
    expect(pdf.mimeType).toBe('application/pdf');
    expect(pdf.size).toBeGreaterThan(500);
    expect(String.fromCharCode(...pdf.bytes.slice(0, 5))).toBe('%PDF-');
  });

  it('validates labourer, attendance, adjustment, payment, and reversal inputs before hitting Supabase', async () => {
    await expect(
      labourService.saveLabourer({ full_name: '', mobile: '9999999999', job_role: 'Milker' })
    ).rejects.toThrow(/required/i);

    await expect(
      labourService.saveLabourer({ full_name: 'Ravi', mobile: '9999999999', job_role: 'Milker', wage_rate: -10 })
    ).rejects.toThrow(/cannot be negative/i);

    await expect(
      labourService.upsertDailyAttendanceEntries([])
    ).rejects.toThrow(/No attendance entries/i);

    await expect(
      labourService.upsertDailyAttendanceEntries([{ labourer_id: 'l1', status: 'invalid', overtime_hours: 0 }])
    ).rejects.toThrow(/Invalid attendance status/i);

    await expect(
      labourService.upsertDailyAttendanceEntries([{ labourer_id: 'l1', status: 'present', overtime_hours: 30 }])
    ).rejects.toThrow(/between 0 and 24/i);

    await expect(
      labourService.upsertDailyAttendanceEntries([{ id: 'att-1', labourer_id: 'l1', status: 'present', overtime_hours: 0 }], null, '   ')
    ).rejects.toThrow(/edit reason is required/i);

    await expect(
      labourService.recordLabourAdjustment({ labourer_id: 'l1', adjustment_type: 'advance', amount: 100, reason: '  ' })
    ).rejects.toThrow(/required/i);

    await expect(
      labourService.recordLabourAdjustment({ labourer_id: 'l1', adjustment_type: 'advance', amount: 0, reason: 'Advance' })
    ).rejects.toThrow(/greater than zero/i);

    await expect(
      labourService.recordLabourPayment({ labourer_id: '', amount: 500 })
    ).rejects.toThrow(/Select a labourer/i);

    await expect(
      labourService.recordLabourPayment({ labourer_id: 'l1', amount: -5 })
    ).rejects.toThrow(/greater than zero/i);

    await expect(
      labourService.reverseLabourPayment('pay-1', '   ')
    ).rejects.toThrow(/reason is required/i);
  });

  it('wires complete English and Telugu translations across all seven Labour components and AdminLabourPage', async () => {
    const collectKeys = (obj, prefix = '') =>
      Object.entries(obj).flatMap(([k, v]) => {
        const key = prefix ? `${prefix}.${k}` : k;
        return v && typeof v === 'object' && !Array.isArray(v) ? collectKeys(v, key) : [key];
      });

    const enLabourKeys = collectKeys(en.labourModule, 'labourModule').sort();
    const teLabourKeys = collectKeys(te.labourModule, 'labourModule').sort();
    expect(enLabourKeys.length).toBeGreaterThan(80);
    expect(teLabourKeys).toEqual(enLabourKeys);
    expect(en.admin.labourManagement).toBeTruthy();
    expect(te.admin.labourManagement).toBeTruthy();

    const componentFiles = [
      'src/pages/admin/AdminLabourPage.jsx',
      'src/components/admin/labour/LabourDashboardTab.jsx',
      'src/components/admin/labour/LabourListTab.jsx',
      'src/components/admin/labour/LabourDetailPanel.jsx',
      'src/components/admin/labour/LabourAttendanceTab.jsx',
      'src/components/admin/labour/LabourSalaryTab.jsx',
      'src/components/admin/labour/LabourPaymentsTab.jsx',
      'src/components/admin/labour/LabourReportsTab.jsx',
    ];

    const keySet = new Set(enLabourKeys);
    for (const rel of componentFiles) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      expect(content, `${rel} missing t(...) translation calls`).toMatch(/(?:t\(|t\?\.\()\s*['"`]labourModule\./);
      expect(content, `${rel} must not use window.prompt`).not.toContain('window.prompt');

      const literalRefs = content.match(/['"]labourModule\.[A-Za-z0-9_.]+['"]/g) || [];
      for (const m of literalRefs) {
        const key = m.slice(1, -1);
        expect(keySet.has(key), `Missing translation key ${key} referenced in ${rel}`).toBe(true);
      }
    }

    // Passing Telugu labels into PDF generator still yields a valid ASCII-clean %PDF- receipt
    const tePdf = await buildLabourPaymentReceiptPdfBlob(
      {
        id: 'pay-te-1',
        receipt_number: 'LBR-PAY-202612-1002',
        payment_date: '2026-12-22',
        period_month: '2026-12',
        labourer_name_snapshot: 'Ramesh',
        payment_method: 'cash',
        amount: 500,
        is_reversed: false,
      },
      { labour_code: 'LBR-1001', job_role: 'Milker', mobile: '9000000001' },
      { business_name: 'Aminamma Gari Dairy' },
      te.labourModule.pdfReceipt
    );
    expect(tePdf.filename).toBe('LBR-PAY-202612-1002.pdf');
    expect(String.fromCharCode(...tePdf.bytes.slice(0, 5))).toBe('%PDF-');

    // Regression checks for responsive classes in narrow viewports (320px / 640px)
    const detailSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/labour/LabourDetailPanel.jsx'), 'utf8');
    const listSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/labour/LabourListTab.jsx'), 'utf8');
    const attSrc = fs.readFileSync(path.join(ROOT, 'src/components/admin/labour/LabourAttendanceTab.jsx'), 'utf8');
    expect(detailSrc).toContain('grid-cols-2 md:grid-cols-3 lg:grid-cols-6');
    expect(detailSrc.match(/min-w-0 rounded-3xl bg-white/g)?.length).toBe(2);
    expect(listSrc).toContain('flex flex-wrap items-center gap-2 w-full sm:w-auto');
    expect(attSrc).toContain('w-full min-w-0 sm:flex-1 sm:min-w-[220px]');
    expect(attSrc).not.toContain('className="flex-1 min-w-[240px]');

    // Service errors and report summaries localize cleanly with Telugu t() while keeping ASCII PDF metadata
    const makeT = (dict) => (key, fallback) => {
      const parts = key.split('.');
      let cur = dict;
      for (const p of parts) {
        if (cur && Object.prototype.hasOwnProperty.call(cur, p)) cur = cur[p];
        else { cur = undefined; break; }
      }
      return cur !== undefined ? cur : fallback || key;
    };
    const teT = makeT(te);

    await expect(
      labourService.saveLabourer({ full_name: '', mobile: '9999999999', job_role: 'Milker' }, null, teT)
    ).rejects.toMatchObject({
      message: te.labourModule.errors.labourerFieldsRequired,
      translationKey: 'labourModule.errors.labourerFieldsRequired',
    });

    await expect(
      labourService.reverseLabourPayment('pay-1', ' ', teT)
    ).rejects.toMatchObject({
      message: te.labourModule.errors.reversalReasonRequired,
      translationKey: 'labourModule.errors.reversalReasonRequired',
    });

    const teReport = buildLabourReportData('monthly_salary', {
      labourers: [{ id: 'l1', labour_code: 'LBR-1001', full_name: 'Ramesh', job_role: 'Milker', wage_type: 'daily', wage_rate: 500, overtime_hourly_rate: 0 }],
      attendance: [],
      adjustments: [],
      payments: [],
      periodMonth: '2026-12',
      t: teT,
    });
    expect(teReport.title).toContain(te.labourModule.reports.types.monthly_salary);
    expect(teReport.totalsSummary[0]).toContain(te.labourModule.reports.summary.monthLabel);
    expect(teReport.exportTitle).toBe('Monthly Labour Salary Report (2026-12)');
    expect(teReport.exportTotalsSummary[0]).toBe('Month: 2026-12 | Labourers: 1');
    expect(teReport.headers).toContain('Gross (Rs)');

    // Ensure all translation keys referenced in service & helpers exist in both EN and TE
    for (const extraRel of ['src/services/labourService.js', 'src/utils/labourHelpers.js']) {
      const extraSrc = fs.readFileSync(path.join(ROOT, extraRel), 'utf8');
      const extraRefs = extraSrc.match(/['"]labourModule\.[A-Za-z0-9_.]+['"]/g) || [];
      for (const m of extraRefs) {
        const key = m.slice(1, -1);
        expect(keySet.has(key), `Missing key ${key} in ${extraRel}`).toBe(true);
      }
    }
  });
});

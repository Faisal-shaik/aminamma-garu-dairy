import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { isValidUuid } from '../../../supabase/functions/_shared/auth';

const ROOT = path.resolve(__dirname, '../../../');
const mig015 = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/015_account_deletion.sql'),
  'utf8'
);
const deleteFn = fs.readFileSync(
  path.join(ROOT, 'supabase/functions/delete-account/index.ts'),
  'utf8'
);
const financeSvc = fs.readFileSync(
  path.join(ROOT, 'src/services/financeService.js'),
  'utf8'
);
const customerPage = fs.readFileSync(
  path.join(ROOT, 'src/pages/customer/CustomerAccountPage.jsx'),
  'utf8'
);
const adminCustPage = fs.readFileSync(
  path.join(ROOT, 'src/pages/admin/AdminCustomersPage.jsx'),
  'utf8'
);
const authCtx = fs.readFileSync(
  path.join(ROOT, 'src/context/AuthContext.jsx'),
  'utf8'
);

describe('Migration 015: Account Deletion & Personal Data Erasure', () => {
  it('defines delete_customer_account with empty search_path, postgres owner, and service_role-only EXECUTE', () => {
    expect(mig015).toContain('CREATE OR REPLACE FUNCTION public.delete_customer_account(');
    expect(mig015).toContain('SECURITY DEFINER');
    expect(mig015).toContain("SET search_path = ''");
    expect(mig015).toMatch(
      /ALTER\s+FUNCTION\s+public\.delete_customer_account\([^)]+\)\s*OWNER\s+TO\s+postgres;/i
    );
    expect(mig015).toMatch(
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.delete_customer_account\([^)]+\)\s*FROM\s+PUBLIC,\s*anon,\s*authenticated;/i
    );
    expect(mig015).toMatch(
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.delete_customer_account\([^)]+\)\s*TO\s+service_role;/i
    );
  });

  it('protects admin accounts, inactive self-delete callers, and already-deleted rows', () => {
    expect(mig015).toContain('Administrator accounts cannot be deleted.');
    expect(mig015).toContain('This account has already been deleted.');
    expect(mig015).toContain('Inactive accounts cannot perform self-service deletion.');
  });

  it('blocks deletion on unpaid dues or active orders/deliveries, otherwise erases PII or hard-deletes', () => {
    expect(mig015).toContain('Cannot delete account: outstanding balance of Rs.');
    expect(mig015).toContain('Cannot delete account: unpaid invoices exist');
    expect(mig015).toContain('Cannot delete account: unpaid delivered orders');
    expect(mig015).toContain('Cannot delete account: unbilled delivered subscription deliveries exist');
    expect(mig015).toContain('Cannot delete account while active orders are pending');
    expect(mig015).toContain('Cannot delete account while deliveries are packed or out for delivery');
    expect(mig015).toContain('GREATEST(v_sub.start_date, COALESCE(v_sub.end_date, v_ist_today))');
    expect(mig015).toContain('scheduled_cancel_date = NULL');
    expect(mig015).toContain("WHERE cl.entry_type = 'order_charge'");

    // History check covers all 5 accounting/business tables
    expect(mig015).toContain('FROM public.invoices');
    expect(mig015).toContain('FROM public.payments');
    expect(mig015).toContain('FROM public.customer_ledger');
    expect(mig015).toContain('FROM public.orders');
    expect(mig015).toContain('FROM public.subscriptions');

    // Anonymized path erases personal fields + unlinks auth user
    expect(mig015).toContain("full_name = 'Deleted Customer'");
    expect(mig015).toContain("mobile = 'DELETED'");
    expect(mig015).toContain('user_id = NULL');
    expect(mig015).toContain('is_active = FALSE');

    // Clean account path hard-deletes profile
    expect(mig015).toContain('DELETE FROM public.profiles');
  });
});

describe('Edge Function delete-account & Shared Auth Validation', () => {
  it('validates UUID format strictly via isValidUuid', () => {
    expect(isValidUuid('cd6be919-6193-42dc-a1ec-4185e54d2de2')).toBe(true);
    expect(isValidUuid('7F112413-2C78-4A44-AF91-44BAA8F18AD3')).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);
    expect(isValidUuid('')).toBe(false);
    expect(isValidUuid(null)).toBe(false);
  });

  it('enforces CORS, POST-only, active caller JWT, admin check for non-self targets, and auth user cleanup', () => {
    expect(deleteFn).toContain("Deno.env.get('ALLOWED_ORIGINS')");
    expect(deleteFn).toContain('status: 405');
    expect(deleteFn).toContain('adminClient.auth.getUser(jwt)');
    expect(deleteFn).toContain('Forbidden: active user account required');
    expect(deleteFn).toContain('Forbidden: admin privileges required to delete another account');
    expect(deleteFn).toContain("adminClient.rpc('delete_customer_account'");
    expect(deleteFn).toContain('adminClient.auth.admin.deleteUser(');
    expect(deleteFn).not.toContain('rpcErr.stack');
  });
});

describe('Frontend Account Deletion Service & UI', () => {
  it('wires deleteCustomerAccount in financeService, CustomerAccountPage, and AdminCustomersPage', () => {
    expect(financeSvc).toContain('export async function deleteCustomerAccount(');
    expect(financeSvc).toContain("sb.functions.invoke('delete-account'");
    expect(financeSvc).toContain('Authorization: `Bearer ${sessionData.session.access_token}`');

    expect(authCtx).toContain("scope: 'local'");
    expect(authCtx).toContain('finally {');

    expect(customerPage).toContain('deleteCustomerAccount');
    expect(customerPage).toContain('Delete My Account');
    expect(customerPage).toContain("profile?.roles?.name !== 'admin'");
    expect(customerPage).toContain("deleteConfirmText.trim().toUpperCase() !== 'DELETE'");
    expect(customerPage).toContain('await signOut()');

    expect(adminCustPage).toContain('deleteCustomerAccount');
    expect(adminCustPage).toContain('Delete Customer Account?');
    expect(adminCustPage).toContain('isDeletedCustomer');
  });
});

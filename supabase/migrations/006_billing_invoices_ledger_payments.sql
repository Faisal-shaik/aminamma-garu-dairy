-- ============================================================================
-- Migration 006: Billing, Invoices, Invoice Items, Payments & Customer Ledger
-- Aminamma Garu Dairy
-- ============================================================================

-- 20. Invoices table (immutable once finalized; corrections use adjustments/credit notes)
CREATE TABLE IF NOT EXISTS public.invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number TEXT NOT NULL UNIQUE DEFAULT ('INV-' || TO_CHAR(NOW(), 'YYYYMM') || '-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 5))),
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  billing_period_start DATE NOT NULL,
  billing_period_end DATE NOT NULL,
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('daily', 'weekly', 'monthly', 'custom')),
  previous_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  delivery_charges NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  adjustments NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  current_bill_total NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  total_payable NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  outstanding_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  status TEXT NOT NULL DEFAULT 'finalized' CHECK (status IN ('draft', 'finalized', 'partially_paid', 'paid', 'voided')),
  is_immutable BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  generated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  finalized_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_customer ON public.invoices(customer_id, billing_period_end DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON public.invoices(status);

CREATE TRIGGER trg_invoices_updated_at
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Prevent tampering with immutable invoice core fields after finalization
CREATE OR REPLACE FUNCTION public.protect_finalized_invoice()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.is_immutable = TRUE AND OLD.status IN ('finalized', 'partially_paid', 'paid') THEN
    IF NEW.subtotal IS DISTINCT FROM OLD.subtotal
       OR NEW.current_bill_total IS DISTINCT FROM OLD.current_bill_total
       OR NEW.previous_balance IS DISTINCT FROM OLD.previous_balance
       OR NEW.billing_period_start IS DISTINCT FROM OLD.billing_period_start
       OR NEW.billing_period_end IS DISTINCT FROM OLD.billing_period_end
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id THEN
      RAISE EXCEPTION 'Finalized invoices are immutable. Create an adjustment or credit note instead.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_finalized_invoice ON public.invoices;
CREATE TRIGGER trg_protect_finalized_invoice
  BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.protect_finalized_invoice();

-- 21. Invoice Items table
CREATE TABLE IF NOT EXISTS public.invoice_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  item_date DATE,
  source_type TEXT NOT NULL CHECK (source_type IN ('subscription_delivery', 'order', 'delivery_charge', 'adjustment')),
  source_id UUID,
  description TEXT NOT NULL,
  milk_type TEXT,
  quantity NUMERIC(10, 3) NOT NULL DEFAULT 1,
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  line_total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoice_items_invoice ON public.invoice_items(invoice_id);

-- 22. Payments table
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_number TEXT NOT NULL UNIQUE DEFAULT ('RCP-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 5))),
  idempotency_key TEXT UNIQUE,
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'upi', 'bank_transfer', 'other')),
  reference_number TEXT,
  notes TEXT,
  recorded_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_customer ON public.payments(customer_id, payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON public.payments(invoice_id);

CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 23. Customer Ledger table (every financial charge, payment, adjustment is an immutable entry)
CREATE TABLE IF NOT EXISTS public.customer_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('invoice_charge', 'order_charge', 'payment', 'adjustment', 'opening_balance')),
  reference_type TEXT NOT NULL,
  reference_id UUID,
  description TEXT NOT NULL,
  debit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (debit_amount >= 0),
  credit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (credit_amount >= 0),
  balance_after NUMERIC(12, 2) NOT NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customer_ledger_customer ON public.customer_ledger(customer_id, created_at DESC);

-- Helper: Get latest customer outstanding balance from ledger (enforces ownership/admin check)
CREATE OR REPLACE FUNCTION public.get_customer_balance(p_customer_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance NUMERIC(12, 2);
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() AND p_customer_id <> public.current_profile_id() THEN
    RAISE EXCEPTION 'Unauthorized: cannot access another customer balance';
  END IF;

  SELECT COALESCE(
    (
      SELECT balance_after
      FROM public.customer_ledger
      WHERE customer_id = p_customer_id
      ORDER BY created_at DESC, id DESC
      LIMIT 1
    ),
    0.00
  ) INTO v_balance;

  RETURN v_balance;
END;
$$;

-- Server-side RPC: Generate invoice strictly from ACTUAL DELIVERED subscription deliveries & delivered unpaid orders
-- Skipped and cancelled deliveries are NEVER billed!
CREATE OR REPLACE FUNCTION public.generate_customer_invoice(
  p_customer_id UUID,
  p_period_start DATE,
  p_period_end DATE,
  p_billing_cycle TEXT DEFAULT 'monthly',
  p_delivery_charges NUMERIC DEFAULT 0.00,
  p_adjustments NUMERIC DEFAULT 0.00,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_invoice_id UUID;
  v_invoice_number TEXT;
  v_prev_balance NUMERIC(12, 2);
  v_subtotal NUMERIC(12, 2) := 0.00;
  v_current_total NUMERIC(12, 2) := 0.00;
  v_total_payable NUMERIC(12, 2) := 0.00;
  v_sub_del RECORD;
  v_ord RECORD;
  v_item_count INTEGER := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_period_end < p_period_start THEN
    RAISE EXCEPTION 'Billing end date must be on or after start date';
  END IF;

  v_prev_balance := public.get_customer_balance(p_customer_id);

  INSERT INTO public.invoices (
    customer_id, billing_period_start, billing_period_end, billing_cycle,
    previous_balance, delivery_charges, adjustments, status, is_immutable, notes, generated_by
  ) VALUES (
    p_customer_id, p_period_start, p_period_end, COALESCE(p_billing_cycle, 'monthly'),
    v_prev_balance, COALESCE(p_delivery_charges, 0), COALESCE(p_adjustments, 0),
    'draft', FALSE, p_notes, public.current_profile_id()
  )
  RETURNING id, invoice_number INTO v_invoice_id, v_invoice_number;

  -- 1. Add ONLY delivered and unbilled subscription deliveries in period
  FOR v_sub_del IN
    SELECT sd.*
    FROM public.subscription_deliveries sd
    WHERE sd.customer_id = p_customer_id
      AND sd.delivery_date BETWEEN p_period_start AND p_period_end
      AND sd.status = 'delivered'
      AND sd.billed_invoice_id IS NULL
    ORDER BY sd.delivery_date ASC, sd.shift ASC
    FOR UPDATE
  LOOP
    INSERT INTO public.invoice_items (
      invoice_id, item_date, source_type, source_id, description, milk_type,
      quantity, unit_price, line_total
    ) VALUES (
      v_invoice_id,
      v_sub_del.delivery_date,
      'subscription_delivery',
      v_sub_del.id,
      INITCAP(v_sub_del.milk_type) || ' Milk (' || INITCAP(v_sub_del.shift) || ' Subscription)',
      v_sub_del.milk_type,
      v_sub_del.quantity,
      v_sub_del.unit_price,
      v_sub_del.line_amount
    );

    UPDATE public.subscription_deliveries
    SET billed_invoice_id = v_invoice_id
    WHERE id = v_sub_del.id;

    v_subtotal := v_subtotal + v_sub_del.line_amount;
    v_item_count := v_item_count + 1;
  END LOOP;

  -- 2. Add delivered one-time orders in period not yet invoiced, not yet debited to ledger, and unpaid
  FOR v_ord IN
    SELECT o.*
    FROM public.orders o
    WHERE o.customer_id = p_customer_id
      AND o.preferred_delivery_date BETWEEN p_period_start AND p_period_end
      AND o.order_status = 'delivered'
      AND o.payment_status <> 'paid'
      AND NOT EXISTS (
        SELECT 1 FROM public.invoice_items ii
        WHERE ii.source_type = 'order' AND ii.source_id = o.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.customer_ledger cl
        WHERE cl.entry_type = 'order_charge' AND cl.reference_id = o.id
      )
    FOR UPDATE
  LOOP
    INSERT INTO public.invoice_items (
      invoice_id, item_date, source_type, source_id, description,
      quantity, unit_price, line_total
    ) VALUES (
      v_invoice_id,
      v_ord.preferred_delivery_date,
      'order',
      v_ord.id,
      'One-time Order ' || v_ord.order_number,
      1,
      v_ord.total_amount,
      v_ord.total_amount
    );

    v_subtotal := v_subtotal + v_ord.total_amount;
    v_item_count := v_item_count + 1;
  END LOOP;

  IF v_item_count = 0 AND COALESCE(p_delivery_charges, 0) = 0 AND COALESCE(p_adjustments, 0) = 0 THEN
    DELETE FROM public.invoices WHERE id = v_invoice_id;
    RAISE EXCEPTION 'No unbilled delivered items found for this customer in the selected period';
  END IF;

  IF COALESCE(p_delivery_charges, 0) > 0 THEN
    INSERT INTO public.invoice_items (
      invoice_id, item_date, source_type, description, quantity, unit_price, line_total
    ) VALUES (
      v_invoice_id, p_period_end, 'delivery_charge', 'Delivery Charges', 1, p_delivery_charges, p_delivery_charges
    );
  END IF;

  IF COALESCE(p_adjustments, 0) <> 0 THEN
    INSERT INTO public.invoice_items (
      invoice_id, item_date, source_type, description, quantity, unit_price, line_total
    ) VALUES (
      v_invoice_id, p_period_end, 'adjustment', COALESCE(p_notes, 'Billing Adjustment'), 1, p_adjustments, p_adjustments
    );
  END IF;

  v_current_total := v_subtotal + COALESCE(p_delivery_charges, 0) + COALESCE(p_adjustments, 0);
  v_total_payable := v_prev_balance + v_current_total;

  UPDATE public.invoices
  SET subtotal = v_subtotal,
      current_bill_total = v_current_total,
      total_payable = v_total_payable,
      outstanding_balance = v_total_payable,
      status = 'finalized',
      is_immutable = TRUE,
      finalized_at = NOW()
  WHERE id = v_invoice_id;

  -- Record charge in customer ledger
  INSERT INTO public.customer_ledger (
    customer_id, entry_date, entry_type, reference_type, reference_id,
    description, debit_amount, credit_amount, balance_after, created_by
  ) VALUES (
    p_customer_id,
    CURRENT_DATE,
    'invoice_charge',
    'invoices',
    v_invoice_id,
    'Invoice ' || v_invoice_number || ' (' || p_period_start || ' to ' || p_period_end || ')',
    GREATEST(v_current_total, 0),
    CASE WHEN v_current_total < 0 THEN ABS(v_current_total) ELSE 0 END,
    v_total_payable,
    public.current_profile_id()
  );

  INSERT INTO public.audit_logs (
    actor_profile_id, action, entity_type, entity_id, new_values
  ) VALUES (
    public.current_profile_id(),
    'invoice_generated',
    'invoices',
    v_invoice_id,
    jsonb_build_object('invoice_number', v_invoice_number, 'current_bill_total', v_current_total, 'total_payable', v_total_payable)
  );

  RETURN jsonb_build_object(
    'invoice_id', v_invoice_id,
    'invoice_number', v_invoice_number,
    'items_billed', v_item_count,
    'current_bill_total', v_current_total,
    'total_payable', v_total_payable
  );
END;
$$;

-- Server-side RPC: Record payment, update invoice/order status, and write ledger credit entry
CREATE OR REPLACE FUNCTION public.record_customer_payment(
  p_customer_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_payment_date DATE DEFAULT CURRENT_DATE,
  p_invoice_id UUID DEFAULT NULL,
  p_order_id UUID DEFAULT NULL,
  p_reference_number TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing RECORD;
  v_payment_id UUID;
  v_receipt_number TEXT;
  v_prev_balance NUMERIC(12, 2);
  v_new_balance NUMERIC(12, 2);
  v_inv RECORD;
  v_ord RECORD;
  v_new_paid NUMERIC(12, 2);
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  IF p_idempotency_key IS NOT NULL AND LENGTH(TRIM(p_idempotency_key)) > 0 THEN
    SELECT id, receipt_number INTO v_existing
    FROM public.payments WHERE idempotency_key = p_idempotency_key LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', v_existing.id, 'receipt_number', v_existing.receipt_number, 'duplicate', TRUE);
    END IF;
  END IF;

  INSERT INTO public.payments (
    idempotency_key, customer_id, invoice_id, order_id, payment_date,
    amount, payment_method, reference_number, notes, recorded_by
  ) VALUES (
    NULLIF(TRIM(p_idempotency_key), ''),
    p_customer_id,
    p_invoice_id,
    p_order_id,
    COALESCE(p_payment_date, CURRENT_DATE),
    p_amount,
    p_payment_method,
    NULLIF(TRIM(p_reference_number), ''),
    NULLIF(TRIM(p_notes), ''),
    public.current_profile_id()
  )
  RETURNING id, receipt_number INTO v_payment_id, v_receipt_number;

  v_prev_balance := public.get_customer_balance(p_customer_id);

  -- If paying an unbilled one-time order directly, ensure order_charge debit exists first so ledger stays balanced
  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_ord FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF FOUND THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.invoice_items WHERE source_type = 'order' AND source_id = p_order_id
      ) AND NOT EXISTS (
        SELECT 1 FROM public.customer_ledger WHERE entry_type = 'order_charge' AND reference_id = p_order_id
      ) THEN
        v_prev_balance := v_prev_balance + v_ord.total_amount;
        INSERT INTO public.customer_ledger (
          customer_id, entry_date, entry_type, reference_type, reference_id,
          description, debit_amount, credit_amount, balance_after, created_by
        ) VALUES (
          p_customer_id,
          v_ord.preferred_delivery_date,
          'order_charge',
          'orders',
          p_order_id,
          'Order ' || v_ord.order_number,
          v_ord.total_amount,
          0.00,
          v_prev_balance,
          public.current_profile_id()
        );
      END IF;
    END IF;
  END IF;

  v_new_balance := v_prev_balance - p_amount;

  INSERT INTO public.customer_ledger (
    customer_id, entry_date, entry_type, reference_type, reference_id,
    description, debit_amount, credit_amount, balance_after, created_by
  ) VALUES (
    p_customer_id,
    COALESCE(p_payment_date, CURRENT_DATE),
    'payment',
    'payments',
    v_payment_id,
    'Payment ' || v_receipt_number || ' via ' || UPPER(p_payment_method),
    0.00,
    p_amount,
    v_new_balance,
    public.current_profile_id()
  );

  -- Update invoice paid amounts if linked
  IF p_invoice_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
    IF FOUND THEN
      v_new_paid := v_inv.amount_paid + p_amount;
      UPDATE public.invoices
      SET amount_paid = v_new_paid,
          outstanding_balance = GREATEST(0, v_inv.total_payable - v_new_paid),
          status = CASE
            WHEN v_new_paid >= v_inv.total_payable THEN 'paid'
            WHEN v_new_paid > 0 THEN 'partially_paid'
            ELSE status
          END
      WHERE id = p_invoice_id;
    END IF;
  END IF;

  -- Update order payment status if linked
  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_ord FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF FOUND THEN
      UPDATE public.orders
      SET payment_status = CASE
        WHEN p_amount >= v_ord.total_amount THEN 'paid'
        ELSE 'partially_paid'
      END
      WHERE id = p_order_id;
    END IF;
  END IF;

  INSERT INTO public.audit_logs (
    actor_profile_id, action, entity_type, entity_id, new_values
  ) VALUES (
    public.current_profile_id(),
    'payment_recorded',
    'payments',
    v_payment_id,
    jsonb_build_object('receipt_number', v_receipt_number, 'amount', p_amount, 'method', p_payment_method)
  );

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'receipt_number', v_receipt_number,
    'balance_after', v_new_balance,
    'duplicate', FALSE
  );
END;
$$;

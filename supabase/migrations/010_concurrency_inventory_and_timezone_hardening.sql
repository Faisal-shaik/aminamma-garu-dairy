-- ============================================================================
-- Migration 010: Billing/Payment Concurrency, Inventory Adjustment Hardening,
--                and Asia/Kolkata (IST) Date Consistency
-- Aminamma Garu Dairy
-- Strictly additive migration preserving migrations 001-009.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Asia/Kolkata (IST) Business Date Helper
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_ist_date()
RETURNS DATE
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
$$;

REVOKE ALL ON FUNCTION public.current_ist_date() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_ist_date() TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Harden record_inventory_adjustment():
--    * Lock target product row FOR UPDATE before modifying stock
--    * Reject ambiguous adjustments when product_id is NULL and >1 product matches
--    * Reject adjustments when no matching product exists
--    * Remove silent GREATEST(0, ...) stock clamping; reject negative stock results
--    * Use Asia/Kolkata business date default
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_inventory_adjustment(
  p_milk_type TEXT,
  p_product_id UUID,
  p_movement_type TEXT,
  p_quantity_change NUMERIC,
  p_shift TEXT,
  p_movement_date DATE,
  p_notes TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_movement_id UUID;
  v_product RECORD;
  v_match_count INTEGER := 0;
  v_effective_date DATE := COALESCE(p_movement_date, public.current_ist_date());
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_movement_type NOT IN ('wastage', 'adjustment') THEN
    RAISE EXCEPTION 'Invalid adjustment type';
  END IF;

  IF p_quantity_change IS NULL OR p_quantity_change = 0 THEN
    RAISE EXCEPTION 'Quantity change must be non-zero';
  END IF;

  IF p_movement_type = 'wastage' AND p_quantity_change > 0 THEN
    RAISE EXCEPTION 'Wastage quantity change must be negative';
  END IF;

  IF p_product_id IS NOT NULL THEN
    SELECT * INTO v_product
    FROM public.products
    WHERE id = p_product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found';
    END IF;
  ELSE
    IF p_milk_type NOT IN ('buffalo', 'cow', 'other') THEN
      RAISE EXCEPTION 'Invalid milk type';
    END IF;

    SELECT COUNT(*) INTO v_match_count
    FROM public.products
    WHERE milk_type = p_milk_type
      AND (p_milk_type = 'other' OR unit_type = 'litre');

    IF v_match_count = 0 THEN
      RAISE EXCEPTION 'No matching product found for milk type "%"; specify product_id', p_milk_type;
    ELSIF v_match_count > 1 THEN
      RAISE EXCEPTION 'Ambiguous adjustment: multiple "%" products exist; specify product_id', p_milk_type;
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE milk_type = p_milk_type
      AND (p_milk_type = 'other' OR unit_type = 'litre')
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF (v_product.available_stock + p_quantity_change) < 0 THEN
    RAISE EXCEPTION 'Insufficient stock for "%": available %, requested change %',
      v_product.name, v_product.available_stock, p_quantity_change;
  END IF;

  INSERT INTO public.inventory_movements (
    movement_date, shift, milk_type, product_id, movement_type,
    quantity_change, reference_type, notes, created_by
  ) VALUES (
    v_effective_date,
    COALESCE(p_shift, 'all'),
    v_product.milk_type,
    v_product.id,
    p_movement_type,
    p_quantity_change,
    'manual_adjustment',
    p_notes,
    public.current_profile_id()
  )
  RETURNING id INTO v_movement_id;

  UPDATE public.products
  SET available_stock = available_stock + p_quantity_change
  WHERE id = v_product.id;

  RETURN v_movement_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_inventory_adjustment(
  TEXT, UUID, TEXT, NUMERIC, TEXT, DATE, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_inventory_adjustment(
  TEXT, UUID, TEXT, NUMERIC, TEXT, DATE, TEXT
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. Harden generate_customer_invoice() with customer-level FOR UPDATE lock
--    and IST ledger date:
--    Lock order: profiles (p_customer_id) -> invoices -> subscription_deliveries -> orders
-- ----------------------------------------------------------------------------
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
  v_ist_today DATE := public.current_ist_date();
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_period_end < p_period_start THEN
    RAISE EXCEPTION 'Billing end date must be on or after start date';
  END IF;

  -- Serialize all concurrent billing & payment balance mutations per customer
  PERFORM 1 FROM public.profiles WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer profile not found';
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
    ORDER BY o.created_at ASC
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
      outstanding_balance = GREATEST(0, v_current_total),
      status = CASE WHEN v_current_total <= 0 THEN 'paid' ELSE 'finalized' END,
      is_immutable = TRUE,
      finalized_at = NOW()
  WHERE id = v_invoice_id;

  INSERT INTO public.customer_ledger (
    customer_id, entry_date, entry_type, reference_type, reference_id,
    description, debit_amount, credit_amount, balance_after, created_by
  ) VALUES (
    p_customer_id,
    v_ist_today,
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

REVOKE ALL ON FUNCTION public.generate_customer_invoice(
  UUID, DATE, DATE, TEXT, NUMERIC, NUMERIC, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_customer_invoice(
  UUID, DATE, DATE, TEXT, NUMERIC, NUMERIC, TEXT
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Harden record_customer_payment() with customer-level FOR UPDATE lock
--    and IST default date:
--    Lock order: profiles (p_customer_id) -> invoices -> orders -> payments -> customer_ledger
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_customer_payment(
  p_customer_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_payment_date DATE DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE,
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
  v_remaining NUMERIC(12, 2);
  v_apply NUMERIC(12, 2);
  v_new_paid NUMERIC(12, 2);
  v_total_order_paid NUMERIC(12, 2);
  v_eff_payment_date DATE := COALESCE(p_payment_date, public.current_ist_date());
  v_clean_idem TEXT := NULLIF(TRIM(p_idempotency_key), '');
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  -- Fast-path idempotency check
  IF v_clean_idem IS NOT NULL THEN
    SELECT id, receipt_number INTO v_existing
    FROM public.payments WHERE idempotency_key = v_clean_idem LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', v_existing.id, 'receipt_number', v_existing.receipt_number, 'duplicate', TRUE);
    END IF;
  END IF;

  -- Serialize all concurrent billing & payment balance mutations per customer
  PERFORM 1 FROM public.profiles WHERE id = p_customer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer profile not found';
  END IF;

  -- Re-check idempotency after acquiring customer lock
  IF v_clean_idem IS NOT NULL THEN
    SELECT id, receipt_number INTO v_existing
    FROM public.payments WHERE idempotency_key = v_clean_idem LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', v_existing.id, 'receipt_number', v_existing.receipt_number, 'duplicate', TRUE);
    END IF;
  END IF;

  IF p_invoice_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.invoices WHERE id = p_invoice_id FOR UPDATE;
    IF NOT FOUND OR v_inv.customer_id <> p_customer_id OR v_inv.status = 'voided' THEN
      RAISE EXCEPTION 'Invalid or voided invoice for this customer';
    END IF;
  END IF;

  IF p_order_id IS NOT NULL THEN
    SELECT * INTO v_ord FROM public.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND OR v_ord.customer_id IS DISTINCT FROM p_customer_id OR v_ord.order_status = 'cancelled' THEN
      RAISE EXCEPTION 'Invalid or cancelled order for this customer';
    END IF;
  END IF;

  INSERT INTO public.payments (
    idempotency_key, customer_id, invoice_id, order_id, payment_date,
    amount, payment_method, reference_number, notes, recorded_by
  ) VALUES (
    v_clean_idem,
    p_customer_id,
    p_invoice_id,
    p_order_id,
    v_eff_payment_date,
    p_amount,
    p_payment_method,
    NULLIF(TRIM(p_reference_number), ''),
    NULLIF(TRIM(p_notes), ''),
    public.current_profile_id()
  )
  RETURNING id, receipt_number INTO v_payment_id, v_receipt_number;

  v_prev_balance := public.get_customer_balance(p_customer_id);

  IF p_order_id IS NOT NULL AND v_ord.id IS NOT NULL THEN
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

  v_new_balance := v_prev_balance - p_amount;

  INSERT INTO public.customer_ledger (
    customer_id, entry_date, entry_type, reference_type, reference_id,
    description, debit_amount, credit_amount, balance_after, created_by
  ) VALUES (
    p_customer_id,
    v_eff_payment_date,
    'payment',
    'payments',
    v_payment_id,
    'Payment ' || v_receipt_number || ' via ' || UPPER(p_payment_method),
    0.00,
    p_amount,
    v_new_balance,
    public.current_profile_id()
  );

  PERFORM set_config('app.invoice_payment_context', 'record_customer_payment', TRUE);

  v_remaining := p_amount;

  IF p_invoice_id IS NOT NULL THEN
    SELECT * INTO v_inv FROM public.invoices
    WHERE id = p_invoice_id AND customer_id = p_customer_id AND status IN ('finalized', 'partially_paid')
    FOR UPDATE;
    IF FOUND AND v_inv.outstanding_balance > 0 THEN
      v_apply := LEAST(v_remaining, v_inv.outstanding_balance);
      v_new_paid := v_inv.amount_paid + v_apply;
      UPDATE public.invoices
      SET amount_paid = v_new_paid,
          outstanding_balance = GREATEST(0, current_bill_total - v_new_paid),
          status = CASE
            WHEN v_new_paid >= current_bill_total THEN 'paid'
            WHEN v_new_paid > 0 THEN 'partially_paid'
            ELSE status
          END
      WHERE id = v_inv.id;
      v_remaining := v_remaining - v_apply;
    END IF;
  END IF;

  IF v_remaining > 0 AND p_order_id IS NULL THEN
    FOR v_inv IN
      SELECT * FROM public.invoices
      WHERE customer_id = p_customer_id
        AND status IN ('finalized', 'partially_paid')
        AND outstanding_balance > 0
      ORDER BY billing_period_end ASC, created_at ASC
      FOR UPDATE
    LOOP
      EXIT WHEN v_remaining <= 0;
      v_apply := LEAST(v_remaining, v_inv.outstanding_balance);
      v_new_paid := v_inv.amount_paid + v_apply;
      UPDATE public.invoices
      SET amount_paid = v_new_paid,
          outstanding_balance = GREATEST(0, current_bill_total - v_new_paid),
          status = CASE
            WHEN v_new_paid >= current_bill_total THEN 'paid'
            WHEN v_new_paid > 0 THEN 'partially_paid'
            ELSE status
          END
      WHERE id = v_inv.id;
      v_remaining := v_remaining - v_apply;
    END LOOP;
  END IF;

  PERFORM set_config('app.invoice_payment_context', '', TRUE);

  IF p_order_id IS NOT NULL AND v_ord.id IS NOT NULL THEN
    SELECT COALESCE(SUM(amount), 0) INTO v_total_order_paid
    FROM public.payments
    WHERE order_id = p_order_id;

    UPDATE public.orders
    SET payment_status = CASE
      WHEN v_total_order_paid >= v_ord.total_amount THEN 'paid'
      WHEN v_total_order_paid > 0 THEN 'partially_paid'
      ELSE payment_status
    END
    WHERE id = p_order_id;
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

REVOKE ALL ON FUNCTION public.record_customer_payment(
  UUID, NUMERIC, TEXT, DATE, UUID, UUID, TEXT, TEXT, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_customer_payment(
  UUID, NUMERIC, TEXT, DATE, UUID, UUID, TEXT, TEXT, TEXT
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. Align update_subscription_state(), place_order(), and
--    generate_daily_deliveries() with Asia/Kolkata (IST) business dates
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_subscription_state(
  p_subscription_id UUID,
  p_action TEXT,
  p_effective_date DATE DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE,
  p_new_quantity NUMERIC DEFAULT NULL,
  p_new_address TEXT DEFAULT NULL,
  p_paused_until DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_profile_id UUID;
  v_ist_today DATE := public.current_ist_date();
  v_eff_date DATE := COALESCE(p_effective_date, v_ist_today);
  v_min_qty NUMERIC(10, 3) := 0.250;
  v_max_qty NUMERIC(10, 3) := 20.000;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required';
  END IF;

  v_profile_id := public.current_profile_id();

  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found';
  END IF;

  IF NOT public.is_admin()
     AND (v_profile_id IS NULL OR v_sub.customer_id IS DISTINCT FROM v_profile_id) THEN
    RAISE EXCEPTION 'Unauthorized to modify this subscription';
  END IF;

  IF NOT public.is_admin() AND v_eff_date < v_ist_today THEN
    RAISE EXCEPTION 'Effective date cannot be in the past';
  END IF;

  IF p_action = 'approve' THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Unauthorized: only admin can approve subscriptions';
    END IF;
    IF v_sub.status <> 'pending_approval' THEN
      RAISE EXCEPTION 'Only pending subscriptions can be approved';
    END IF;
    UPDATE public.subscriptions SET status = 'active' WHERE id = p_subscription_id;

  ELSIF p_action = 'pause' THEN
    IF v_sub.status <> 'active' THEN
      RAISE EXCEPTION 'Only active subscriptions can be paused';
    END IF;
    IF p_paused_until IS NOT NULL AND p_paused_until < v_eff_date THEN
      RAISE EXCEPTION 'Pause end date cannot be earlier than pause start date';
    END IF;
    IF v_eff_date <= v_ist_today THEN
      UPDATE public.subscriptions
      SET status = 'paused',
          paused_from = v_eff_date,
          paused_until = p_paused_until
      WHERE id = p_subscription_id;
    ELSE
      UPDATE public.subscriptions
      SET paused_from = v_eff_date,
          paused_until = p_paused_until
      WHERE id = p_subscription_id;
    END IF;

  ELSIF p_action = 'resume' THEN
    IF v_sub.status <> 'paused' AND NOT (v_sub.status = 'active' AND v_sub.paused_from IS NOT NULL) THEN
      RAISE EXCEPTION 'Only paused or scheduled-pause subscriptions can be resumed';
    END IF;
    UPDATE public.subscriptions
    SET status = 'active',
        paused_from = NULL,
        paused_until = NULL
    WHERE id = p_subscription_id;

  ELSIF p_action = 'cancel' THEN
    IF v_sub.status IN ('cancelled', 'completed') THEN
      RAISE EXCEPTION 'Subscription is already closed';
    END IF;
    IF v_eff_date <= v_ist_today THEN
      UPDATE public.subscriptions
      SET status = 'cancelled',
          end_date = GREATEST(v_sub.start_date, v_eff_date),
          scheduled_cancel_date = NULL,
          paused_from = NULL,
          paused_until = NULL
      WHERE id = p_subscription_id;
    ELSE
      UPDATE public.subscriptions
      SET scheduled_cancel_date = GREATEST(v_sub.start_date, v_eff_date)
      WHERE id = p_subscription_id;
    END IF;

  ELSIF p_action = 'update_quantity' THEN
    IF v_sub.status NOT IN ('pending_approval', 'active', 'paused') THEN
      RAISE EXCEPTION 'Cannot update quantity of a cancelled or completed subscription';
    END IF;
    IF v_sub.product_id IS NOT NULL THEN
      SELECT COALESCE(min_quantity, 0.250), COALESCE(max_quantity, 20.000)
      INTO v_min_qty, v_max_qty
      FROM public.products
      WHERE id = v_sub.product_id;
    END IF;
    IF p_new_quantity IS NULL OR p_new_quantity < v_min_qty OR p_new_quantity > v_max_qty THEN
      RAISE EXCEPTION 'Quantity must be between % and %', v_min_qty, v_max_qty;
    END IF;
    UPDATE public.subscriptions
    SET daily_quantity = p_new_quantity
    WHERE id = p_subscription_id;

  ELSIF p_action = 'update_address' THEN
    IF v_sub.status NOT IN ('pending_approval', 'active', 'paused') THEN
      RAISE EXCEPTION 'Cannot update address of a cancelled or completed subscription';
    END IF;
    IF p_new_address IS NULL OR LENGTH(TRIM(p_new_address)) < 5 THEN
      RAISE EXCEPTION 'Valid delivery address is required';
    END IF;
    UPDATE public.subscriptions
    SET delivery_address = TRIM(p_new_address)
    WHERE id = p_subscription_id;

  ELSE
    RAISE EXCEPTION 'Unsupported subscription action';
  END IF;

  INSERT INTO public.subscription_history (
    subscription_id, changed_by, change_type, effective_date, old_values, new_values, notes
  ) VALUES (
    p_subscription_id,
    v_profile_id,
    p_action,
    v_eff_date,
    jsonb_build_object(
      'status', v_sub.status,
      'daily_quantity', v_sub.daily_quantity,
      'delivery_address', v_sub.delivery_address,
      'paused_from', v_sub.paused_from,
      'paused_until', v_sub.paused_until,
      'scheduled_cancel_date', v_sub.scheduled_cancel_date
    ),
    jsonb_build_object(
      'action', p_action,
      'new_quantity', p_new_quantity,
      'new_address', p_new_address,
      'paused_until', p_paused_until
    ),
    p_notes
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_subscription_state(
  UUID, TEXT, DATE, NUMERIC, TEXT, DATE, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_subscription_state(
  UUID, TEXT, DATE, NUMERIC, TEXT, DATE, TEXT
) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.place_order(
  p_idempotency_key TEXT,
  p_items JSONB,
  p_customer_name TEXT,
  p_mobile TEXT,
  p_alt_mobile TEXT,
  p_house_no TEXT,
  p_street TEXT,
  p_village TEXT,
  p_town TEXT,
  p_city TEXT,
  p_district TEXT,
  p_state TEXT,
  p_pincode TEXT,
  p_landmark TEXT,
  p_delivery_instructions TEXT,
  p_delivery_address TEXT,
  p_google_maps_url TEXT,
  p_preferred_delivery_date DATE,
  p_preferred_delivery_shift TEXT,
  p_payment_method TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing RECORD;
  v_profile_id UUID;
  v_order_id UUID;
  v_order_number TEXT;
  v_lookup_token TEXT;
  v_subtotal NUMERIC(12, 2) := 0;
  v_delivery_charge NUMERIC(12, 2) := 0;
  v_free_threshold NUMERIC(12, 2) := 0;
  v_total NUMERIC(12, 2) := 0;
  v_item RECORD;
  v_product RECORD;
  v_qty NUMERIC(10, 3);
  v_line_total NUMERIC(12, 2);
  v_settings RECORD;
  v_order_item_id UUID;
  v_ist_today DATE := public.current_ist_date();
  v_del_date DATE := COALESCE(p_preferred_delivery_date, v_ist_today);
  v_del_shift TEXT := COALESCE(p_preferred_delivery_shift, 'morning');
  v_item_summary TEXT := '';
  v_total_qty NUMERIC(10, 3) := 0;
  v_clean_idem TEXT := NULLIF(TRIM(p_idempotency_key), '');
  v_unit_price NUMERIC(12, 2) := 0;
BEGIN
  v_profile_id := public.current_profile_id();

  IF v_clean_idem IS NOT NULL THEN
    SELECT id, order_number, lookup_token, total_amount, customer_id, is_guest, mobile, created_at
    INTO v_existing
    FROM public.orders
    WHERE idempotency_key = v_clean_idem
    LIMIT 1;

    IF FOUND THEN
      IF public.is_admin()
         OR (v_existing.customer_id IS NOT NULL AND v_profile_id IS NOT NULL AND v_existing.customer_id = v_profile_id)
         OR (v_existing.is_guest = TRUE AND v_existing.customer_id IS NULL AND v_profile_id IS NULL
             AND TRIM(p_mobile) = v_existing.mobile
             AND v_existing.created_at >= NOW() - INTERVAL '15 minutes') THEN
        RETURN jsonb_build_object(
          'order_id', v_existing.id,
          'order_number', v_existing.order_number,
          'lookup_token', v_existing.lookup_token,
          'total_amount', v_existing.total_amount,
          'duplicate', TRUE
        );
      END IF;

      RAISE EXCEPTION 'Duplicate idempotency key';
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart cannot be empty';
  END IF;

  IF v_del_date < v_ist_today THEN
    RAISE EXCEPTION 'Delivery date cannot be in the past';
  END IF;

  SELECT default_delivery_charge, free_delivery_threshold
  INTO v_settings
  FROM public.dairy_settings
  LIMIT 1;

  FOR v_item IN
    SELECT
      (elem->>'product_id')::UUID AS product_id,
      SUM((elem->>'quantity')::NUMERIC(10, 3)) AS quantity
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::UUID
  LOOP
    v_qty := v_item.quantity;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Invalid product quantity';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found';
    END IF;

    IF NOT v_product.is_available THEN
      RAISE EXCEPTION 'Product "%" is currently unavailable', v_product.name;
    END IF;

    IF v_qty < v_product.min_quantity OR v_qty > v_product.max_quantity THEN
      RAISE EXCEPTION 'Quantity for "%" must be between % and %', v_product.name, v_product.min_quantity, v_product.max_quantity;
    END IF;

    IF v_product.available_stock < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for "%". Available: %', v_product.name, v_product.available_stock;
    END IF;

    v_line_total := ROUND(v_product.price_per_unit * v_qty, 2);
    v_subtotal := v_subtotal + v_line_total;
  END LOOP;

  v_delivery_charge := COALESCE(v_settings.default_delivery_charge, 0);
  v_free_threshold := COALESCE(v_settings.free_delivery_threshold, 0);
  IF v_free_threshold > 0 AND v_subtotal >= v_free_threshold THEN
    v_delivery_charge := 0;
  END IF;

  v_total := v_subtotal + v_delivery_charge;

  INSERT INTO public.orders (
    idempotency_key, customer_id, is_guest, customer_name, mobile, alt_mobile,
    house_no, street, village, town, city, district, state, pincode,
    landmark, delivery_instructions, delivery_address, google_maps_url,
    preferred_delivery_date, preferred_delivery_shift, payment_method,
    subtotal, delivery_charge, total_amount, status_history
  ) VALUES (
    v_clean_idem,
    v_profile_id,
    (v_profile_id IS NULL),
    TRIM(p_customer_name),
    TRIM(p_mobile),
    NULLIF(TRIM(p_alt_mobile), ''),
    TRIM(p_house_no),
    TRIM(p_street),
    NULLIF(TRIM(p_village), ''),
    NULLIF(TRIM(p_town), ''),
    TRIM(p_city),
    TRIM(p_district),
    COALESCE(NULLIF(TRIM(p_state), ''), 'Andhra Pradesh'),
    TRIM(p_pincode),
    NULLIF(TRIM(p_landmark), ''),
    NULLIF(TRIM(p_delivery_instructions), ''),
    TRIM(p_delivery_address),
    NULLIF(TRIM(p_google_maps_url), ''),
    v_del_date,
    v_del_shift,
    COALESCE(p_payment_method, 'cod'),
    v_subtotal,
    v_delivery_charge,
    v_total,
    jsonb_build_array(jsonb_build_object('status', 'pending', 'at', NOW(), 'note', 'Order placed'))
  )
  RETURNING id, order_number, lookup_token INTO v_order_id, v_order_number, v_lookup_token;

  FOR v_item IN
    SELECT
      (elem->>'product_id')::UUID AS product_id,
      SUM((elem->>'quantity')::NUMERIC(10, 3)) AS quantity
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::UUID
  LOOP
    v_qty := v_item.quantity;
    SELECT * INTO v_product FROM public.products WHERE id = v_item.product_id;
    v_line_total := ROUND(v_product.price_per_unit * v_qty, 2);

    INSERT INTO public.order_items (
      order_id, product_id, product_name, milk_type, unit_type, quantity, unit_price, line_total
    ) VALUES (
      v_order_id, v_product.id, v_product.name, v_product.milk_type, v_product.unit_type,
      v_qty, v_product.price_per_unit, v_line_total
    )
    RETURNING id INTO v_order_item_id;

    UPDATE public.products
    SET available_stock = available_stock - v_qty
    WHERE id = v_product.id;

    INSERT INTO public.inventory_movements (
      movement_date, shift, milk_type, product_id, movement_type,
      quantity_change, reference_type, reference_id, notes
    ) VALUES (
      v_del_date, v_del_shift, v_product.milk_type, v_product.id,
      'order_allocation', -v_qty, 'order_item', v_order_item_id,
      'Reserved for order ' || v_order_number
    )
    ON CONFLICT DO NOTHING;

    v_total_qty := v_total_qty + v_qty;
    v_item_summary := CASE
      WHEN v_item_summary = '' THEN v_product.milk_type || ' (' || v_qty || ' ' || v_product.unit_type || ')'
      ELSE v_item_summary || ', ' || v_product.milk_type || ' (' || v_qty || ' ' || v_product.unit_type || ')'
    END;
  END LOOP;

  IF v_del_date = v_ist_today THEN
    v_unit_price := CASE
      WHEN v_total_qty > 0 THEN ROUND(v_total / v_total_qty, 2)
      ELSE v_total
    END;

    INSERT INTO public.delivery_records (
      delivery_date, shift, source_type, order_id, customer_id,
      customer_name, mobile, delivery_address, area_name,
      milk_type, quantity, unit_price, total_amount, delivery_status
    ) VALUES (
      v_del_date, v_del_shift, 'order', v_order_id, v_profile_id,
      TRIM(p_customer_name), TRIM(p_mobile), TRIM(p_delivery_address),
      COALESCE(NULLIF(TRIM(p_village), ''), NULLIF(TRIM(p_town), ''), TRIM(p_city)),
      COALESCE(NULLIF(v_item_summary, ''), 'dairy'),
      GREATEST(v_total_qty, 1),
      v_unit_price,
      v_total,
      'scheduled'
    )
    ON CONFLICT (order_id) DO NOTHING;
  END IF;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'lookup_token', v_lookup_token,
    'subtotal', v_subtotal,
    'delivery_charge', v_delivery_charge,
    'total_amount', v_total,
    'duplicate', FALSE
  );
END;
$$;

REVOKE ALL ON FUNCTION public.place_order(
  TEXT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.place_order(
  TEXT, JSONB, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT,
  TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT
) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.generate_daily_deliveries(
  p_target_date DATE DEFAULT (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub RECORD;
  v_ord RECORD;
  v_shifts TEXT[];
  v_shift TEXT;
  v_sub_del_id UUID;
  v_created_subs INTEGER := 0;
  v_created_orders INTEGER := 0;
  v_skipped_insufficient INTEGER := 0;
  v_insufficient_details JSONB := '[]'::JSONB;
  v_dow INTEGER;
  v_dom INTEGER;
  v_current_price NUMERIC(12, 2);
  v_target_product RECORD;
  v_effective_date DATE := COALESCE(p_target_date, public.current_ist_date());
  v_is_trusted_server BOOLEAN := (
    COALESCE(auth.role(), '') = 'service_role'
    OR (auth.uid() IS NULL AND auth.role() IS NULL AND session_user IN ('postgres', 'supabase_admin'))
  );
BEGIN
  IF NOT v_is_trusted_server THEN
    IF auth.uid() IS NULL OR NOT public.is_admin() THEN
      RAISE EXCEPTION 'Unauthorized: admin or scheduled server access required';
    END IF;
  END IF;

  -- 1. Process scheduled cancellations whose effective date has arrived
  FOR v_sub IN
    SELECT * FROM public.subscriptions
    WHERE status IN ('active', 'paused')
      AND scheduled_cancel_date IS NOT NULL
      AND scheduled_cancel_date <= v_effective_date
    FOR UPDATE
  LOOP
    UPDATE public.subscriptions
    SET status = 'cancelled',
        end_date = GREATEST(start_date, v_sub.scheduled_cancel_date),
        scheduled_cancel_date = NULL,
        paused_from = NULL,
        paused_until = NULL
    WHERE id = v_sub.id;

    INSERT INTO public.subscription_history (
      subscription_id, changed_by, change_type, effective_date, old_values, new_values, notes
    ) VALUES (
      v_sub.id, NULL, 'auto_cancel', v_sub.scheduled_cancel_date,
      jsonb_build_object('status', v_sub.status, 'scheduled_cancel_date', v_sub.scheduled_cancel_date),
      jsonb_build_object('status', 'cancelled'),
      'Scheduled cancellation applied'
    );
  END LOOP;

  -- 2. Auto-resume paused subscriptions whose pause window has ended
  FOR v_sub IN
    SELECT * FROM public.subscriptions
    WHERE status = 'paused'
      AND paused_until IS NOT NULL
      AND paused_until < v_effective_date
    FOR UPDATE
  LOOP
    UPDATE public.subscriptions
    SET status = 'active',
        paused_from = NULL,
        paused_until = NULL
    WHERE id = v_sub.id;

    INSERT INTO public.subscription_history (
      subscription_id, changed_by, change_type, effective_date, old_values, new_values, notes
    ) VALUES (
      v_sub.id, NULL, 'auto_resume', v_effective_date,
      jsonb_build_object('status', 'paused', 'paused_from', v_sub.paused_from, 'paused_until', v_sub.paused_until),
      jsonb_build_object('status', 'active'),
      'Automatically resumed after pause end date'
    );
  END LOOP;

  -- 3. Auto-pause active subscriptions whose scheduled pause start has arrived
  FOR v_sub IN
    SELECT * FROM public.subscriptions
    WHERE status = 'active'
      AND paused_from IS NOT NULL
      AND paused_from <= v_effective_date
      AND (paused_until IS NULL OR v_effective_date <= paused_until)
    FOR UPDATE
  LOOP
    UPDATE public.subscriptions
    SET status = 'paused'
    WHERE id = v_sub.id;

    INSERT INTO public.subscription_history (
      subscription_id, changed_by, change_type, effective_date, old_values, new_values, notes
    ) VALUES (
      v_sub.id, NULL, 'auto_pause', v_sub.paused_from,
      jsonb_build_object('status', 'active'),
      jsonb_build_object('status', 'paused', 'paused_from', v_sub.paused_from, 'paused_until', v_sub.paused_until),
      'Scheduled pause activated'
    );
  END LOOP;

  v_dow := EXTRACT(DOW FROM v_effective_date)::INTEGER;
  v_dom := EXTRACT(DAY FROM v_effective_date)::INTEGER;

  FOR v_sub IN
    SELECT s.*, p.full_name, p.mobile, p.village, p.town, p.city
    FROM public.subscriptions s
    JOIN public.profiles p ON p.id = s.customer_id
    WHERE s.status = 'active'
      AND s.start_date <= v_effective_date
      AND (s.end_date IS NULL OR s.end_date >= v_effective_date)
      AND (s.scheduled_cancel_date IS NULL OR s.scheduled_cancel_date > v_effective_date)
      AND NOT (
        s.paused_from IS NOT NULL
        AND v_effective_date >= s.paused_from
        AND (s.paused_until IS NULL OR v_effective_date <= s.paused_until)
      )
    ORDER BY s.created_at ASC
  LOOP
    IF v_sub.frequency = 'weekly' AND v_sub.weekly_days IS NOT NULL AND NOT (v_dow = ANY(v_sub.weekly_days)) THEN
      CONTINUE;
    END IF;
    IF v_sub.frequency = 'monthly' AND EXTRACT(DAY FROM v_sub.start_date)::INTEGER <> v_dom THEN
      CONTINUE;
    END IF;

    IF v_sub.delivery_shift = 'both' THEN
      v_shifts := ARRAY['morning', 'evening'];
    ELSE
      v_shifts := ARRAY[v_sub.delivery_shift];
    END IF;

    FOREACH v_shift IN ARRAY v_shifts
    LOOP
      IF EXISTS (
        SELECT 1 FROM public.subscription_deliveries
        WHERE subscription_id = v_sub.id
          AND delivery_date = v_effective_date
          AND shift = v_shift
      ) THEN
        CONTINUE;
      END IF;

      v_target_product := NULL;
      IF v_sub.product_id IS NOT NULL THEN
        SELECT * INTO v_target_product
        FROM public.products
        WHERE id = v_sub.product_id
        FOR UPDATE;
      ELSE
        SELECT * INTO v_target_product
        FROM public.products
        WHERE milk_type = v_sub.milk_type
          AND unit_type = 'litre'
          AND is_available = TRUE
        ORDER BY display_order ASC, created_at ASC
        LIMIT 1
        FOR UPDATE;
      END IF;

      IF v_target_product.id IS NULL
         OR NOT v_target_product.is_available
         OR v_target_product.available_stock < v_sub.daily_quantity THEN
        v_skipped_insufficient := v_skipped_insufficient + 1;
        v_insufficient_details := v_insufficient_details || jsonb_build_array(
          jsonb_build_object(
            'subscription_id', v_sub.id,
            'subscription_code', v_sub.subscription_code,
            'customer_name', v_sub.full_name,
            'milk_type', v_sub.milk_type,
            'shift', v_shift,
            'required_qty', v_sub.daily_quantity,
            'available_stock', COALESCE(v_target_product.available_stock, 0),
            'reason', CASE
              WHEN v_target_product.id IS NULL THEN 'no_matching_product'
              WHEN NOT v_target_product.is_available THEN 'product_unavailable'
              ELSE 'insufficient_stock'
            END
          )
        );

        INSERT INTO public.audit_logs (
          actor_profile_id, action, entity_type, entity_id, new_values
        ) VALUES (
          public.current_profile_id(),
          'subscription_delivery_skipped_insufficient_stock',
          'subscriptions',
          v_sub.id,
          jsonb_build_object(
            'delivery_date', v_effective_date,
            'shift', v_shift,
            'milk_type', v_sub.milk_type,
            'required_qty', v_sub.daily_quantity,
            'available_stock', COALESCE(v_target_product.available_stock, 0),
            'product_id', v_target_product.id
          )
        );
        CONTINUE;
      END IF;

      v_current_price := COALESCE(v_target_product.price_per_unit, v_sub.price_per_litre);

      INSERT INTO public.subscription_deliveries (
        subscription_id, customer_id, delivery_date, shift, milk_type,
        quantity, unit_price, line_amount, status
      ) VALUES (
        v_sub.id, v_sub.customer_id, v_effective_date, v_shift, v_sub.milk_type,
        v_sub.daily_quantity, v_current_price, ROUND(v_sub.daily_quantity * v_current_price, 2), 'scheduled'
      )
      ON CONFLICT (subscription_id, delivery_date, shift) DO NOTHING
      RETURNING id INTO v_sub_del_id;

      IF v_sub_del_id IS NOT NULL THEN
        v_created_subs := v_created_subs + 1;

        INSERT INTO public.delivery_records (
          delivery_date, shift, source_type, subscription_delivery_id,
          customer_id, customer_name, mobile, delivery_address, area_name,
          milk_type, quantity, unit_price, total_amount, delivery_status
        ) VALUES (
          v_effective_date, v_shift, 'subscription', v_sub_del_id,
          v_sub.customer_id, v_sub.full_name, v_sub.mobile, v_sub.delivery_address,
          COALESCE(v_sub.area_name, v_sub.village, v_sub.town, v_sub.city),
          v_sub.milk_type, v_sub.daily_quantity, v_current_price,
          ROUND(v_sub.daily_quantity * v_current_price, 2), 'scheduled'
        )
        ON CONFLICT (subscription_delivery_id) DO NOTHING;

        INSERT INTO public.inventory_movements (
          movement_date, shift, milk_type, product_id, movement_type,
          quantity_change, reference_type, reference_id, notes
        ) VALUES (
          v_effective_date, v_shift, v_sub.milk_type, v_target_product.id, 'subscription_allocation',
          -v_sub.daily_quantity, 'subscription_delivery', v_sub_del_id,
          'Allocated for subscription ' || v_sub.subscription_code
        )
        ON CONFLICT DO NOTHING;

        IF FOUND THEN
          UPDATE public.products
          SET available_stock = available_stock - v_sub.daily_quantity
          WHERE id = v_target_product.id
            AND available_stock >= v_sub.daily_quantity;
        END IF;
      END IF;
    END LOOP;
  END LOOP;

  FOR v_ord IN
    SELECT o.*,
           COALESCE(STRING_AGG(oi.milk_type || ' (' || oi.quantity || ' ' || oi.unit_type || ')', ', '), 'dairy') AS item_summary,
           COALESCE(SUM(oi.quantity), 1) AS total_qty
    FROM public.orders o
    LEFT JOIN public.order_items oi ON oi.order_id = o.id
    WHERE o.preferred_delivery_date = v_effective_date
      AND o.order_status IN ('pending', 'accepted', 'preparing', 'out_for_delivery', 'delivered')
    GROUP BY o.id
  LOOP
    INSERT INTO public.delivery_records (
      delivery_date, shift, source_type, order_id,
      customer_id, customer_name, mobile, delivery_address, area_name,
      milk_type, quantity, unit_price, total_amount, delivery_status
    ) VALUES (
      v_ord.preferred_delivery_date,
      v_ord.preferred_delivery_shift,
      'order',
      v_ord.id,
      v_ord.customer_id,
      v_ord.customer_name,
      v_ord.mobile,
      v_ord.delivery_address,
      COALESCE(v_ord.village, v_ord.town, v_ord.city),
      v_ord.item_summary,
      v_ord.total_qty,
      CASE WHEN v_ord.total_qty > 0 THEN ROUND(v_ord.total_amount / v_ord.total_qty, 2) ELSE v_ord.total_amount END,
      v_ord.total_amount,
      CASE v_ord.order_status
        WHEN 'delivered' THEN 'delivered'
        WHEN 'out_for_delivery' THEN 'out_for_delivery'
        WHEN 'preparing' THEN 'packed'
        ELSE 'scheduled'
      END
    )
    ON CONFLICT (order_id) DO NOTHING;

    IF FOUND THEN
      v_created_orders := v_created_orders + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'target_date', v_effective_date,
    'subscription_deliveries_created', v_created_subs,
    'order_deliveries_synced', v_created_orders,
    'skipped_insufficient_stock', v_skipped_insufficient,
    'insufficient_details', v_insufficient_details
  );
END;
$$;

REVOKE ALL ON FUNCTION public.generate_daily_deliveries(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_daily_deliveries(DATE) TO authenticated, service_role;

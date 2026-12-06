-- ============================================================================
-- Migration 008: Security & Business Logic Remediation
-- Aminamma Garu Dairy
-- Preserves all tables and migrations 001-007 while hardening RPCs, triggers,
-- constraints, indexes, storage restrictions, and billing/inventory logic.
-- ============================================================================

-- 1. Storage bucket security: restrict MIME types and 5 MB upload size limit
UPDATE storage.buckets
SET file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'dairy-media';

-- 2. Missing foreign keys, check constraints & performance indexes
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'fk_sub_deliveries_billed_invoice'
      AND table_schema = 'public'
      AND table_name = 'subscription_deliveries'
  ) THEN
    ALTER TABLE public.subscription_deliveries
      ADD CONSTRAINT fk_sub_deliveries_billed_invoice
      FOREIGN KEY (billed_invoice_id) REFERENCES public.invoices(id) ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'chk_subscriptions_dates'
      AND table_schema = 'public'
      AND table_name = 'subscriptions'
  ) THEN
    ALTER TABLE public.subscriptions
      ADD CONSTRAINT chk_subscriptions_dates
      CHECK (end_date IS NULL OR end_date >= start_date);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'chk_subscriptions_pause_dates'
      AND table_schema = 'public'
      AND table_name = 'subscriptions'
  ) THEN
    ALTER TABLE public.subscriptions
      ADD CONSTRAINT chk_subscriptions_pause_dates
      CHECK (paused_until IS NULL OR paused_from IS NULL OR paused_until >= paused_from);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'chk_invoices_period_dates'
      AND table_schema = 'public'
      AND table_name = 'invoices'
  ) THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT chk_invoices_period_dates
      CHECK (billing_period_end >= billing_period_start);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE constraint_name = 'chk_promotions_dates'
      AND table_schema = 'public'
      AND table_name = 'promotions'
  ) THEN
    ALTER TABLE public.promotions
      ADD CONSTRAINT chk_promotions_dates
      CHECK (end_date IS NULL OR end_date >= start_date);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_sub_deliveries_billed_invoice
  ON public.subscription_deliveries(billed_invoice_id);
CREATE INDEX IF NOT EXISTS idx_customer_ledger_entry_ref
  ON public.customer_ledger(entry_type, reference_id);
CREATE INDEX IF NOT EXISTS idx_orders_created_at_desc
  ON public.orders(created_at DESC);

-- 3. Tighten customer profile self-update RLS policy (prevent editing customer_code, customer_type, email, notes)
DROP POLICY IF EXISTS "Users update own profile" ON public.profiles;
CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND role_id = (SELECT role_id FROM public.profiles WHERE user_id = auth.uid())
    AND is_active = (SELECT is_active FROM public.profiles WHERE user_id = auth.uid())
    AND customer_code = (SELECT customer_code FROM public.profiles WHERE user_id = auth.uid())
    AND customer_type = (SELECT customer_type FROM public.profiles WHERE user_id = auth.uid())
    AND email IS NOT DISTINCT FROM (SELECT email FROM public.profiles WHERE user_id = auth.uid())
    AND notes IS NOT DISTINCT FROM (SELECT notes FROM public.profiles WHERE user_id = auth.uid())
  );

-- 4. Audit triggers & quality sync for milk_collections, milk_rate_charts, and dairy_settings
CREATE OR REPLACE FUNCTION public.audit_milk_collection_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    UPDATE public.milk_quality_records
    SET test_date = NEW.collection_date,
        shift = NEW.shift,
        milk_type = NEW.milk_type,
        fat_percentage = NEW.fat_percentage,
        snf_percentage = NEW.snf_percentage,
        remarks = NEW.quality_remarks
    WHERE collection_id = NEW.id;

    INSERT INTO public.audit_logs (
      actor_profile_id, action, entity_type, entity_id, old_values, new_values
    ) VALUES (
      public.current_profile_id(),
      'milk_collection_updated',
      'milk_collections',
      NEW.id,
      to_jsonb(OLD),
      to_jsonb(NEW)
    );
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.audit_logs (
      actor_profile_id, action, entity_type, entity_id, old_values
    ) VALUES (
      public.current_profile_id(),
      'milk_collection_deleted',
      'milk_collections',
      OLD.id,
      to_jsonb(OLD)
    );
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_milk_collections ON public.milk_collections;
CREATE TRIGGER trg_audit_milk_collections
  AFTER UPDATE OR DELETE ON public.milk_collections
  FOR EACH ROW EXECUTE FUNCTION public.audit_milk_collection_changes();

CREATE OR REPLACE FUNCTION public.audit_admin_config_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.audit_logs (
    actor_profile_id, action, entity_type, entity_id, old_values, new_values
  ) VALUES (
    public.current_profile_id(),
    TG_TABLE_NAME || '_' || LOWER(TG_OP),
    TG_TABLE_NAME,
    NEW.id,
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END,
    to_jsonb(NEW)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_rate_charts ON public.milk_rate_charts;
CREATE TRIGGER trg_audit_rate_charts
  AFTER INSERT OR UPDATE ON public.milk_rate_charts
  FOR EACH ROW EXECUTE FUNCTION public.audit_admin_config_changes();

DROP TRIGGER IF EXISTS trg_audit_dairy_settings ON public.dairy_settings;
CREATE TRIGGER trg_audit_dairy_settings
  AFTER UPDATE ON public.dairy_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_admin_config_changes();

-- 5. Harden subscription insert trigger: resolve product_id & authoritative price even when product_id is NULL
CREATE OR REPLACE FUNCTION public.enforce_subscription_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product RECORD;
BEGIN
  IF NEW.daily_quantity IS NULL OR NEW.daily_quantity < 0.25 OR NEW.daily_quantity > 20 THEN
    RAISE EXCEPTION 'Subscription quantity must be between 0.25 and 20 litres';
  END IF;

  IF NEW.end_date IS NOT NULL AND NEW.end_date < NEW.start_date THEN
    RAISE EXCEPTION 'Subscription end date cannot be earlier than start date';
  END IF;

  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    NEW.status := 'pending_approval';
    NEW.paused_from := NULL;
    NEW.paused_until := NULL;

    IF NEW.product_id IS NOT NULL THEN
      SELECT * INTO v_product
      FROM public.products
      WHERE id = NEW.product_id
        AND is_available = TRUE
        AND is_subscription_eligible = TRUE
        AND milk_type = NEW.milk_type;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected product is invalid or not eligible for % milk subscription', NEW.milk_type;
      END IF;
    ELSE
      SELECT * INTO v_product
      FROM public.products
      WHERE milk_type = NEW.milk_type
        AND unit_type = 'litre'
        AND is_available = TRUE
        AND is_subscription_eligible = TRUE
      ORDER BY display_order ASC, created_at ASC
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'No subscription-eligible % milk product is currently available', NEW.milk_type;
      END IF;
      NEW.product_id := v_product.id;
    END IF;

    NEW.price_per_litre := v_product.price_per_unit;
  END IF;

  RETURN NEW;
END;
$$;

-- 6. Harden update_subscription_state(): strict state transitions & quantity/date validation
CREATE OR REPLACE FUNCTION public.update_subscription_state(
  p_subscription_id UUID,
  p_action TEXT,
  p_effective_date DATE DEFAULT CURRENT_DATE,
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
  v_eff_date DATE := COALESCE(p_effective_date, CURRENT_DATE);
  v_min_qty NUMERIC(10, 3) := 0.250;
  v_max_qty NUMERIC(10, 3) := 20.000;
BEGIN
  v_profile_id := public.current_profile_id();
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found';
  END IF;

  IF NOT public.is_admin() AND v_sub.customer_id <> v_profile_id THEN
    RAISE EXCEPTION 'Unauthorized to modify this subscription';
  END IF;

  IF NOT public.is_admin() AND v_eff_date < CURRENT_DATE THEN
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
    UPDATE public.subscriptions
    SET status = 'paused',
        paused_from = v_eff_date,
        paused_until = p_paused_until
    WHERE id = p_subscription_id;

  ELSIF p_action = 'resume' THEN
    IF v_sub.status <> 'paused' THEN
      RAISE EXCEPTION 'Only paused subscriptions can be resumed';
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
    UPDATE public.subscriptions
    SET status = 'cancelled',
        end_date = GREATEST(v_sub.start_date, v_eff_date)
    WHERE id = p_subscription_id;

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
      'delivery_address', v_sub.delivery_address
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

-- 7. Update place_order(): auto-sync same-day orders into delivery_records immediately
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
  v_del_date DATE := COALESCE(p_preferred_delivery_date, CURRENT_DATE);
  v_del_shift TEXT := COALESCE(p_preferred_delivery_shift, 'morning');
  v_item_summary TEXT := '';
  v_total_qty NUMERIC(10, 3) := 0;
BEGIN
  IF p_idempotency_key IS NOT NULL AND LENGTH(TRIM(p_idempotency_key)) > 0 THEN
    SELECT id, order_number, lookup_token, total_amount
    INTO v_existing
    FROM public.orders
    WHERE idempotency_key = p_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'order_id', v_existing.id,
        'order_number', v_existing.order_number,
        'lookup_token', v_existing.lookup_token,
        'total_amount', v_existing.total_amount,
        'duplicate', TRUE
      );
    END IF;
  END IF;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cart cannot be empty';
  END IF;

  IF v_del_date < CURRENT_DATE THEN
    RAISE EXCEPTION 'Delivery date cannot be in the past';
  END IF;

  v_profile_id := public.current_profile_id();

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
    NULLIF(TRIM(p_idempotency_key), ''),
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

  -- Immediately schedule same-day orders onto daily delivery route sheet
  IF v_del_date = CURRENT_DATE THEN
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
      v_total,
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

-- 8. Harden update_order_status(): block cancelling delivered orders & sync preparing->packed
CREATE OR REPLACE FUNCTION public.update_order_status(
  p_order_id UUID,
  p_new_status TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
  v_oi RECORD;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: only admin can update order status';
  END IF;

  IF p_new_status NOT IN ('pending', 'accepted', 'preparing', 'out_for_delivery', 'delivered', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid order status';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order.order_status = p_new_status THEN
    RETURN;
  END IF;

  IF v_order.order_status IN ('delivered', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot change status of an order that is already %', v_order.order_status;
  END IF;

  IF p_new_status = 'cancelled' THEN
    FOR v_oi IN SELECT * FROM public.order_items WHERE order_id = p_order_id LOOP
      INSERT INTO public.inventory_movements (
        movement_date, shift, milk_type, product_id, movement_type,
        quantity_change, reference_type, reference_id, notes, created_by
      ) VALUES (
        v_order.preferred_delivery_date,
        v_order.preferred_delivery_shift,
        v_oi.milk_type,
        v_oi.product_id,
        'order_release',
        v_oi.quantity,
        'order_item_cancel',
        v_oi.id,
        'Stock released on cancellation of ' || v_order.order_number,
        public.current_profile_id()
      )
      ON CONFLICT DO NOTHING;

      IF FOUND THEN
        UPDATE public.products
        SET available_stock = available_stock + v_oi.quantity
        WHERE id = v_oi.product_id;
      END IF;
    END LOOP;
  END IF;

  UPDATE public.orders
  SET order_status = p_new_status,
      status_history = status_history || jsonb_build_array(
        jsonb_build_object(
          'status', p_new_status,
          'at', NOW(),
          'note', COALESCE(p_note, 'Status updated by admin')
        )
      )
  WHERE id = p_order_id;

  IF p_new_status = 'delivered' THEN
    UPDATE public.delivery_records
    SET delivery_status = 'delivered', delivered_at = NOW(), updated_by = public.current_profile_id()
    WHERE order_id = p_order_id;
  ELSIF p_new_status = 'out_for_delivery' THEN
    UPDATE public.delivery_records
    SET delivery_status = 'out_for_delivery', updated_by = public.current_profile_id()
    WHERE order_id = p_order_id;
  ELSIF p_new_status = 'preparing' THEN
    UPDATE public.delivery_records
    SET delivery_status = 'packed', updated_by = public.current_profile_id()
    WHERE order_id = p_order_id;
  ELSIF p_new_status = 'cancelled' THEN
    UPDATE public.delivery_records
    SET delivery_status = 'cancelled', updated_by = public.current_profile_id()
    WHERE order_id = p_order_id;
  END IF;

  INSERT INTO public.audit_logs (
    actor_profile_id, action, entity_type, entity_id, old_values, new_values
  ) VALUES (
    public.current_profile_id(),
    'order_status_updated',
    'orders',
    p_order_id,
    jsonb_build_object('order_status', v_order.order_status),
    jsonb_build_object('order_status', p_new_status, 'note', p_note)
  );
END;
$$;

-- 9. Fix generate_daily_deliveries():
--    * Lock matching product row FOR UPDATE per shift allocation
--    * Verify available_stock >= daily_quantity before allocating (never clamp or deduct partial stock)
--    * Log insufficient-stock skips explicitly in audit_logs and return details
CREATE OR REPLACE FUNCTION public.generate_daily_deliveries(
  p_target_date DATE DEFAULT CURRENT_DATE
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
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin or scheduled server access required';
  END IF;

  v_dow := EXTRACT(DOW FROM p_target_date)::INTEGER;
  v_dom := EXTRACT(DAY FROM p_target_date)::INTEGER;

  FOR v_sub IN
    SELECT s.*, p.full_name, p.mobile, p.village, p.town, p.city
    FROM public.subscriptions s
    JOIN public.profiles p ON p.id = s.customer_id
    WHERE s.status = 'active'
      AND s.start_date <= p_target_date
      AND (s.end_date IS NULL OR s.end_date >= p_target_date)
      AND NOT (
        s.paused_from IS NOT NULL
        AND s.paused_until IS NOT NULL
        AND p_target_date BETWEEN s.paused_from AND s.paused_until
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
      -- Skip idempotently if this subscription/date/shift delivery already exists
      IF EXISTS (
        SELECT 1 FROM public.subscription_deliveries
        WHERE subscription_id = v_sub.id
          AND delivery_date = p_target_date
          AND shift = v_shift
      ) THEN
        CONTINUE;
      END IF;

      -- Lock the relevant product row using FOR UPDATE right before checking stock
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

      -- Verify product exists, is available, and has sufficient stock >= daily_quantity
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
            'delivery_date', p_target_date,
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
        v_sub.id, v_sub.customer_id, p_target_date, v_shift, v_sub.milk_type,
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
          p_target_date, v_shift, 'subscription', v_sub_del_id,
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
          p_target_date, v_shift, v_sub.milk_type, v_target_product.id, 'subscription_allocation',
          -v_sub.daily_quantity, 'subscription_delivery', v_sub_del_id,
          'Allocated for subscription ' || v_sub.subscription_code
        )
        ON CONFLICT DO NOTHING;

        -- Only deduct exact quantity when inventory movement was freshly recorded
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
    WHERE o.preferred_delivery_date = p_target_date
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
      v_ord.total_amount,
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
    'target_date', p_target_date,
    'subscription_deliveries_created', v_created_subs,
    'order_deliveries_synced', v_created_orders,
    'skipped_insufficient_stock', v_skipped_insufficient,
    'insufficient_details', v_insufficient_details
  );
END;
$$;

-- 10. Harden mark_delivery_status(): block billed modifications & idempotently restore skipped/cancelled stock
CREATE OR REPLACE FUNCTION public.mark_delivery_status(
  p_delivery_record_id UUID,
  p_new_status TEXT,
  p_remarks TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec RECORD;
  v_sub_del RECORD;
  v_sub RECORD;
  v_target_product_id UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin access required';
  END IF;

  IF p_new_status NOT IN ('scheduled', 'packed', 'out_for_delivery', 'delivered', 'skipped', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid delivery status';
  END IF;

  SELECT * INTO v_rec FROM public.delivery_records WHERE id = p_delivery_record_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery record not found';
  END IF;

  IF v_rec.delivery_status = p_new_status AND p_remarks IS NULL THEN
    RETURN;
  END IF;

  IF v_rec.source_type = 'subscription' AND v_rec.subscription_delivery_id IS NOT NULL THEN
    SELECT * INTO v_sub_del
    FROM public.subscription_deliveries
    WHERE id = v_rec.subscription_delivery_id
    FOR UPDATE;

    IF v_sub_del.billed_invoice_id IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot change status of a delivery already billed on an invoice';
    END IF;

    IF v_sub_del.status IN ('delivered', 'skipped', 'cancelled') THEN
      RAISE EXCEPTION 'Cannot change status of a delivery that is already %', v_sub_del.status;
    END IF;

    SELECT * INTO v_sub FROM public.subscriptions WHERE id = v_sub_del.subscription_id;
    v_target_product_id := COALESCE(
      v_sub.product_id,
      (SELECT id FROM public.products WHERE milk_type = v_sub_del.milk_type AND unit_type = 'litre' ORDER BY display_order ASC LIMIT 1)
    );

    -- Idempotently restore stock once if moving to skipped/cancelled from an active/scheduled state
    IF p_new_status IN ('skipped', 'cancelled') THEN
      IF v_target_product_id IS NOT NULL THEN
        PERFORM 1 FROM public.products WHERE id = v_target_product_id FOR UPDATE;
      END IF;

      INSERT INTO public.inventory_movements (
        movement_date, shift, milk_type, product_id, movement_type,
        quantity_change, reference_type, reference_id, notes, created_by
      ) VALUES (
        v_sub_del.delivery_date,
        v_sub_del.shift,
        v_sub_del.milk_type,
        v_target_product_id,
        'order_release',
        v_sub_del.quantity,
        'subscription_delivery_release',
        v_sub_del.id,
        'Stock restored for ' || p_new_status || ' subscription delivery',
        public.current_profile_id()
      )
      ON CONFLICT DO NOTHING;

      IF FOUND AND v_target_product_id IS NOT NULL THEN
        UPDATE public.products
        SET available_stock = available_stock + v_sub_del.quantity
        WHERE id = v_target_product_id;
      END IF;
    END IF;

    UPDATE public.delivery_records
    SET delivery_status = p_new_status,
        remarks = COALESCE(p_remarks, remarks),
        delivered_at = CASE WHEN p_new_status = 'delivered' THEN NOW() ELSE delivered_at END,
        updated_by = public.current_profile_id()
    WHERE id = p_delivery_record_id;

    UPDATE public.subscription_deliveries
    SET status = p_new_status,
        remarks = COALESCE(p_remarks, remarks)
    WHERE id = v_rec.subscription_delivery_id;

  ELSIF v_rec.source_type = 'order' AND v_rec.order_id IS NOT NULL THEN
    PERFORM public.update_order_status(
      v_rec.order_id,
      CASE p_new_status
        WHEN 'delivered' THEN 'delivered'
        WHEN 'out_for_delivery' THEN 'out_for_delivery'
        WHEN 'packed' THEN 'preparing'
        WHEN 'cancelled' THEN 'cancelled'
        ELSE 'accepted'
      END,
      p_remarks
    );
  END IF;
END;
$$;

-- 11. Fix billing & FIFO invoice settlement:
-- Each invoice tracks its OWN bill outstanding_balance (current_bill_total - amount_paid)
-- while preserving previous_balance & total_payable as statement summary fields.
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
  v_remaining NUMERIC(12, 2);
  v_apply NUMERIC(12, 2);
  v_new_paid NUMERIC(12, 2);
  v_total_order_paid NUMERIC(12, 2);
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

  -- Validate linked invoice/order belong to p_customer_id before inserting payment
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

  -- If paying an unbilled one-time order directly, debit order_charge first so double-entry ledger stays exact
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

  -- Allocate payment: linked invoice first, then FIFO across older unpaid invoices (when not strictly an order-only payment)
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

  -- Update order payment status using cumulative payments against this order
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


-- ============================================================================
-- Migration 004: Orders, Order Items, Checkout & Guest Order Lookup
-- Aminamma Garu Dairy
-- ============================================================================

-- 14. Orders table
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number TEXT NOT NULL UNIQUE DEFAULT (
    'ORD-' || TO_CHAR(NOW(), 'YYYYMMDD') || '-' ||
    UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 5))
  ),
  lookup_token TEXT NOT NULL DEFAULT ENCODE(extensions.gen_random_bytes(12), 'hex'),
  idempotency_key TEXT UNIQUE,
  customer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_guest BOOLEAN NOT NULL DEFAULT FALSE,
  customer_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  alt_mobile TEXT,
  house_no TEXT NOT NULL,
  street TEXT NOT NULL,
  village TEXT,
  town TEXT,
  city TEXT NOT NULL,
  district TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'Andhra Pradesh',
  pincode TEXT NOT NULL,
  landmark TEXT,
  delivery_instructions TEXT,
  delivery_address TEXT NOT NULL,
  google_maps_url TEXT,
  preferred_delivery_date DATE NOT NULL DEFAULT CURRENT_DATE,
  preferred_delivery_shift TEXT NOT NULL DEFAULT 'morning'
    CHECK (preferred_delivery_shift IN ('morning', 'evening')),
  payment_method TEXT NOT NULL DEFAULT 'cod'
    CHECK (payment_method IN ('cod', 'upi')),
  payment_status TEXT NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('unpaid', 'partially_paid', 'paid')),
  order_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (
      order_status IN (
        'pending', 'accepted', 'preparing',
        'out_for_delivery', 'delivered', 'cancelled'
      )
    ),
  subtotal NUMERIC(12, 2) NOT NULL CHECK (subtotal >= 0),
  delivery_charge NUMERIC(12, 2) NOT NULL DEFAULT 0.00
    CHECK (delivery_charge >= 0),
  total_amount NUMERIC(12, 2) NOT NULL CHECK (total_amount >= 0),
  status_history JSONB NOT NULL DEFAULT '[]'::JSONB,
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_customer_id
  ON public.orders(customer_id);

CREATE INDEX IF NOT EXISTS idx_orders_status
  ON public.orders(order_status);

CREATE INDEX IF NOT EXISTS idx_orders_delivery_date
  ON public.orders(preferred_delivery_date DESC, preferred_delivery_shift);

CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


-- 15. Order Items table
-- Captures historical price_per_unit at order time.
CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  product_name TEXT NOT NULL,
  milk_type TEXT NOT NULL,
  unit_type TEXT NOT NULL,
  quantity NUMERIC(10, 3) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(12, 2) NOT NULL CHECK (line_total >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id
  ON public.order_items(order_id);


-- Atomic server-side order placement RPC.
-- Validates stock, fetches authoritative prices from DB,
-- and prevents duplicate submissions via idempotency_key.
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
  v_item JSONB;
  v_product RECORD;
  v_qty NUMERIC(10, 3);
  v_line_total NUMERIC(12, 2);
  v_settings RECORD;
  v_order_item_id UUID;
BEGIN
  -- 1. Idempotency check.
  IF p_idempotency_key IS NOT NULL
     AND LENGTH(TRIM(p_idempotency_key)) > 0 THEN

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

  IF p_preferred_delivery_date IS NOT NULL
     AND p_preferred_delivery_date < CURRENT_DATE THEN
    RAISE EXCEPTION 'Delivery date cannot be in the past';
  END IF;

  v_profile_id := public.current_profile_id();

  SELECT default_delivery_charge, free_delivery_threshold
  INTO v_settings
  FROM public.dairy_settings
  LIMIT 1;

  -- 2. Lock and validate every product row.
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

    SELECT *
    INTO v_product
    FROM public.products
    WHERE id = v_item.product_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product not found';
    END IF;

    IF NOT v_product.is_available THEN
      RAISE EXCEPTION 'Product "%" is currently unavailable',
        v_product.name;
    END IF;

    IF v_qty < v_product.min_quantity
       OR v_qty > v_product.max_quantity THEN
      RAISE EXCEPTION 'Quantity for "%" must be between % and %',
        v_product.name,
        v_product.min_quantity,
        v_product.max_quantity;
    END IF;

    IF v_product.available_stock < v_qty THEN
      RAISE EXCEPTION 'Insufficient stock for "%". Available: %',
        v_product.name,
        v_product.available_stock;
    END IF;

    v_line_total := ROUND(v_product.price_per_unit * v_qty, 2);
    v_subtotal := v_subtotal + v_line_total;
  END LOOP;

  -- 3. Calculate delivery charge on the server.
  v_delivery_charge := COALESCE(v_settings.default_delivery_charge, 0);
  v_free_threshold := COALESCE(v_settings.free_delivery_threshold, 0);

  IF v_free_threshold > 0 AND v_subtotal >= v_free_threshold THEN
    v_delivery_charge := 0;
  END IF;

  v_total := v_subtotal + v_delivery_charge;

  -- 4. Insert order.
  INSERT INTO public.orders (
    idempotency_key,
    customer_id,
    is_guest,
    customer_name,
    mobile,
    alt_mobile,
    house_no,
    street,
    village,
    town,
    city,
    district,
    state,
    pincode,
    landmark,
    delivery_instructions,
    delivery_address,
    google_maps_url,
    preferred_delivery_date,
    preferred_delivery_shift,
    payment_method,
    subtotal,
    delivery_charge,
    total_amount,
    status_history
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
    COALESCE(p_preferred_delivery_date, CURRENT_DATE),
    COALESCE(p_preferred_delivery_shift, 'morning'),
    COALESCE(p_payment_method, 'cod'),
    v_subtotal,
    v_delivery_charge,
    v_total,
    jsonb_build_array(
      jsonb_build_object(
        'status', 'pending',
        'at', NOW(),
        'note', 'Order placed'
      )
    )
  )
  RETURNING id, order_number, lookup_token
  INTO v_order_id, v_order_number, v_lookup_token;

  -- 5. Insert order items, deduct stock and record inventory movement.
  FOR v_item IN
    SELECT
      (elem->>'product_id')::UUID AS product_id,
      SUM((elem->>'quantity')::NUMERIC(10, 3)) AS quantity
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY (elem->>'product_id')::UUID
  LOOP
    v_qty := v_item.quantity;

    SELECT *
    INTO v_product
    FROM public.products
    WHERE id = v_item.product_id;

    v_line_total := ROUND(v_product.price_per_unit * v_qty, 2);

    INSERT INTO public.order_items (
      order_id,
      product_id,
      product_name,
      milk_type,
      unit_type,
      quantity,
      unit_price,
      line_total
    ) VALUES (
      v_order_id,
      v_product.id,
      v_product.name,
      v_product.milk_type,
      v_product.unit_type,
      v_qty,
      v_product.price_per_unit,
      v_line_total
    )
    RETURNING id INTO v_order_item_id;

    UPDATE public.products
    SET available_stock = available_stock - v_qty
    WHERE id = v_product.id;

    INSERT INTO public.inventory_movements (
      movement_date,
      shift,
      milk_type,
      product_id,
      movement_type,
      quantity_change,
      reference_type,
      reference_id,
      notes
    ) VALUES (
      COALESCE(p_preferred_delivery_date, CURRENT_DATE),
      COALESCE(p_preferred_delivery_shift, 'morning'),
      v_product.milk_type,
      v_product.id,
      'order_allocation',
      -v_qty,
      'order_item',
      v_order_item_id,
      'Reserved for order ' || v_order_number
    )
    ON CONFLICT DO NOTHING;
  END LOOP;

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


-- Secure guest order lookup RPC using order_number + private lookup_token.
CREATE OR REPLACE FUNCTION public.lookup_guest_order(
  p_order_number TEXT,
  p_lookup_token TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
  v_items JSONB;
BEGIN
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE UPPER(order_number) = UPPER(TRIM(p_order_number))
    AND lookup_token = TRIM(p_lookup_token)
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(oi)), '[]'::JSONB)
  INTO v_items
  FROM public.order_items oi
  WHERE oi.order_id = v_order.id;

  RETURN (
    to_jsonb(v_order)
      - 'lookup_token'
      - 'idempotency_key'
      - 'admin_notes'
  ) || jsonb_build_object('items', v_items);
END;
$$;


-- Admin-only RPC to update order status.
-- Handles stock release if cancelled and writes an audit log.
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

  IF p_new_status NOT IN (
    'pending',
    'accepted',
    'preparing',
    'out_for_delivery',
    'delivered',
    'cancelled'
  ) THEN
    RAISE EXCEPTION 'Invalid order status';
  END IF;

  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF v_order.order_status = p_new_status THEN
    RETURN;
  END IF;

  -- Release reserved stock once when cancelling an order.
  IF p_new_status = 'cancelled'
     AND v_order.order_status <> 'cancelled' THEN

    FOR v_oi IN
      SELECT *
      FROM public.order_items
      WHERE order_id = p_order_id
    LOOP
      INSERT INTO public.inventory_movements (
        movement_date,
        shift,
        milk_type,
        product_id,
        movement_type,
        quantity_change,
        reference_type,
        reference_id,
        notes,
        created_by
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

  -- Keep matching delivery_records in sync if one exists.
  IF p_new_status = 'delivered' THEN
    UPDATE public.delivery_records
    SET delivery_status = 'delivered',
        delivered_at = NOW(),
        updated_by = public.current_profile_id()
    WHERE order_id = p_order_id;

  ELSIF p_new_status = 'out_for_delivery' THEN
    UPDATE public.delivery_records
    SET delivery_status = 'out_for_delivery',
        updated_by = public.current_profile_id()
    WHERE order_id = p_order_id;

  ELSIF p_new_status = 'cancelled' THEN
    UPDATE public.delivery_records
    SET delivery_status = 'cancelled',
        updated_by = public.current_profile_id()
    WHERE order_id = p_order_id;
  END IF;

  INSERT INTO public.audit_logs (
    actor_profile_id,
    action,
    entity_type,
    entity_id,
    old_values,
    new_values
  ) VALUES (
    public.current_profile_id(),
    'order_status_updated',
    'orders',
    p_order_id,
    jsonb_build_object('order_status', v_order.order_status),
    jsonb_build_object(
      'order_status', p_new_status,
      'note', p_note
    )
  );
END;
$$;

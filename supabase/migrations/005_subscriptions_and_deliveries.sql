-- ============================================================================
-- Migration 005: Subscriptions, Subscription History & Daily Deliveries
-- Aminamma Garu Dairy
-- ============================================================================

-- 16. Subscriptions table
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_code TEXT NOT NULL UNIQUE DEFAULT ('SUB-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 6))),
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  milk_type TEXT NOT NULL CHECK (milk_type IN ('buffalo', 'cow')),
  frequency TEXT NOT NULL DEFAULT 'daily' CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  daily_quantity NUMERIC(10, 3) NOT NULL CHECK (daily_quantity > 0),
  price_per_litre NUMERIC(12, 2) NOT NULL CHECK (price_per_litre >= 0),
  delivery_shift TEXT NOT NULL DEFAULT 'morning' CHECK (delivery_shift IN ('morning', 'evening', 'both')),
  delivery_address TEXT NOT NULL,
  area_name TEXT,
  google_maps_url TEXT,
  start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date DATE,
  paused_from DATE,
  paused_until DATE,
  status TEXT NOT NULL DEFAULT 'pending_approval' CHECK (
    status IN ('pending_approval', 'active', 'paused', 'cancelled', 'completed')
  ),
  weekly_days INTEGER[] DEFAULT ARRAY[0,1,2,3,4,5,6], -- 0=Sun..6=Sat for weekly plans
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_customer ON public.subscriptions(customer_id);
CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON public.subscriptions(status);

CREATE TRIGGER trg_subscriptions_updated_at
  BEFORE UPDATE ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Enforce server-side defaults on customer subscription inserts (cannot self-activate or spoof price)
CREATE OR REPLACE FUNCTION public.enforce_subscription_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_live_price NUMERIC(12, 2);
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    NEW.status := 'pending_approval';
    IF NEW.product_id IS NOT NULL THEN
      SELECT price_per_unit INTO v_live_price FROM public.products WHERE id = NEW.product_id;
      IF v_live_price IS NOT NULL THEN
        NEW.price_per_litre := v_live_price;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_subscription_defaults ON public.subscriptions;
CREATE TRIGGER trg_enforce_subscription_defaults
  BEFORE INSERT ON public.subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_subscription_defaults();

-- 17. Subscription History table (audit trail of effective-date changes, pauses, quantity updates)
CREATE TABLE IF NOT EXISTS public.subscription_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  change_type TEXT NOT NULL,
  effective_date DATE NOT NULL DEFAULT CURRENT_DATE,
  old_values JSONB,
  new_values JSONB,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sub_history_sub_id ON public.subscription_history(subscription_id, created_at DESC);

-- 18. Subscription Deliveries table (idempotent daily schedule per subscription+date+shift)
CREATE TABLE IF NOT EXISTS public.subscription_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES public.subscriptions(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  delivery_date DATE NOT NULL,
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
  milk_type TEXT NOT NULL CHECK (milk_type IN ('buffalo', 'cow')),
  quantity NUMERIC(10, 3) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL CHECK (unit_price >= 0),
  line_amount NUMERIC(12, 2) NOT NULL CHECK (line_amount >= 0),
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (
    status IN ('scheduled', 'packed', 'out_for_delivery', 'delivered', 'skipped', 'cancelled')
  ),
  billed_invoice_id UUID,
  remarks TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Prevent duplicate deliveries for the same subscription, date, and shift
  CONSTRAINT uq_sub_delivery_date_shift UNIQUE (subscription_id, delivery_date, shift)
);

CREATE INDEX IF NOT EXISTS idx_sub_deliveries_date_shift ON public.subscription_deliveries(delivery_date, shift);
CREATE INDEX IF NOT EXISTS idx_sub_deliveries_customer ON public.subscription_deliveries(customer_id, delivery_date DESC);

CREATE TRIGGER trg_sub_deliveries_updated_at
  BEFORE UPDATE ON public.subscription_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 19. Unified Daily Delivery Records table (combines subscription deliveries & one-time orders for route sheet)
CREATE TABLE IF NOT EXISTS public.delivery_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_date DATE NOT NULL DEFAULT CURRENT_DATE,
  shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
  source_type TEXT NOT NULL CHECK (source_type IN ('subscription', 'order')),
  subscription_delivery_id UUID UNIQUE REFERENCES public.subscription_deliveries(id) ON DELETE CASCADE,
  order_id UUID UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  delivery_address TEXT NOT NULL,
  area_name TEXT,
  milk_type TEXT NOT NULL,
  quantity NUMERIC(10, 3) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  delivery_status TEXT NOT NULL DEFAULT 'scheduled' CHECK (
    delivery_status IN ('scheduled', 'packed', 'out_for_delivery', 'delivered', 'skipped', 'cancelled')
  ),
  remarks TEXT,
  delivered_at TIMESTAMPTZ,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delivery_records_date_shift ON public.delivery_records(delivery_date DESC, shift);
CREATE INDEX IF NOT EXISTS idx_delivery_records_status ON public.delivery_records(delivery_status);

CREATE TRIGGER trg_delivery_records_updated_at
  BEFORE UPDATE ON public.delivery_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Idempotent server-side RPC to generate daily deliveries from active subscriptions & confirmed orders
-- Safe to run via pg_cron, Supabase Edge Function, or admin button without duplicating records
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
  v_dow INTEGER;
  v_dom INTEGER;
  v_current_price NUMERIC(12, 2);
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Unauthorized: admin or scheduled server access required';
  END IF;

  v_dow := EXTRACT(DOW FROM p_target_date)::INTEGER; -- 0=Sunday .. 6=Saturday
  v_dom := EXTRACT(DAY FROM p_target_date)::INTEGER;

  -- A. Process active subscriptions for p_target_date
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
  LOOP
    v_current_price := NULL;
    -- Frequency check
    IF v_sub.frequency = 'weekly' AND v_sub.weekly_days IS NOT NULL AND NOT (v_dow = ANY(v_sub.weekly_days)) THEN
      CONTINUE;
    END IF;
    IF v_sub.frequency = 'monthly' AND EXTRACT(DAY FROM v_sub.start_date)::INTEGER <> v_dom THEN
      CONTINUE;
    END IF;

    -- Determine live product price if linked, fallback to subscription rate
    IF v_sub.product_id IS NOT NULL THEN
      SELECT price_per_unit INTO v_current_price FROM public.products WHERE id = v_sub.product_id;
    END IF;
    v_current_price := COALESCE(v_current_price, v_sub.price_per_litre);

    IF v_sub.delivery_shift = 'both' THEN
      v_shifts := ARRAY['morning', 'evening'];
    ELSE
      v_shifts := ARRAY[v_sub.delivery_shift];
    END IF;

    FOREACH v_shift IN ARRAY v_shifts
    LOOP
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

        -- Allocate inventory once per subscription delivery
        INSERT INTO public.inventory_movements (
          movement_date, shift, milk_type, product_id, movement_type,
          quantity_change, reference_type, reference_id, notes
        ) VALUES (
          p_target_date, v_shift, v_sub.milk_type, v_sub.product_id, 'subscription_allocation',
          -v_sub.daily_quantity, 'subscription_delivery', v_sub_del_id,
          'Allocated for subscription ' || v_sub.subscription_code
        )
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END LOOP;

  -- B. Sync non-cancelled online orders scheduled for p_target_date into delivery_records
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
    'order_deliveries_synced', v_created_orders
  );
END;
$$;

-- Admin RPC to mark delivery status and keep subscription_deliveries, orders, and ledger consistent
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

  UPDATE public.delivery_records
  SET delivery_status = p_new_status,
      remarks = COALESCE(p_remarks, remarks),
      delivered_at = CASE WHEN p_new_status = 'delivered' THEN NOW() ELSE delivered_at END,
      updated_by = public.current_profile_id()
  WHERE id = p_delivery_record_id;

  IF v_rec.source_type = 'subscription' AND v_rec.subscription_delivery_id IS NOT NULL THEN
    UPDATE public.subscription_deliveries
    SET status = p_new_status,
        remarks = COALESCE(p_remarks, remarks)
    WHERE id = v_rec.subscription_delivery_id;
  ELSIF v_rec.source_type = 'order' AND v_rec.order_id IS NOT NULL THEN
    UPDATE public.orders
    SET order_status = CASE p_new_status
      WHEN 'delivered' THEN 'delivered'
      WHEN 'out_for_delivery' THEN 'out_for_delivery'
      WHEN 'packed' THEN 'preparing'
      WHEN 'cancelled' THEN 'cancelled'
      ELSE order_status
    END
    WHERE id = v_rec.order_id;
  END IF;
END;
$$;

-- Customer or Admin RPC to request/apply subscription pause, resume, cancel, or quantity update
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
BEGIN
  v_profile_id := public.current_profile_id();
  SELECT * INTO v_sub FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found';
  END IF;

  IF NOT public.is_admin() AND v_sub.customer_id <> v_profile_id THEN
    RAISE EXCEPTION 'Unauthorized to modify this subscription';
  END IF;

  IF p_action = 'approve' THEN
    IF NOT public.is_admin() THEN RAISE EXCEPTION 'Only admin can approve'; END IF;
    UPDATE public.subscriptions SET status = 'active' WHERE id = p_subscription_id;
  ELSIF p_action = 'pause' THEN
    UPDATE public.subscriptions
    SET status = 'paused',
        paused_from = COALESCE(p_effective_date, CURRENT_DATE),
        paused_until = p_paused_until
    WHERE id = p_subscription_id;
  ELSIF p_action = 'resume' THEN
    UPDATE public.subscriptions
    SET status = 'active',
        paused_from = NULL,
        paused_until = NULL
    WHERE id = p_subscription_id;
  ELSIF p_action = 'cancel' THEN
    UPDATE public.subscriptions
    SET status = 'cancelled',
        end_date = COALESCE(p_effective_date, CURRENT_DATE)
    WHERE id = p_subscription_id;
  ELSIF p_action = 'update_quantity' THEN
    IF p_new_quantity IS NULL OR p_new_quantity <= 0 THEN
      RAISE EXCEPTION 'Valid quantity required';
    END IF;
    UPDATE public.subscriptions
    SET daily_quantity = p_new_quantity
    WHERE id = p_subscription_id;
  ELSIF p_action = 'update_address' THEN
    IF p_new_address IS NULL OR LENGTH(TRIM(p_new_address)) = 0 THEN
      RAISE EXCEPTION 'Valid address required';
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
    COALESCE(p_effective_date, CURRENT_DATE),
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

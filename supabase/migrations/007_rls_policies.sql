-- ============================================================================
-- Migration 007: Comprehensive Row Level Security (RLS) Policies
-- Aminamma Garu Dairy
-- ============================================================================

-- Enable RLS on all tables
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dairy_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promotions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milk_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milk_quality_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.milk_rate_charts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_ledger ENABLE ROW LEVEL SECURITY;

-- 1. Roles: authenticated users can read roles; only admin manages
CREATE POLICY "Read roles" ON public.roles FOR SELECT USING (TRUE);
CREATE POLICY "Admin manage roles" ON public.roles FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 2. Profiles: users read/update own non-privileged profile; admin full access
CREATE POLICY "Users read own profile" ON public.profiles
  FOR SELECT USING (user_id = auth.uid() OR public.is_admin());

CREATE POLICY "Users update own profile" ON public.profiles
  FOR UPDATE USING (user_id = auth.uid())
  WITH CHECK (
    user_id = auth.uid()
    AND role_id = (SELECT role_id FROM public.profiles WHERE user_id = auth.uid())
    AND is_active = (SELECT is_active FROM public.profiles WHERE user_id = auth.uid())
  );

CREATE POLICY "Admin full access profiles" ON public.profiles
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 3. Addresses: customer owns their addresses; admin full access
CREATE POLICY "Customer manage own addresses" ON public.addresses
  FOR ALL USING (profile_id = public.current_profile_id() OR public.is_admin())
  WITH CHECK (profile_id = public.current_profile_id() OR public.is_admin());

-- 4. Dairy Settings: public read; admin write
CREATE POLICY "Public read dairy settings" ON public.dairy_settings FOR SELECT USING (TRUE);
CREATE POLICY "Admin update dairy settings" ON public.dairy_settings
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 5. Audit Logs: admin read only
CREATE POLICY "Admin read audit logs" ON public.audit_logs FOR SELECT USING (public.is_admin());

-- 6. Categories: public read active; admin full access
CREATE POLICY "Public read categories" ON public.categories FOR SELECT USING (is_active = TRUE OR public.is_admin());
CREATE POLICY "Admin manage categories" ON public.categories
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 7. Products: public read; admin full access (customers cannot modify products or prices)
CREATE POLICY "Public read products" ON public.products FOR SELECT USING (TRUE);
CREATE POLICY "Admin manage products" ON public.products
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 8. Promotions: public read active; admin full access
CREATE POLICY "Public read promotions" ON public.promotions FOR SELECT USING (is_active = TRUE OR public.is_admin());
CREATE POLICY "Admin manage promotions" ON public.promotions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 9. Milk Collections, Quality Records, Rate Charts, Inventory Movements: Admin only
CREATE POLICY "Admin manage milk collections" ON public.milk_collections
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Admin manage milk quality" ON public.milk_quality_records
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Admin manage rate charts" ON public.milk_rate_charts
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Admin manage inventory movements" ON public.inventory_movements
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 10. Orders & Order Items: customers read own orders; guests use lookup_guest_order RPC; admin full access
CREATE POLICY "Customer read own orders" ON public.orders
  FOR SELECT USING (customer_id = public.current_profile_id() OR public.is_admin());

CREATE POLICY "Admin manage orders" ON public.orders
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Customer read own order items" ON public.order_items
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_id AND (o.customer_id = public.current_profile_id() OR public.is_admin())
    )
  );

CREATE POLICY "Admin manage order items" ON public.order_items
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 11. Subscriptions, History & Subscription Deliveries
CREATE POLICY "Customer read own subscriptions" ON public.subscriptions
  FOR SELECT USING (customer_id = public.current_profile_id() OR public.is_admin());

CREATE POLICY "Customer create own subscription" ON public.subscriptions
  FOR INSERT WITH CHECK (
    (customer_id = public.current_profile_id() AND status = 'pending_approval')
    OR public.is_admin()
  );

CREATE POLICY "Admin manage subscriptions" ON public.subscriptions
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Customer read own subscription history" ON public.subscription_history
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.subscriptions s
      WHERE s.id = subscription_id AND (s.customer_id = public.current_profile_id() OR public.is_admin())
    )
  );

CREATE POLICY "Admin manage subscription history" ON public.subscription_history
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Customer read own sub deliveries" ON public.subscription_deliveries
  FOR SELECT USING (customer_id = public.current_profile_id() OR public.is_admin());

CREATE POLICY "Admin manage sub deliveries" ON public.subscription_deliveries
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 12. Delivery Records: customer reads own; admin manages
CREATE POLICY "Customer read own delivery records" ON public.delivery_records
  FOR SELECT USING (customer_id = public.current_profile_id() OR public.is_admin());

CREATE POLICY "Admin manage delivery records" ON public.delivery_records
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- 13. Invoices, Invoice Items, Payments, Customer Ledger: customer reads own ONLY; admin manages via RPCs
CREATE POLICY "Customer read own invoices" ON public.invoices
  FOR SELECT USING (customer_id = public.current_profile_id() OR public.is_admin());

CREATE POLICY "Admin manage invoices" ON public.invoices
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Customer read own invoice items" ON public.invoice_items
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.invoices i
      WHERE i.id = invoice_id AND (i.customer_id = public.current_profile_id() OR public.is_admin())
    )
  );

CREATE POLICY "Admin manage invoice items" ON public.invoice_items
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Customer read own payments" ON public.payments
  FOR SELECT USING (customer_id = public.current_profile_id() OR public.is_admin());

CREATE POLICY "Admin manage payments" ON public.payments
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Customer read own ledger" ON public.customer_ledger
  FOR SELECT USING (customer_id = public.current_profile_id() OR public.is_admin());

CREATE POLICY "Admin manage ledger" ON public.customer_ledger
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Grant execute permissions on public RPCs
GRANT EXECUTE ON FUNCTION public.place_order TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_guest_order TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_order_status TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_daily_deliveries TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_delivery_status TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_subscription_state TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_customer_invoice TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_customer_payment TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_inventory_adjustment TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_customer_balance TO authenticated;

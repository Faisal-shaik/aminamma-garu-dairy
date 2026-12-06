-- ============================================================================
-- Migration 001: Core Auth, Roles, Profiles, Addresses, Settings & Audit Logs
-- Aminamma Garu Dairy
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Generic updated_at trigger function
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. Roles table
CREATE TABLE IF NOT EXISTS public.roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE CHECK (name IN ('admin', 'staff', 'customer')),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.roles (name, description) VALUES
  ('admin', 'Full dairy business administrator'),
  ('staff', 'Dairy delivery and collection staff'),
  ('customer', 'Registered dairy customer')
ON CONFLICT (name) DO NOTHING;

-- 2. Profiles table (extends auth.users, also supports admin-added walk-in/offline customers with user_id NULL)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  customer_code TEXT UNIQUE NOT NULL DEFAULT ('AGD-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 6))),
  role_id UUID NOT NULL REFERENCES public.roles(id),
  full_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  alt_mobile TEXT,
  email TEXT,
  customer_type TEXT NOT NULL DEFAULT 'regular' CHECK (customer_type IN ('regular', 'subscription', 'one_time')),
  preferred_language TEXT NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'te')),
  house_no TEXT,
  street TEXT,
  village TEXT,
  town TEXT,
  city TEXT,
  district TEXT,
  state TEXT DEFAULT 'Andhra Pradesh',
  pincode TEXT,
  landmark TEXT,
  google_maps_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_user_id ON public.profiles(user_id);
CREATE INDEX IF NOT EXISTS idx_profiles_mobile ON public.profiles(mobile);
CREATE INDEX IF NOT EXISTS idx_profiles_role_id ON public.profiles(role_id);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Helper function: check if current authenticated user is admin
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN public.roles r ON r.id = p.role_id
    WHERE p.user_id = auth.uid()
      AND r.name = 'admin'
      AND p.is_active = TRUE
  );
$$;

-- Helper function: get current authenticated user's profile id
CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE user_id = auth.uid() LIMIT 1;
$$;

-- Trigger: auto-create customer profile when a new user signs up via Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_customer_role_id UUID;
BEGIN
  SELECT id INTO v_customer_role_id FROM public.roles WHERE name = 'customer' LIMIT 1;

  INSERT INTO public.profiles (
    user_id,
    role_id,
    full_name,
    mobile,
    email
  ) VALUES (
    NEW.id,
    v_customer_role_id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', SPLIT_PART(COALESCE(NEW.email, 'Customer'), '@', 1)),
    COALESCE(NEW.raw_user_meta_data->>'mobile', ''),
    NEW.email
  )
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- 3. Addresses table
CREATE TABLE IF NOT EXISTS public.addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT 'Home',
  full_name TEXT NOT NULL,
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
  google_maps_url TEXT,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_addresses_profile_id ON public.addresses(profile_id);

CREATE TRIGGER trg_addresses_updated_at
  BEFORE UPDATE ON public.addresses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Dairy Settings table (singleton config managed by Admin)
CREATE TABLE IF NOT EXISTS public.dairy_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name TEXT NOT NULL DEFAULT 'Aminamma Garu Dairy',
  tagline TEXT NOT NULL DEFAULT 'Pure Freshness, Straight from Our Farm to Your Home.',
  tagline_te TEXT NOT NULL DEFAULT 'మా పొలం నుండి మీ ఇంటికి స్వచ్ఛమైన తాజాదనం.',
  story_title TEXT NOT NULL DEFAULT 'Our Farm & Dairy Story',
  story_content TEXT NOT NULL DEFAULT 'Configure your authentic dairy farm story, livestock care practices, and daily milking routine from the Admin Dairy Information panel.',
  story_content_te TEXT NOT NULL DEFAULT 'అడ్మిన్ డెయిరీ సమాచారం ప్యానెల్ నుండి మీ డెయిరీ కథనాన్ని నవీకరించండి.',
  hygiene_info TEXT NOT NULL DEFAULT 'Clean stainless steel milking equipment, chilled storage, and direct farm-to-doorstep delivery without middlemen.',
  quality_info TEXT NOT NULL DEFAULT 'Fresh milk collected morning and evening from our own buffaloes and cows. Fat and SNF readings are recorded when tested by the dairy.',
  delivery_info TEXT NOT NULL DEFAULT 'Morning shift (5:30 AM - 8:00 AM) and Evening shift (5:00 PM - 7:30 PM) home delivery.',
  contact_phone TEXT NOT NULL DEFAULT '',
  whatsapp_number TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  business_address TEXT NOT NULL DEFAULT '',
  google_maps_url TEXT DEFAULT '',
  upi_id TEXT DEFAULT '',
  default_delivery_charge NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  free_delivery_threshold NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
  morning_shift_label TEXT NOT NULL DEFAULT '5:30 AM - 8:00 AM',
  evening_shift_label TEXT NOT NULL DEFAULT '5:00 PM - 7:30 PM',
  public_app_url TEXT NOT NULL DEFAULT '',
  hero_image_url TEXT DEFAULT '/images/hero-dairy.png',
  farm_image_url TEXT DEFAULT '/images/farm-story.png',
  show_stock_to_customers BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.dairy_settings (business_name)
SELECT 'Aminamma Garu Dairy'
WHERE NOT EXISTS (SELECT 1 FROM public.dairy_settings);

CREATE TRIGGER trg_dairy_settings_updated_at
  BEFORE UPDATE ON public.dairy_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Audit Logs table
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID,
  old_values JSONB,
  new_values JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs(created_at DESC);

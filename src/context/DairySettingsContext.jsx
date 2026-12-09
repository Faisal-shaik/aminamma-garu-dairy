import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { normalizeSocialBusinessLinks } from '../utils/socialLinks';

const defaultSettings = {
  business_name: 'Aminamma Gari Dairy',
  tagline: 'Pure Freshness, Straight from Our Farm to Your Home.',
  tagline_te: 'మా పొలం నుండి మీ ఇంటికి స్వచ్ఛమైన తాజాదనం.',
  story_title: 'Our Farm & Dairy Story',
  story_content:
    'Aminamma Gari Dairy collects fresh milk every morning and evening from our own farm buffaloes and cows, delivering directly to local families.',
  story_content_te:
    'అమ్మినమ్మ గారి డెయిరీ మా సొంత గేదెలు మరియు ఆవుల నుండి ప్రతిరోజూ ఉదయం మరియు సాయంత్రం తాజా పాలు సేకరించి నేరుగా కుటుంబాలకు అందిస్తుంది.',
  hygiene_info:
    'Clean stainless steel milking vessels, hygienic handling, and timely farm-to-doorstep delivery.',
  quality_info:
    'Pure farm milk without middlemen. Fat and SNF readings are recorded when tested by the dairy.',
  delivery_info:
    'Morning shift (5:30 AM - 8:00 AM) and Evening shift (5:00 PM - 7:30 PM).',
  contact_phone: '9966362530, 9538411434, 9951885199',
  whatsapp_number: '9966362530',
  contact_email: '',
  business_address: '',
  google_maps_url: 'https://www.google.com/maps/dir/?api=1&destination=15.663472,77.475306',
  upi_id: '',
  default_delivery_charge: 0,
  free_delivery_threshold: 0,
  morning_shift_label: '5:30 AM - 8:00 AM',
  evening_shift_label: '5:00 PM - 7:30 PM',
  public_app_url: 'https://dairy-five-omega.vercel.app/',
  hero_image_url: '/images/hero-dairy.png',
  farm_image_url: '/images/farm-story.png',
  show_stock_to_customers: true,
  social_links: [],
};

export const PUBLIC_DAIRY_SETTINGS_COLUMNS = [
  'business_name',
  'tagline',
  'tagline_te',
  'story_title',
  'story_content',
  'story_content_te',
  'hygiene_info',
  'quality_info',
  'delivery_info',
  'contact_phone',
  'whatsapp_number',
  'contact_email',
  'business_address',
  'google_maps_url',
  'default_delivery_charge',
  'free_delivery_threshold',
  'morning_shift_label',
  'evening_shift_label',
  'hero_image_url',
  'farm_image_url',
  'show_stock_to_customers',
];

export const AUTHENTICATED_DAIRY_SETTINGS_COLUMNS = [
  'id',
  ...PUBLIC_DAIRY_SETTINGS_COLUMNS,
  'upi_id',
  'public_app_url',
  'created_at',
  'updated_at',
];

const DairySettingsContext = createContext(null);

export function DairySettingsProvider({ children }) {
  const [settings, setSettings] = useState(defaultSettings);
  const [loading, setLoading] = useState(true);

  const loadSettings = useCallback(async ({ silent = false } = {}) => {
    if (!isSupabaseConfigured || !supabase) {
      if (!silent) setLoading(false);
      return null;
    }
    try {
      let isAuthenticated = false;
      if (supabase.auth?.getSession) {
        const { data: sessionData } = await supabase.auth.getSession();
        isAuthenticated = Boolean(sessionData?.session?.user);
      }
      const columns = (
        isAuthenticated
          ? AUTHENTICATED_DAIRY_SETTINGS_COLUMNS
          : PUBLIC_DAIRY_SETTINGS_COLUMNS
      ).join(', ');
      const { data, error } = await supabase
        .from('dairy_settings')
        .select(columns)
        .limit(1)
        .maybeSingle();
      if (!error && data) {
        let mergedLinks = [];
        try {
          const { data: linkRow, error: linkErr } = await supabase
            .from('dairy_settings')
            .select('social_links')
            .limit(1)
            .maybeSingle();
          if (!linkErr && linkRow && Array.isArray(linkRow.social_links)) {
            mergedLinks = normalizeSocialBusinessLinks(linkRow.social_links);
          }
        } catch {
          // Safe fallback if dairy_settings.social_links migration is not yet applied
        }
        const merged = { ...defaultSettings, ...data, social_links: mergedLinks };
        setSettings(merged);
        return merged;
      }
    } catch (err) {
      console.error('Failed to load dairy settings:', err);
    } finally {
      if (!silent) setLoading(false);
    }
    return null;
  }, []);

  useEffect(() => {
    loadSettings();
    const authSub = supabase?.auth?.onAuthStateChange?.((event) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        loadSettings();
      }
    });
    return () => {
      authSub?.data?.subscription?.unsubscribe?.();
    };
  }, [loadSettings]);

  return (
    <DairySettingsContext.Provider value={{ settings, loading, refreshSettings: loadSettings }}>
      {children}
    </DairySettingsContext.Provider>
  );
}

export function useDairySettings() {
  const ctx = useContext(DairySettingsContext);
  if (!ctx) throw new Error('useDairySettings must be used within DairySettingsProvider');
  return ctx;
}

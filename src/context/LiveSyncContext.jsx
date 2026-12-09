import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { getCategories, getProducts, getPromotions } from '../services/catalogService';
import { useDairySettings } from './DairySettingsContext';
import { useCart } from './CartContext';
import { useToast } from './ToastContext';
import { useLanguage } from './LanguageContext';
import { subscribePublicStorefrontRealtime } from '../utils/liveSyncHelpers';

const LiveSyncContext = createContext(null);
const MIN_REFRESH_GAP_MS = 4000;

export function LiveSyncProvider({ children }) {
  const { refreshSettings } = useDairySettings();
  const { syncWithLiveProducts } = useCart();
  const { toast } = useToast();
  const { t } = useLanguage();

  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [promotions, setPromotions] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [realtimeStatus, setRealtimeStatus] = useState('idle');

  const inFlightRef = useRef(null);
  const lastFetchedAtRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);

  const refreshStorefrontData = useCallback(
    async ({ force = false, silent = false, includeSettings = true } = {}) => {
      if (!isSupabaseConfigured || !supabase) {
        setCatalogLoading(false);
        return null;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!hasLoadedOnceRef.current) setCatalogLoading(false);
        return null;
      }

      const now = Date.now();
      if (!force && inFlightRef.current) {
        return inFlightRef.current;
      }
      if (!force && hasLoadedOnceRef.current && now - lastFetchedAtRef.current < MIN_REFRESH_GAP_MS) {
        return null;
      }

      if (!silent && !hasLoadedOnceRef.current) {
        setCatalogLoading(true);
      }

      const promise = (async () => {
        try {
          const [catData, prodData, promoData] = await Promise.all([
            getCategories(),
            getProducts({ onlyAvailable: false }),
            getPromotions(true),
            includeSettings ? refreshSettings({ silent: true }) : Promise.resolve(null),
          ]);

          setCategories(catData);
          setProducts(prodData);
          setPromotions(promoData);
          syncWithLiveProducts(prodData);
          setCatalogError(false);
          setLastSyncedAt(Date.now());
          lastFetchedAtRef.current = Date.now();
          hasLoadedOnceRef.current = true;
          return { categories: catData, products: prodData, promotions: promoData };
        } catch (err) {
          console.error('Live storefront sync failed:', err);
          if (!hasLoadedOnceRef.current) {
            setCatalogError(true);
          }
          return null;
        } finally {
          inFlightRef.current = null;
          setCatalogLoading(false);
        }
      })();

      inFlightRef.current = promise;
      return promise;
    },
    [refreshSettings, syncWithLiveProducts]
  );

  useEffect(() => {
    refreshStorefrontData({ force: true });

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      refreshStorefrontData({ silent: true });
    };

    const handleOnline = () => {
      refreshStorefrontData({ force: true, silent: true }).then((res) => {
        if (res) {
          toast.info(t('pwa.backOnline'));
        }
      });
    };

    document?.addEventListener?.('visibilitychange', handleResume);
    window?.addEventListener?.('focus', handleResume);
    window?.addEventListener?.('pageshow', handleResume);
    window?.addEventListener?.('online', handleOnline);

    let realtimeTimer = null;
    const unsubscribeRealtime = isSupabaseConfigured && supabase
      ? subscribePublicStorefrontRealtime({
          supabaseClient: supabase,
          onStatus: setRealtimeStatus,
          onTableChange: (table) => {
            if (realtimeTimer) clearTimeout(realtimeTimer);
            realtimeTimer = setTimeout(() => {
              if (table === 'dairy_settings') {
                refreshSettings({ silent: true });
              } else {
                refreshStorefrontData({ force: true, silent: true, includeSettings: false });
              }
            }, 350);
          },
        })
      : () => {};

    return () => {
      if (realtimeTimer) clearTimeout(realtimeTimer);
      document?.removeEventListener?.('visibilitychange', handleResume);
      window?.removeEventListener?.('focus', handleResume);
      window?.removeEventListener?.('pageshow', handleResume);
      window?.removeEventListener?.('online', handleOnline);
      unsubscribeRealtime();
    };
  }, [refreshStorefrontData, refreshSettings, toast, t]);

  return (
    <LiveSyncContext.Provider
      value={{
        products,
        categories,
        promotions,
        catalogLoading,
        catalogError,
        lastSyncedAt,
        realtimeStatus,
        refreshStorefrontData,
      }}
    >
      {children}
    </LiveSyncContext.Provider>
  );
}

export function useLiveSync() {
  const ctx = useContext(LiveSyncContext);
  if (!ctx) throw new Error('useLiveSync must be used within LiveSyncProvider');
  return ctx;
}

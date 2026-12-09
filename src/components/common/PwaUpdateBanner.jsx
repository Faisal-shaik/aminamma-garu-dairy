import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { RefreshCw, Sparkles, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { createPwaUpdateManager, isSensitiveTransactionRoute } from '../../utils/pwaUpdate';

/**
 * Listens for service-worker updates across browser tabs and installed PWAs,
 * showing a clear, non-disruptive prompt without losing cart or form data.
 */
export function PwaUpdateBanner() {
  const { t } = useLanguage();
  const location = useLocation();
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [dismissedForNow, setDismissedForNow] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [updateFailed, setUpdateFailed] = useState(false);
  const managerRef = useRef(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return undefined;
    }

    let active = true;
    import('virtual:pwa-register')
      .then(({ registerSW }) => {
        if (!active) return;
        const mgr = createPwaUpdateManager({
          registerSWImpl: registerSW,
          onNeedRefresh: () => {
            if (!active) return;
            setUpdateAvailable(true);
            setDismissedForNow(false);
            setUpdateFailed(false);
          },
        });
        managerRef.current = mgr;
        mgr.start();
      })
      .catch(() => {
        // Fallback silently in environments without PWA virtual module (e.g. unit tests / older browsers)
      });

    return () => {
      active = false;
      managerRef.current?.destroy?.();
      managerRef.current = null;
    };
  }, []);

  if (!updateAvailable || dismissedForNow) return null;

  const isBusyRoute = isSensitiveTransactionRoute(location.pathname);

  const handleUpdateNow = async () => {
    if (updating) return;
    setUpdating(true);
    setUpdateFailed(false);
    const ok = await managerRef.current?.applyUpdate?.();
    if (!ok) {
      setUpdating(false);
      setUpdateFailed(true);
    }
  };

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label={t('pwa.updateTitle')}
      className="fixed bottom-20 md:bottom-5 right-3 left-3 sm:left-auto sm:right-5 sm:max-w-md z-50 no-print animate-fade-up"
    >
      <div className="rounded-2xl bg-[#102B24] text-[#F8F5EC] border border-[#B8754B]/45 shadow-2xl p-4 space-y-3">
        <div className="flex items-start gap-3">
          <div className="h-9 w-9 rounded-xl bg-[#B8754B]/20 border border-[#B8754B]/40 text-[#E8B890] flex items-center justify-center shrink-0">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-display text-sm font-bold text-white leading-snug">
              {t('pwa.updateTitle')}
            </p>
            <p className="text-xs text-[#DCE7D9] mt-0.5 leading-relaxed">
              {isBusyRoute ? t('pwa.checkoutSafeNote') : t('pwa.updateDesc')}
            </p>
            {updateFailed && (
              <p className="text-xs text-amber-300 mt-1 font-medium">
                {t('pwa.updateFallback')}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setDismissedForNow(true)}
            disabled={updating}
            aria-label={t('pwa.later')}
            className="p-1.5 rounded-lg text-[#DCE7D9]/70 hover:text-white hover:bg-white/10 cursor-pointer shrink-0 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => setDismissedForNow(true)}
            disabled={updating}
            className="rounded-xl border border-white/20 px-3.5 py-2 text-xs font-semibold text-[#F8F5EC] hover:bg-white/10 cursor-pointer disabled:opacity-50"
          >
            {t('pwa.later')}
          </button>
          <button
            type="button"
            onClick={handleUpdateNow}
            disabled={updating}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#B8754B] hover:bg-[#a6663e] px-4 py-2 text-xs font-bold text-white shadow-xs transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${updating ? 'animate-spin' : ''}`} />
            {updating ? t('pwa.updating') : t('pwa.updateNow')}
          </button>
        </div>
      </div>
    </aside>
  );
}

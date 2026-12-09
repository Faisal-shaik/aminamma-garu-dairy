import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ExternalLink, MapPin } from 'lucide-react';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useLanguage } from '../../context/LanguageContext';
import { getDairyLocations } from '../../utils/dairyContact';

/**
 * Prominent top-bar location menu allowing customers on desktop, mobile, and PWA
 * to open Google Maps directions for Dairy Farm or Product Selling Location.
 */
export function LocationMenu() {
  const { settings } = useDairySettings();
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const menuRef = useRef(null);

  const locations = getDairyLocations({
    configuredFarmUrl: settings?.google_maps_url,
  });

  useEffect(() => {
    if (!open) return undefined;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('nav.ourLocations')}
        className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B5E20]/20 bg-[#E6F3E6]/75 hover:bg-[#E6F3E6] px-2.5 sm:px-3 min-h-9 py-1.5 text-xs sm:text-sm font-semibold text-[#143D18] transition cursor-pointer shrink-0"
      >
        <MapPin className="h-4 w-4 text-[#1B5E20] shrink-0" />
        <span className="hidden sm:inline">{t('nav.ourLocations')}</span>
        <span className="sm:hidden">{t('nav.locationsShort')}</span>
        <ChevronDown className={`h-3.5 w-3.5 text-[#1B5E20] transition ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('nav.ourLocations')}
          className="fixed inset-x-3 top-[4.25rem] sm:inset-x-auto sm:top-full sm:absolute sm:right-0 z-50 sm:mt-2 sm:w-72 rounded-2xl border border-[#1B5E20]/15 bg-[#FFFDF8] p-2 shadow-xl"
        >
          <p className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wide text-[#5A645A]">
            {t('nav.ourLocations')}
          </p>
          <div className="space-y-1">
            {locations.map((loc) => (
              <a
                key={loc.id}
                role="menuitem"
                href={loc.directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setOpen(false)}
                className="flex items-start justify-between gap-2 rounded-xl px-3 py-2.5 hover:bg-[#E6F3E6]/70 transition"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <MapPin className="h-4 w-4 text-[#1B5E20] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <span className="block text-sm font-bold text-[#143D18]">
                      {t(loc.labelKey)}
                    </span>
                    <span className="block text-xs text-[#5A645A]">
                      {t('nav.openGoogleMaps')}
                    </span>
                  </div>
                </div>
                <ExternalLink className="h-3.5 w-3.5 text-[#1B5E20] shrink-0 mt-1" />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

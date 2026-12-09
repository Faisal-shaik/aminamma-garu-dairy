import { Languages } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';

export function LanguageSwitcher({ compact = false }) {
  const { language, toggleLanguage } = useLanguage();

  return (
    <button
      type="button"
      onClick={toggleLanguage}
      aria-label="Switch language between English and Telugu"
      className="inline-flex items-center gap-1.5 rounded-full border border-[#173D32]/20 bg-white px-2.5 sm:px-3 min-h-9 py-1.5 text-xs font-semibold text-[#102B24] shadow-xs hover:bg-[#DCE7D9]/45 transition cursor-pointer shrink-0"
    >
      <Languages className="h-3.5 w-3.5 text-[#173D32]" />
      {compact ? (
        <span>{language === 'en' ? 'తెలుగు' : 'EN'}</span>
      ) : (
        <span>{language === 'en' ? 'English | తెలుగు' : 'తెలుగు | English'}</span>
      )}
    </button>
  );
}

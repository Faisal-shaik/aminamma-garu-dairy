import { useLanguage } from '../../context/LanguageContext';

export function BrandLogo({ showTagline = false, light = false, size = 'md' }) {
  const { t } = useLanguage();

  const iconSizes = {
    sm: 'h-9 w-9',
    md: 'h-11 w-11',
    lg: 'h-14 w-14',
  };

  return (
    <div className="inline-flex items-center gap-2 sm:gap-3 select-none min-w-0 max-w-full">
      <div
        className={`${iconSizes[size] || iconSizes.md} rounded-2xl bg-[#1B5E20] p-1.5 shadow-sm ring-1 ring-[#F6C945]/40 flex items-center justify-center shrink-0`}
      >
        <svg viewBox="0 0 64 64" fill="none" className="w-full h-full">
          <circle cx="32" cy="32" r="27" fill="#FAF6EE" fillOpacity="0.1" stroke="#F6C945" strokeWidth="1.5" />
          <path
            d="M32 10C32 10 19 25.5 19 35.5C19 42.68 24.82 48.5 32 48.5C39.18 48.5 45 42.68 45 35.5C45 25.5 32 10 32 10Z"
            fill="#FFFDF8"
          />
          <path
            d="M25 31.5C25 28.2 27.8 26 32 26C36.2 26 39 28.2 39 31.5"
            stroke="#1B5E20"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
          <path d="M22.2 27.6C24 29.5 26 30.6 28.2 30.2" stroke="#F6C945" strokeWidth="2.3" strokeLinecap="round" />
          <path d="M41.8 27.6C40 29.5 38 30.6 35.8 30.2" stroke="#F6C945" strokeWidth="2.3" strokeLinecap="round" />
          <circle cx="29.3" cy="34.8" r="1.4" fill="#1B5E20" />
          <circle cx="34.7" cy="34.8" r="1.4" fill="#1B5E20" />
          <path d="M29 39.8C30.6 41.3 33.4 41.3 35 39.8" stroke="#1B5E20" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M41.5 17C44.5 16 47.5 17.5 47.5 20.5C44.5 21.5 41.5 20 41.5 17Z" fill="#F6C945" />
        </svg>
      </div>
      <div className="leading-tight min-w-0">
        <span
          className={`block font-display font-bold tracking-tight truncate ${
            size === 'lg' ? 'text-xl sm:text-2xl' : size === 'sm' ? 'text-sm sm:text-base' : 'text-base sm:text-lg'
          } ${light ? 'text-white' : 'text-[#143D18]'}`}
        >
          {t('brandName')}
        </span>
        {showTagline && (
          <span className={`block text-xs mt-0.5 leading-snug ${light ? 'text-emerald-100/90' : 'text-[#5A645A]'}`}>
            {t('tagline')}
          </span>
        )}
      </div>
    </div>
  );
}

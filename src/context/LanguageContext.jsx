import { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { en } from '../translations/en';
import { te } from '../translations/te';

const translations = { en, te };
const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const [language, setLanguage] = useState(() => {
    try {
      const saved = localStorage.getItem('agd_language');
      return saved === 'te' ? 'te' : 'en';
    } catch {
      return 'en';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('agd_language', language);
    } catch {
      // Ignore storage errors
    }
    document.documentElement.lang = language === 'te' ? 'te' : 'en';
  }, [language]);

  const toggleLanguage = useCallback(() => {
    setLanguage((prev) => (prev === 'en' ? 'te' : 'en'));
  }, []);

  const t = useCallback(
    (path, fallback) => {
      const keys = path.split('.');
      let current = translations[language] || translations.en;
      for (const k of keys) {
        if (current && Object.prototype.hasOwnProperty.call(current, k)) {
          current = current[k];
        } else {
          current = undefined;
          break;
        }
      }
      if (current !== undefined) return current;

      // Fallback to English
      let enVal = translations.en;
      for (const k of keys) {
        if (enVal && Object.prototype.hasOwnProperty.call(enVal, k)) {
          enVal = enVal[k];
        } else {
          enVal = undefined;
          break;
        }
      }
      return enVal !== undefined ? enVal : fallback || path;
    },
    [language]
  );

  return (
    <LanguageContext.Provider value={{ language, setLanguage, toggleLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used within LanguageProvider');
  return ctx;
}

import { useState, useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Home,
  ShoppingBag,
  ShoppingCart,
  PackageCheck,
  User,
  CalendarSync,
  ShieldCheck,
  Phone,
  MapPin,
  Download,
  Menu,
  X,
  LogOut,
  LogIn,
  MessageCircle,
} from 'lucide-react';
import { BrandLogo } from '../components/common/BrandLogo';
import { LanguageSwitcher } from '../components/common/LanguageSwitcher';
import { LocationMenu } from '../components/common/LocationMenu';
import { SocialBusinessLinks } from '../components/common/SocialBusinessLinks';
import { SetupBanner } from '../components/common/SetupBanner';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useDairySettings } from '../context/DairySettingsContext';
import { buildWhatsAppUrl } from '../utils/formatters';
import {
  DAIRY_COORDINATES,
  SELLING_LOCATION_COORDINATES,
  buildTelUrl,
  getMergedContactNumbers,
  getPrimaryWhatsAppNumber,
  getDirectionsUrl,
} from '../utils/dairyContact';

export function CustomerLayout() {
  const { t } = useLanguage();
  const { user, isAdmin, signOut } = useAuth();
  const { itemCount } = useCart();
  const { settings } = useDairySettings();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const location = useLocation();

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const goOffline = () => setIsOffline(true);
    const goOnline = () => setIsOffline(false);
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
    };
  }, []);

  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const navLinkClass = ({ isActive }) =>
    `text-sm font-semibold transition px-3 py-2 rounded-xl ${
      isActive ? 'bg-[#E6F3E6] text-[#143D18]' : 'text-[#262A26] hover:bg-[#F2F8F2] hover:text-[#1B5E20]'
    }`;

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF6EE] pb-24 md:pb-0">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 rounded-xl bg-[#143D18] px-4 py-2 text-xs font-bold text-white"
      >
        Skip to main content
      </a>
      <SetupBanner />
      {isOffline && (
        <div
          role="status"
          className="bg-amber-100 border-b border-amber-300 px-4 py-2 text-center text-xs font-semibold text-amber-950 no-print"
        >
          You are currently offline. Live product availability, orders, and account updates require an internet connection.
        </div>
      )}

      {/* Desktop & Mobile Top Header */}
      <header className="sticky top-0 z-40 border-b border-[#1B5E20]/10 bg-[#FFFDF8]/95 backdrop-blur-md no-print">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <Link to="/" className="min-w-0 flex-1 md:flex-initial">
            <BrandLogo size="sm" />
          </Link>

          {/* Desktop Navigation */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
            <NavLink to="/" end className={navLinkClass}>
              {t('nav.home')}
            </NavLink>
            <NavLink to="/products" className={navLinkClass}>
              {t('nav.products')}
            </NavLink>
            <NavLink to="/subscriptions" className={navLinkClass}>
              {t('nav.subscriptions')}
            </NavLink>
            <NavLink to="/about" className={navLinkClass}>
              {t('nav.about')}
            </NavLink>
            <NavLink to="/track-order" className={navLinkClass}>
              {t('nav.trackOrder')}
            </NavLink>
          </nav>

          {/* Right Actions */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallPwa}
                className="hidden sm:inline-flex items-center gap-1.5 rounded-full bg-[#F6C945] px-3 py-1.5 text-xs font-bold text-[#143D18] hover:bg-amber-300 transition cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Install App
              </button>
            )}

            <LocationMenu />

            <LanguageSwitcher compact />

            <Link
              to="/cart"
              className="relative hidden md:inline-flex items-center gap-1.5 rounded-xl border border-[#1B5E20]/15 bg-white px-3 py-2 text-sm font-semibold text-[#143D18] hover:bg-[#F2F8F2] transition"
            >
              <ShoppingCart className="h-4 w-4 text-[#1B5E20]" />
              <span>{t('nav.cart')}</span>
              {itemCount > 0 && (
                <span className="ml-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#1B5E20] px-1.5 text-[11px] font-bold text-white">
                  {itemCount}
                </span>
              )}
            </Link>

            {isAdmin && (
              <Link
                to="/admin"
                className="hidden lg:inline-flex items-center gap-1.5 rounded-xl bg-[#143D18] px-3 py-2 text-xs font-semibold text-[#F6C945] hover:bg-[#1B5E20] transition"
              >
                <ShieldCheck className="h-4 w-4" />
                {t('nav.adminPortal')}
              </Link>
            )}

            {user ? (
              <div className="hidden md:flex items-center gap-2">
                <Link
                  to="/account"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B5E20] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#143D18] transition"
                >
                  <User className="h-4 w-4" />
                  <span>{t('nav.profile')}</span>
                </Link>
                <button
                  type="button"
                  onClick={signOut}
                  className="text-xs font-semibold text-[#5A645A] hover:text-red-700 px-2 py-1.5 cursor-pointer"
                >
                  {t('nav.logout')}
                </button>
              </div>
            ) : (
              <div className="hidden md:flex items-center gap-2">
                <Link
                  to="/login"
                  className="rounded-xl bg-[#1B5E20] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143D18] transition"
                >
                  {t('nav.login')}
                </Link>
              </div>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden min-h-9 min-w-9 p-2 rounded-xl border border-[#1B5E20]/15 bg-white text-[#143D18] flex items-center justify-center cursor-pointer"
              aria-label="Toggle menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer Menu */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-[#1B5E20]/10 bg-[#FFFDF8] px-4 py-3 space-y-1">
            <Link
              to="/subscriptions"
              onClick={() => setMobileMenuOpen(false)}
              className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#143D18] hover:bg-[#E6F3E6]"
            >
              <CalendarSync className="h-4 w-4" />
              {t('nav.subscriptions')}
            </Link>
            <Link
              to="/about"
              onClick={() => setMobileMenuOpen(false)}
              className="block rounded-xl px-3 py-2.5 text-sm font-semibold text-[#143D18] hover:bg-[#E6F3E6]"
            >
              {t('nav.about')}
            </Link>
            <Link
              to="/track-order"
              onClick={() => setMobileMenuOpen(false)}
              className="block rounded-xl px-3 py-2.5 text-sm font-semibold text-[#143D18] hover:bg-[#E6F3E6]"
            >
              {t('nav.trackOrder')}
            </Link>
            {isAdmin && (
              <Link
                to="/admin"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2 rounded-xl bg-[#143D18] px-3 py-2.5 text-sm font-semibold text-[#F6C945]"
              >
                <ShieldCheck className="h-4 w-4" />
                {t('nav.adminPortal')}
              </Link>
            )}
            {installPrompt && (
              <button
                type="button"
                onClick={handleInstallPwa}
                className="w-full flex items-center gap-2 rounded-xl bg-[#F6C945] px-3 py-2.5 text-sm font-bold text-[#143D18]"
              >
                <Download className="h-4 w-4" />
                Install Aminamma Gari Dairy App
              </button>
            )}
            <div className="pt-2 mt-2 border-t border-[#1B5E20]/10">
              {user ? (
                <div className="space-y-1">
                  <Link
                    to="/account"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-[#143D18] hover:bg-[#E6F3E6]"
                  >
                    <User className="h-4 w-4" />
                    {t('nav.profile')}
                  </Link>
                  <button
                    type="button"
                    onClick={async () => {
                      setMobileMenuOpen(false);
                      await signOut();
                    }}
                    className="w-full flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    {t('nav.logout')}
                  </button>
                </div>
              ) : (
                <Link
                  to="/login"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center gap-2 rounded-xl bg-[#1B5E20] px-3 py-2.5 text-sm font-semibold text-white"
                >
                  <LogIn className="h-4 w-4" />
                  {t('nav.login')}
                </Link>
              )}
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main id="main-content" className="flex-1">
        <Outlet />
      </main>

      {/* Footer */}
      <footer className="bg-[#143D18] text-emerald-50 border-t border-emerald-900 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 grid grid-cols-1 md:grid-cols-4 gap-8">
          <div className="md:col-span-2 space-y-3">
            <BrandLogo light showTagline />
            <p className="text-sm text-emerald-100/80 max-w-md leading-relaxed">
              {settings.story_content}
            </p>
            <SocialBusinessLinks variant="dark" className="pt-2" />
          </div>
          <div className="space-y-2.5">
            <h4 className="font-display font-bold text-[#F6C945]">Quick Links</h4>
            <ul className="space-y-1.5 text-sm text-emerald-100/85">
              <li><Link to="/products" className="hover:text-white">{t('nav.products')}</Link></li>
              <li><Link to="/subscriptions" className="hover:text-white">{t('nav.subscriptions')}</Link></li>
              <li><Link to="/track-order" className="hover:text-white">{t('nav.trackOrder')}</Link></li>
              <li><Link to="/about" className="hover:text-white">{t('nav.about')}</Link></li>
              <li><Link to="/admin/login" className="hover:text-[#F6C945]">Admin Portal Login</Link></li>
            </ul>
          </div>
          <div className="space-y-2.5">
            <h4 className="font-display font-bold text-[#F6C945]">{t('home.contactTitle')}</h4>
            <div className="space-y-2 text-sm text-emerald-100/85">
              <div className="flex items-start gap-2">
                <Phone className="h-4 w-4 text-[#F6C945] shrink-0 mt-1" />
                <div className="flex flex-wrap gap-x-3 gap-y-1">
                  {getMergedContactNumbers(settings.contact_phone).map((phone) => (
                    <a
                      key={phone}
                      href={buildTelUrl(phone)}
                      className="hover:text-[#F6C945] underline-offset-2 hover:underline"
                    >
                      {phone}
                    </a>
                  ))}
                </div>
              </div>
              <p className="flex items-start gap-2 text-xs text-emerald-100/85">
                <MapPin className="h-4 w-4 text-[#F6C945] shrink-0 mt-0.5" />
                <span>
                  <span className="block font-semibold text-white">Dairy Farm</span>
                  <a
                    href={getDirectionsUrl(settings.google_maps_url, DAIRY_COORDINATES)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#F6C945] underline"
                  >
                    {t('nav.openGoogleMaps')}
                  </a>
                </span>
              </p>
              <p className="flex items-start gap-2 text-xs text-emerald-100/85">
                <MapPin className="h-4 w-4 text-[#F6C945] shrink-0 mt-0.5" />
                <span>
                  <span className="block font-semibold text-white">
                    {SELLING_LOCATION_COORDINATES.name}
                  </span>
                  <a
                    href={SELLING_LOCATION_COORDINATES.directionsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#F6C945] underline"
                  >
                    {t('nav.openGoogleMaps')}
                  </a>
                </span>
              </p>
              <a
                href={buildWhatsAppUrl(
                  getPrimaryWhatsAppNumber(settings.whatsapp_number),
                  'Hello Aminamma Gari Dairy, I would like to inquire about fresh milk delivery.'
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition"
              >
                <MessageCircle className="h-3.5 w-3.5" /> WhatsApp Dairy
              </a>
              <p className="text-xs text-emerald-200/75 pt-1">
                Morning: {settings.morning_shift_label} <br />
                Evening: {settings.evening_shift_label}
              </p>
            </div>
          </div>
        </div>
        <div className="border-t border-emerald-900/80 py-4 text-center text-xs text-emerald-200/70 px-4">
          © {new Date().getFullYear()} {settings.business_name}. All rights reserved.
        </div>
      </footer>

      {/* Mobile Bottom Navigation (Part 19: Home, Products, Cart, My Orders, Profile) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#FFFDF8]/95 backdrop-blur-md border-t border-[#1B5E20]/15 px-1.5 py-1.5 flex items-center justify-around gap-0.5 shadow-[0_-4px_20px_rgba(0,0,0,0.06)] no-print">
        <NavLink
          to="/"
          end
          className={({ isActive }) =>
            `flex-1 min-w-0 flex flex-col items-center gap-0.5 px-1 py-1 rounded-lg text-[10px] sm:text-[11px] font-semibold leading-tight text-center ${
              isActive ? 'text-[#1B5E20]' : 'text-[#5A645A]'
            }`
          }
        >
          <Home className="h-5 w-5 shrink-0" />
          <span className="truncate max-w-full">{t('nav.home')}</span>
        </NavLink>

        <NavLink
          to="/products"
          className={({ isActive }) =>
            `flex-1 min-w-0 flex flex-col items-center gap-0.5 px-1 py-1 rounded-lg text-[10px] sm:text-[11px] font-semibold leading-tight text-center ${
              isActive ? 'text-[#1B5E20]' : 'text-[#5A645A]'
            }`
          }
        >
          <ShoppingBag className="h-5 w-5 shrink-0" />
          <span className="truncate max-w-full">{t('nav.products')}</span>
        </NavLink>

        <NavLink
          to="/cart"
          className={({ isActive }) =>
            `relative flex-1 min-w-0 flex flex-col items-center gap-0.5 px-1 py-1 rounded-lg text-[10px] sm:text-[11px] font-semibold leading-tight text-center ${
              isActive ? 'text-[#1B5E20]' : 'text-[#5A645A]'
            }`
          }
        >
          <ShoppingCart className="h-5 w-5 shrink-0" />
          {itemCount > 0 && (
            <span className="absolute top-0 right-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#1B5E20] px-1 text-[10px] font-bold text-white">
              {itemCount}
            </span>
          )}
          <span className="truncate max-w-full">{t('nav.cart')}</span>
        </NavLink>

        <NavLink
          to={user ? '/account/orders' : '/track-order'}
          className={({ isActive }) =>
            `flex-1 min-w-0 flex flex-col items-center gap-0.5 px-1 py-1 rounded-lg text-[10px] sm:text-[11px] font-semibold leading-tight text-center ${
              isActive ? 'text-[#1B5E20]' : 'text-[#5A645A]'
            }`
          }
        >
          <PackageCheck className="h-5 w-5 shrink-0" />
          <span className="truncate max-w-full">{t('nav.myOrders')}</span>
        </NavLink>

        <NavLink
          to={user ? '/account' : '/login'}
          end
          className={({ isActive }) =>
            `flex-1 min-w-0 flex flex-col items-center gap-0.5 px-1 py-1 rounded-lg text-[10px] sm:text-[11px] font-semibold leading-tight text-center ${
              isActive ? 'text-[#1B5E20]' : 'text-[#5A645A]'
            }`
          }
        >
          <User className="h-5 w-5 shrink-0" />
          <span className="truncate max-w-full">{t('nav.profile')}</span>
        </NavLink>
      </nav>
    </div>
  );
}

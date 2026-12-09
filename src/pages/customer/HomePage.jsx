import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarSync,
  Droplets,
  ShieldCheck,
  Truck,
  Sparkles,
  Phone,
  MapPin,
  Clock,
  Tag,
  MessageCircle,
  Quote,
} from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useLiveSync } from '../../context/LiveSyncContext';
import { ProductCard } from '../../components/products/ProductCard';
import { SocialBusinessLinks } from '../../components/common/SocialBusinessLinks';
import { DairyPicture } from '../../components/common/DairyPicture';
import { LoadingSpinner, EmptyState } from '../../components/common/LoadingSpinner';
import { buildWhatsAppUrl, formatDate } from '../../utils/formatters';
import {
  DAIRY_COORDINATES,
  SELLING_LOCATION_COORDINATES,
  buildTelUrl,
  getMergedContactNumbers,
  getPrimaryWhatsAppNumber,
  getDirectionsUrl,
} from '../../utils/dairyContact';

export function HomePage() {
  const { language, t } = useLanguage();
  const { isAdmin } = useAuth();
  const { settings } = useDairySettings();
  const {
    products,
    promotions,
    catalogLoading: loading,
    catalogError: loadError,
    refreshStorefrontData,
  } = useLiveSync();

  const loadHome = () => refreshStorefrontData({ force: true });

  const tagline = language === 'te' && settings.tagline_te ? settings.tagline_te : settings.tagline;
  const storyText =
    language === 'te' && settings.story_content_te
      ? settings.story_content_te
      : settings.story_content;

  return (
    <div className="space-y-12 sm:space-y-16 pb-12 sm:pb-16">
      {/* 1. Editorial Modern Heritage Hero Banner */}
      <section className="relative overflow-hidden bg-[#102B24] text-[#F8F5EC]">
        <div className="absolute inset-0 opacity-25">
          <DairyPicture
            src={settings.hero_image_url || '/images/hero-dairy.png'}
            fallbackSrc="/images/hero-dairy.png"
            alt="Aminamma Gari Dairy Fresh Farm Milk"
            width={1280}
            height={714}
            priority
            className="h-full w-full object-cover"
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-[#102B24] via-[#102B24]/92 to-[#173D32]/55" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 lg:py-24 grid lg:grid-cols-2 gap-8 lg:gap-12 items-center">
          <div className="space-y-5 sm:space-y-6 animate-fade-up min-w-0">
            <span className="inline-flex items-center gap-2 rounded-full bg-[#B8754B]/20 border border-[#B8754B]/50 px-3.5 py-1.5 text-xs font-bold text-[#E8B890] tracking-wide">
              <Droplets className="h-3.5 w-3.5 shrink-0" />
              {t('home.heroBadge')}
            </span>
            <h1 className="font-display text-3xl sm:text-5xl font-bold leading-tight text-white tracking-tight">
              {tagline || t('home.heroTitle')}
            </h1>
            <p className="text-sm sm:text-base text-[#DCE7D9] max-w-xl leading-relaxed">
              {t('home.heroSubtitle')}
            </p>
            <div className="flex flex-col sm:flex-row flex-wrap gap-3 pt-1">
              <Link
                to="/products"
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#B8754B] px-6 py-3.5 text-sm font-bold text-white shadow-md hover:bg-[#a6663e] transition"
              >
                {t('home.shopNow')}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/subscriptions"
                className="inline-flex items-center justify-center gap-2 rounded-2xl border border-white/30 bg-white/10 backdrop-blur-xs px-6 py-3.5 text-sm font-bold text-white hover:bg-white/20 transition"
              >
                <CalendarSync className="h-4 w-4 text-[#E8B890]" />
                {t('home.startSubscription')}
              </Link>
            </div>
          </div>

          <div className="hidden lg:block">
            <div className="relative rounded-3xl overflow-hidden border-2 border-[#B8754B]/45 shadow-2xl bg-[#173D32]">
              <DairyPicture
                src={settings.hero_image_url || '/images/hero-dairy.png'}
                fallbackSrc="/images/hero-dairy.png"
                alt="Fresh Farm Milk"
                width={1280}
                height={714}
                priority
                className="w-full h-[380px] object-cover"
              />
              <div className="absolute bottom-4 left-4 right-4 rounded-2xl bg-white/95 backdrop-blur-md p-4 text-[#102B24] flex items-center justify-between shadow-lg border border-[#173D32]/10">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#B8754B]">Daily Milking &amp; Delivery</p>
                  <p className="font-display font-bold text-sm mt-0.5">
                    Morning {settings.morning_shift_label} · Evening {settings.evening_shift_label}
                  </p>
                </div>
                <span className="rounded-xl bg-[#173D32] px-3 py-1.5 text-xs font-bold text-[#F8F5EC]">
                  Farm Direct
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Active Promotional Offers */}
      {promotions.length > 0 && (
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between mb-5">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24] flex items-center gap-2">
              <Tag className="h-6 w-6 text-[#B8754B]" />
              {t('home.promotionsTitle')}
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {promotions.map((promo) => (
              <div
                key={promo.id}
                className="rounded-3xl bg-white border border-[#B8754B]/35 p-5 sm:p-6 flex flex-col sm:flex-row gap-4 items-start sm:items-center shadow-xs"
              >
                {promo.banner_image_url && (
                  <DairyPicture
                    src={promo.banner_image_url}
                    alt={promo.title}
                    width={96}
                    height={96}
                    className="h-20 w-20 sm:h-24 sm:w-24 rounded-2xl object-cover shrink-0"
                  />
                )}
                <div className="flex-1 min-w-0 w-full">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg font-bold text-[#102B24]">
                      {language === 'te' && promo.title_te ? promo.title_te : promo.title}
                    </h3>
                    {promo.promo_code && (
                      <span className="rounded-lg bg-[#173D32] px-2.5 py-0.5 text-xs font-bold text-[#F8F5EC]">
                        {promo.promo_code}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-[#4A554E]">
                    {language === 'te' && promo.description_te ? promo.description_te : promo.description}
                  </p>
                  {promo.end_date && (
                    <p className="mt-2 text-xs font-semibold text-[#8F5430]">
                      Valid until {formatDate(promo.end_date)}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. Our Products (Live-Synchronized from Supabase) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#B8754B] mb-1">
              Fresh Farm Catalog
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">
              {t('home.ourProducts')}
            </h2>
            <p className="text-sm text-[#4A554E] mt-1">{t('home.ourProductsSub')}</p>
          </div>
          <Link
            to="/products"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-[#173D32] hover:text-[#B8754B] transition"
          >
            {t('home.viewAllProducts')}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {loading ? (
          <LoadingSpinner label="Fetching fresh dairy catalog..." />
        ) : loadError ? (
          <EmptyState
            icon={Droplets}
            title="Could not load dairy products"
            description="Please check your internet connection and try loading our farm catalog again."
            action={
              <button
                type="button"
                onClick={loadHome}
                className="inline-flex rounded-xl bg-[#173D32] px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
              >
                Retry
              </button>
            }
          />
        ) : products.length === 0 ? (
          <EmptyState
            icon={Droplets}
            title="Products will appear here"
            description={
              isAdmin
                ? 'No products are published in the database yet. Add Buffalo Milk, Cow Milk, and Dairy Products in Admin → Products.'
                : 'Fresh dairy products are being updated. Please check back shortly or contact the dairy.'
            }
            action={
              isAdmin ? (
                <Link
                  to="/admin/products"
                  className="inline-flex rounded-xl bg-[#173D32] px-5 py-2.5 text-sm font-semibold text-white"
                >
                  Manage Products in Admin
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {products.slice(0, 6).map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </section>

      {/* 4. Daily Milk Subscription Banner */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="rounded-3xl bg-[#173D32] text-[#F8F5EC] p-6 sm:p-10 lg:p-12 grid lg:grid-cols-3 gap-6 items-center shadow-lg border border-[#DCE7D9]/20">
          <div className="lg:col-span-2 space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#B8754B] px-3 py-1 text-xs font-bold text-white">
              <CalendarSync className="h-3.5 w-3.5" />
              Daily, Weekly &amp; Monthly Plans
            </span>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              {t('home.subscriptionCtaTitle')}
            </h2>
            <p className="text-sm sm:text-base text-[#DCE7D9] max-w-2xl">
              {t('home.subscriptionCtaDesc')}
            </p>
          </div>
          <div className="flex lg:justify-end">
            <Link
              to="/subscriptions"
              className="inline-flex items-center gap-2 rounded-2xl bg-[#F8F5EC] px-6 py-4 text-sm font-bold text-[#102B24] hover:bg-[#DCE7D9] transition shadow-md"
            >
              {t('home.startSubscription')}
              <ArrowRight className="h-4 w-4 text-[#173D32]" />
            </Link>
          </div>
        </div>
      </section>

      {/* 5. Why Choose Us */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24] text-center mb-8">
          {t('home.whyChooseUs')}
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {[
            { icon: Sparkles, title: t('home.why1Title'), desc: t('home.why1Desc') },
            { icon: Clock, title: t('home.why2Title'), desc: t('home.why2Desc') },
            { icon: ShieldCheck, title: t('home.why3Title'), desc: t('home.why3Desc') },
            { icon: Truck, title: t('home.why4Title'), desc: t('home.why4Desc') },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="rounded-3xl bg-white border border-[#173D32]/12 p-6 shadow-xs hover:shadow-md transition"
              >
                <div className="h-11 w-11 rounded-2xl bg-[#DCE7D9]/80 text-[#173D32] flex items-center justify-center mb-4">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="font-display text-lg font-bold text-[#102B24]">{item.title}</h3>
                <p className="mt-1.5 text-sm text-[#4A554E] leading-relaxed">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 6. Our Dairy Story, Quality & Delivery Info */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="rounded-3xl bg-white border border-[#173D32]/12 overflow-hidden grid lg:grid-cols-2 shadow-xs">
          <div className="aspect-[16/10] lg:aspect-auto overflow-hidden bg-[#DCE7D9]/40">
            <DairyPicture
              src={settings.farm_image_url || '/images/farm-story.png'}
              fallbackSrc="/images/farm-story.png"
              alt="Aminamma Gari Dairy Farm"
              width={1280}
              height={714}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="p-5 sm:p-8 lg:p-10 space-y-5 min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#B8754B]">
              Farm-to-Home Heritage
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">
              {settings.story_title || t('home.dairyStoryTitle')}
            </h2>
            <p className="text-sm sm:text-base text-[#4A554E] leading-relaxed">{storyText}</p>
            <div className="grid sm:grid-cols-2 gap-4 pt-2">
              <div className="rounded-2xl bg-[#DCE7D9]/45 border border-[#173D32]/10 p-4">
                <h4 className="font-display font-bold text-sm text-[#102B24]">
                  {t('home.qualityTitle')}
                </h4>
                <p className="mt-1 text-xs text-[#4A554E] leading-relaxed">
                  {settings.quality_info}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F8F5EC] p-4 border border-[#173D32]/10">
                <h4 className="font-display font-bold text-sm text-[#102B24]">
                  {t('home.deliveryInfoTitle')}
                </h4>
                <p className="mt-1 text-xs text-[#4A554E] leading-relaxed">
                  {settings.delivery_info}
                </p>
              </div>
            </div>
            <Link
              to="/about"
              className="inline-flex items-center gap-1.5 text-sm font-bold text-[#173D32] hover:text-[#B8754B] transition"
            >
              Read Full Dairy &amp; Hygiene Details <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* 7. Customer Feedback & Contact */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-3xl bg-white border border-[#173D32]/12 p-5 sm:p-7 space-y-5 min-w-0">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="font-display text-2xl font-bold text-[#102B24]">
              {t('home.testimonialsTitle')}
            </h2>
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#4A554E] bg-[#F8F5EC] px-2.5 py-1 rounded-full">
              Local Family Feedback
            </span>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-[#F8F5EC] border border-[#173D32]/10 p-5 space-y-2">
              <Quote className="h-5 w-5 text-[#B8754B]" />
              <p className="text-sm text-[#292D29] leading-relaxed">
                "Morning buffalo milk arrives right on schedule, and we only pay for the exact days we receive milk."
              </p>
              <p className="text-xs font-bold text-[#102B24]">— Monthly Subscription Household</p>
            </div>
            <div className="rounded-2xl bg-[#F8F5EC] border border-[#173D32]/10 p-5 space-y-2">
              <Quote className="h-5 w-5 text-[#B8754B]" />
              <p className="text-sm text-[#292D29] leading-relaxed">
                "Pausing our milk subscription when we travel is effortless, and the monthly PDF invoice is crystal clear."
              </p>
              <p className="text-xs font-bold text-[#102B24]">— Regular Cow Milk Subscriber</p>
            </div>
          </div>
        </div>

        {/* Contact Card */}
        <div className="rounded-3xl bg-[#102B24] text-[#F8F5EC] p-5 sm:p-7 flex flex-col justify-between space-y-5 min-w-0 border border-[#173D32]">
          <div className="space-y-3">
            <h2 className="font-display text-2xl font-bold text-[#E8B890]">
              {t('home.contactTitle')}
            </h2>
            <div className="flex items-start gap-2.5 text-sm">
              <Phone className="h-4 w-4 text-[#B8754B] shrink-0 mt-1" />
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {getMergedContactNumbers(settings.contact_phone).map((phone) => (
                  <a
                    key={phone}
                    href={buildTelUrl(phone)}
                    className="font-semibold hover:text-[#E8B890] hover:underline"
                  >
                    {phone}
                  </a>
                ))}
              </div>
            </div>
            <div className="flex items-start gap-2.5 text-xs text-[#DCE7D9]">
              <MapPin className="h-4 w-4 text-[#B8754B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-white">{t('nav.dairyFarm') || 'Dairy Farm'}</p>
                <a
                  href={getDirectionsUrl(settings.google_maps_url, DAIRY_COORDINATES)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-bold text-[#E8B890] hover:underline"
                >
                  Open Dairy Farm Directions in Google Maps →
                </a>
              </div>
            </div>
            <div className="flex items-start gap-2.5 text-xs text-[#DCE7D9]">
              <MapPin className="h-4 w-4 text-[#B8754B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-white">{SELLING_LOCATION_COORDINATES.name}</p>
                <a
                  href={SELLING_LOCATION_COORDINATES.directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-bold text-[#E8B890] hover:underline"
                >
                  Open Product Selling Location Directions in Google Maps →
                </a>
              </div>
            </div>
          </div>
          <a
            href={buildWhatsAppUrl(
              getPrimaryWhatsAppNumber(settings.whatsapp_number),
              'Hello Aminamma Gari Dairy, I would like to inquire about fresh milk delivery.'
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#25D366] px-5 py-3 text-sm font-bold text-white hover:bg-emerald-600 transition"
          >
            <MessageCircle className="h-4 w-4" />
            Chat on WhatsApp
          </a>
          <SocialBusinessLinks variant="dark" className="pt-1" />
        </div>
      </section>
    </div>
  );
}

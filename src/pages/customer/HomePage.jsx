import { useEffect, useState } from 'react';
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
import { getProducts, getPromotions } from '../../services/catalogService';
import { ProductCard } from '../../components/products/ProductCard';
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
  const [products, setProducts] = useState([]);
  const [promotions, setPromotions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const loadHome = () => {
    setLoading(true);
    setLoadError(false);
    return Promise.all([getProducts({ onlyAvailable: false }), getPromotions(true)])
      .then(([prodData, promoData]) => {
        setProducts(prodData);
        setPromotions(promoData);
      })
      .catch((err) => {
        console.error('Home load error:', err);
        setLoadError(true);
      })
      .finally(() => {
        setLoading(false);
      });
  };

  useEffect(() => {
    loadHome();
  }, []);

  const tagline = language === 'te' && settings.tagline_te ? settings.tagline_te : settings.tagline;
  const storyText =
    language === 'te' && settings.story_content_te
      ? settings.story_content_te
      : settings.story_content;

  return (
    <div className="space-y-16 pb-16">
      {/* 1. Hero Banner */}
      <section className="relative overflow-hidden bg-[#143D18] text-white">
        <div className="absolute inset-0 opacity-25">
          <img
            src={settings.hero_image_url || '/images/hero-dairy.png'}
            alt="Aminamma Gari Dairy Fresh Farm Milk"
            className="h-full w-full object-cover"
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-[#143D18] via-[#143D18]/90 to-[#143D18]/45" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 lg:py-24 grid lg:grid-cols-2 gap-10 items-center">
          <div className="space-y-6">
            <span className="inline-flex items-center gap-2 rounded-full bg-[#F6C945]/20 border border-[#F6C945]/40 px-4 py-1.5 text-xs font-bold text-[#F6C945]">
              <Droplets className="h-3.5 w-3.5" />
              {t('home.heroBadge')}
            </span>
            <h1 className="font-display text-3xl sm:text-5xl font-bold leading-tight text-[#FFFDF8]">
              {tagline || t('home.heroTitle')}
            </h1>
            <p className="text-sm sm:text-base text-emerald-100/90 max-w-xl leading-relaxed">
              {t('home.heroSubtitle')}
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/products"
                className="inline-flex items-center gap-2 rounded-2xl bg-[#F6C945] px-6 py-3.5 text-sm font-bold text-[#143D18] shadow-md hover:bg-amber-300 transition"
              >
                {t('home.shopNow')}
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/subscriptions"
                className="inline-flex items-center gap-2 rounded-2xl border border-white/30 bg-white/10 backdrop-blur-xs px-6 py-3.5 text-sm font-bold text-white hover:bg-white/20 transition"
              >
                <CalendarSync className="h-4 w-4 text-[#F6C945]" />
                {t('home.startSubscription')}
              </Link>
            </div>
          </div>

          <div className="hidden lg:block">
            <div className="relative rounded-3xl overflow-hidden border-4 border-[#F6C945]/30 shadow-2xl">
              <img
                src={settings.hero_image_url || '/images/hero-dairy.png'}
                alt="Fresh Farm Milk"
                className="w-full h-[380px] object-cover"
              />
              <div className="absolute bottom-4 left-4 right-4 rounded-2xl bg-[#FFFDF8]/95 backdrop-blur-md p-4 text-[#143D18] flex items-center justify-between shadow-lg">
                <div>
                  <p className="text-xs font-semibold text-[#2E7D32]">Daily Milking & Delivery</p>
                  <p className="font-display font-bold text-sm">
                    Morning {settings.morning_shift_label} · Evening {settings.evening_shift_label}
                  </p>
                </div>
                <span className="rounded-xl bg-[#1B5E20] px-3 py-1.5 text-xs font-bold text-[#F6C945]">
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
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18] flex items-center gap-2">
              <Tag className="h-6 w-6 text-[#2E7D32]" />
              {t('home.promotionsTitle')}
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {promotions.map((promo) => (
              <div
                key={promo.id}
                className="rounded-3xl bg-gradient-to-br from-[#FEF3C7] to-[#FFFDF8] border border-[#F6C945] p-6 flex flex-col sm:flex-row gap-4 items-center shadow-xs"
              >
                {promo.banner_image_url && (
                  <img
                    src={promo.banner_image_url}
                    alt={promo.title}
                    className="h-24 w-24 rounded-2xl object-cover shrink-0"
                  />
                )}
                <div className="flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg font-bold text-[#143D18]">
                      {language === 'te' && promo.title_te ? promo.title_te : promo.title}
                    </h3>
                    {promo.promo_code && (
                      <span className="rounded-lg bg-[#1B5E20] px-2.5 py-0.5 text-xs font-bold text-[#F6C945]">
                        {promo.promo_code}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-[#5A645A]">
                    {language === 'te' && promo.description_te ? promo.description_te : promo.description}
                  </p>
                  {promo.end_date && (
                    <p className="mt-2 text-xs font-semibold text-[#B47B00]">
                      Valid until {formatDate(promo.end_date)}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 3. Our Products (Dynamic from Supabase) */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">
              {t('home.ourProducts')}
            </h2>
            <p className="text-sm text-[#5A645A] mt-1">{t('home.ourProductsSub')}</p>
          </div>
          <Link
            to="/products"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1B5E20] hover:underline"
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
                className="inline-flex rounded-xl bg-[#1B5E20] px-5 py-2.5 text-sm font-semibold text-white cursor-pointer"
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
                  className="inline-flex rounded-xl bg-[#1B5E20] px-5 py-2.5 text-sm font-semibold text-white"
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
        <div className="rounded-3xl bg-[#1B5E20] text-white p-8 sm:p-12 grid lg:grid-cols-3 gap-6 items-center shadow-lg">
          <div className="lg:col-span-2 space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6C945] px-3 py-1 text-xs font-bold text-[#143D18]">
              <CalendarSync className="h-3.5 w-3.5" />
              Daily, Weekly & Monthly Plans
            </span>
            <h2 className="font-display text-2xl sm:text-3xl font-bold">
              {t('home.subscriptionCtaTitle')}
            </h2>
            <p className="text-sm sm:text-base text-emerald-100/90 max-w-2xl">
              {t('home.subscriptionCtaDesc')}
            </p>
          </div>
          <div className="flex lg:justify-end">
            <Link
              to="/subscriptions"
              className="inline-flex items-center gap-2 rounded-2xl bg-[#F6C945] px-6 py-4 text-sm font-bold text-[#143D18] hover:bg-amber-300 transition shadow-md"
            >
              {t('home.startSubscription')}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* 5. Why Choose Us */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18] text-center mb-8">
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
                className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-6 shadow-xs"
              >
                <div className="h-11 w-11 rounded-2xl bg-[#E6F3E6] text-[#1B5E20] flex items-center justify-center mb-4">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="font-display text-lg font-bold text-[#143D18]">{item.title}</h3>
                <p className="mt-1.5 text-sm text-[#5A645A] leading-relaxed">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* 6. Our Dairy Story, Quality & Delivery Info */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 overflow-hidden grid lg:grid-cols-2 shadow-xs">
          <div className="aspect-[16/10] lg:aspect-auto">
            <img
              src={settings.farm_image_url || '/images/farm-story.png'}
              alt="Aminamma Gari Dairy Farm"
              loading="lazy"
              className="h-full w-full object-cover"
            />
          </div>
          <div className="p-7 sm:p-10 space-y-5">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#143D18]">
              {settings.story_title || t('home.dairyStoryTitle')}
            </h2>
            <p className="text-sm sm:text-base text-[#5A645A] leading-relaxed">{storyText}</p>
            <div className="grid sm:grid-cols-2 gap-4 pt-2">
              <div className="rounded-2xl bg-[#F2F8F2] p-4">
                <h4 className="font-display font-bold text-sm text-[#143D18]">
                  {t('home.qualityTitle')}
                </h4>
                <p className="mt-1 text-xs text-[#5A645A] leading-relaxed">
                  {settings.quality_info}
                </p>
              </div>
              <div className="rounded-2xl bg-[#FAF6EE] p-4 border border-[#1B5E20]/10">
                <h4 className="font-display font-bold text-sm text-[#143D18]">
                  {t('home.deliveryInfoTitle')}
                </h4>
                <p className="mt-1 text-xs text-[#5A645A] leading-relaxed">
                  {settings.delivery_info}
                </p>
              </div>
            </div>
            <Link
              to="/about"
              className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1B5E20] hover:underline"
            >
              Read Full Dairy & Hygiene Details <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* 7. Customer Testimonials (Sample placeholder note) & Contact */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-3xl bg-[#FFFDF8] border border-[#1B5E20]/10 p-7 space-y-5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="font-display text-2xl font-bold text-[#143D18]">
              {t('home.testimonialsTitle')}
            </h2>
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#5A645A] bg-[#FAF6EE] px-2.5 py-1 rounded-full">
              Local Family Feedback
            </span>
          </div>
          <div className="grid sm:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-[#FAF6EE] p-5 space-y-2">
              <Quote className="h-5 w-5 text-[#2E7D32]" />
              <p className="text-sm text-[#262A26] leading-relaxed">
                "Morning buffalo milk arrives right on schedule, and we only pay for the exact days we receive milk."
              </p>
              <p className="text-xs font-bold text-[#143D18]">— Monthly Subscription Household</p>
            </div>
            <div className="rounded-2xl bg-[#FAF6EE] p-5 space-y-2">
              <Quote className="h-5 w-5 text-[#2E7D32]" />
              <p className="text-sm text-[#262A26] leading-relaxed">
                "Pausing our milk subscription when we travel is effortless, and the monthly PDF invoice is crystal clear."
              </p>
              <p className="text-xs font-bold text-[#143D18]">— Regular Cow Milk Subscriber</p>
            </div>
          </div>
        </div>

        {/* Contact Card */}
        <div className="rounded-3xl bg-[#143D18] text-white p-7 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <h2 className="font-display text-2xl font-bold text-[#F6C945]">
              {t('home.contactTitle')}
            </h2>
            <div className="flex items-start gap-2.5 text-sm">
              <Phone className="h-4 w-4 text-[#F6C945] shrink-0 mt-1" />
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {getMergedContactNumbers(settings.contact_phone).map((phone) => (
                  <a
                    key={phone}
                    href={buildTelUrl(phone)}
                    className="font-semibold hover:text-[#F6C945] hover:underline"
                  >
                    {phone}
                  </a>
                ))}
              </div>
            </div>
            {settings.business_address && (
              <p className="flex items-start gap-2.5 text-sm text-emerald-100/90">
                <MapPin className="h-4 w-4 text-[#F6C945] shrink-0 mt-0.5" />
                <span>{settings.business_address}</span>
              </p>
            )}
            <div className="flex items-start gap-2.5 text-xs text-emerald-100/90">
              <MapPin className="h-4 w-4 text-[#F6C945] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-white">Dairy Farm</p>
                <p>{DAIRY_COORDINATES.dms} ({DAIRY_COORDINATES.decimal})</p>
                <a
                  href={getDirectionsUrl(settings.google_maps_url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-bold text-[#F6C945] hover:underline"
                >
                  Open Dairy Farm Directions in Google Maps →
                </a>
              </div>
            </div>
            <div className="flex items-start gap-2.5 text-xs text-emerald-100/90">
              <MapPin className="h-4 w-4 text-[#F6C945] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold text-white">{SELLING_LOCATION_COORDINATES.name}</p>
                <p>
                  {SELLING_LOCATION_COORDINATES.dms} ({SELLING_LOCATION_COORDINATES.decimal})
                </p>
                <a
                  href={SELLING_LOCATION_COORDINATES.directionsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block font-bold text-[#F6C945] hover:underline"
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
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#25D366] px-5 py-3 text-sm font-bold text-white hover:bg-emerald-500 transition"
          >
            <MessageCircle className="h-4 w-4" />
            Chat on WhatsApp
          </a>
        </div>
      </section>
    </div>
  );
}

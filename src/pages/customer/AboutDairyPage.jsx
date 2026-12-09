import { ShieldCheck, Droplets, Truck, Phone, MapPin, Mail, MessageCircle } from 'lucide-react';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useLanguage } from '../../context/LanguageContext';
import { SocialBusinessLinks } from '../../components/common/SocialBusinessLinks';
import { DairyPicture } from '../../components/common/DairyPicture';
import { buildWhatsAppUrl } from '../../utils/formatters';
import {
  DAIRY_COORDINATES,
  SELLING_LOCATION_COORDINATES,
  buildTelUrl,
  getMergedContactNumbers,
  getPrimaryWhatsAppNumber,
  getDirectionsUrl,
} from '../../utils/dairyContact';

export function AboutDairyPage() {
  const { settings } = useDairySettings();
  const { language, t } = useLanguage();

  const storyText =
    language === 'te' && settings.story_content_te
      ? settings.story_content_te
      : settings.story_content;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8 sm:space-y-10">
      <div className="rounded-3xl overflow-hidden bg-white border border-[#173D32]/12 grid lg:grid-cols-2 shadow-xs">
        <div className="aspect-[16/10] lg:aspect-auto overflow-hidden">
          <DairyPicture
            src={settings.farm_image_url || '/images/farm-story.png'}
            fallbackSrc="/images/farm-story.png"
            alt="Aminamma Gari Dairy Farm"
            width={1280}
            height={714}
            className="h-full w-full object-cover"
          />
        </div>
        <div className="p-5 sm:p-8 lg:p-10 space-y-4 min-w-0">
          <span className="inline-block rounded-full bg-[#DCE7D9] px-3 py-1 text-xs font-bold text-[#102B24]">
            {settings.business_name}
          </span>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">
            {settings.story_title || t('home.dairyStoryTitle')}
          </h1>
          <p className="text-sm sm:text-base text-[#4A554E] leading-relaxed">{storyText}</p>
        </div>
      </div>

      <div className="grid md:grid-cols-3 gap-6">
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-6 space-y-2 shadow-xs">
          <Droplets className="h-6 w-6 text-[#173D32]" />
          <h2 className="font-display text-xl font-bold text-[#102B24]">Milk Collection &amp; Quality</h2>
          <p className="text-sm text-[#4A554E] leading-relaxed">{settings.quality_info}</p>
        </div>
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-6 space-y-2 shadow-xs">
          <ShieldCheck className="h-6 w-6 text-[#173D32]" />
          <h2 className="font-display text-xl font-bold text-[#102B24]">Hygiene Practices</h2>
          <p className="text-sm text-[#4A554E] leading-relaxed">{settings.hygiene_info}</p>
        </div>
        <div className="rounded-3xl bg-white border border-[#173D32]/12 p-6 space-y-2 shadow-xs">
          <Truck className="h-6 w-6 text-[#173D32]" />
          <h2 className="font-display text-xl font-bold text-[#102B24]">Home Delivery Process</h2>
          <p className="text-sm text-[#4A554E] leading-relaxed">{settings.delivery_info}</p>
        </div>
      </div>

      <div className="rounded-3xl bg-[#102B24] text-white p-5 sm:p-8 grid md:grid-cols-2 gap-6 items-center shadow-sm">
        <div className="space-y-3 min-w-0">
          <h2 className="font-display text-2xl font-bold text-[#E8B890]">Dairy Contact &amp; Location</h2>
          <div className="flex items-start gap-2 text-sm">
            <Phone className="h-4 w-4 text-[#E8B890] shrink-0 mt-1" />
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
          {settings.contact_email && (
            <p className="flex items-center gap-2 text-sm min-w-0 break-all">
              <Mail className="h-4 w-4 text-[#E8B890] shrink-0" /> {settings.contact_email}
            </p>
          )}
          <p className="flex items-start gap-2 text-xs text-[#DCE7D9]/90">
            <MapPin className="h-4 w-4 text-[#E8B890] shrink-0 mt-0.5" />
            <span>
              <strong>Dairy Farm</strong> — Open Google Maps below for farm directions
            </span>
          </p>
          <p className="flex items-start gap-2 text-xs text-[#DCE7D9]/90">
            <MapPin className="h-4 w-4 text-[#E8B890] shrink-0 mt-0.5" />
            <span>
              <strong>{SELLING_LOCATION_COORDINATES.name}</strong> — Open Google Maps below for shop directions
            </span>
          </p>
          <SocialBusinessLinks variant="dark" className="pt-2" />
        </div>
        <div className="flex flex-wrap gap-3 md:justify-end">
          <a
            href={getDirectionsUrl(settings.google_maps_url, DAIRY_COORDINATES)}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-2xl border border-white/30 px-5 py-3 text-sm font-bold hover:bg-white/10 transition"
          >
            Dairy Farm Directions (Google Maps)
          </a>
          <a
            href={SELLING_LOCATION_COORDINATES.directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-2xl border border-[#E8B890]/50 px-5 py-3 text-sm font-bold text-[#E8B890] hover:bg-white/10 transition"
          >
            Product Selling Location Directions (Google Maps)
          </a>
          <a
            href={buildWhatsAppUrl(
              getPrimaryWhatsAppNumber(settings.whatsapp_number),
              'Hello Aminamma Gari Dairy!'
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-2xl bg-[#25D366] px-5 py-3 text-sm font-bold text-white"
          >
            <MessageCircle className="h-4 w-4" /> WhatsApp Dairy
          </a>
        </div>
      </div>
    </div>
  );
}

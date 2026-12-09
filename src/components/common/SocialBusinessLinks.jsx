import {
  ExternalLink,
  Globe,
  Instagram,
  Facebook,
  Youtube,
  MessageCircle,
  MapPin,
} from 'lucide-react';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useLanguage } from '../../context/LanguageContext';
import { getSocialLinkDisplayLabel, getVisibleSocialLinks } from '../../utils/socialLinks';

function getPlatformIcon(platform) {
  switch (platform) {
    case 'instagram':
      return Instagram;
    case 'facebook':
      return Facebook;
    case 'youtube':
      return Youtube;
    case 'whatsapp_business':
      return MessageCircle;
    case 'google_maps_profile':
      return MapPin;
    default:
      return Globe;
  }
}

/**
 * Dynamically renders only enabled, validated social media & business links
 * stored in dairy_settings. Hides completely when empty or all disabled.
 */
export function SocialBusinessLinks({ variant = 'dark', className = '', showHeading = true }) {
  const { settings } = useDairySettings();
  const { t } = useLanguage();

  const visibleLinks = getVisibleSocialLinks(settings?.social_links);
  if (visibleLinks.length === 0) return null;

  const isLight = variant === 'light';
  const headingCls = isLight
    ? 'text-xs font-bold uppercase tracking-wide text-[#5A645A]'
    : 'text-xs font-bold uppercase tracking-wide text-[#F6C945]';

  const linkCls = isLight
    ? 'inline-flex items-center gap-1.5 rounded-xl border border-[#1B5E20]/20 bg-white px-3 py-2 text-xs font-bold text-[#143D18] hover:bg-[#E6F3E6] transition'
    : 'inline-flex items-center gap-1.5 rounded-xl border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:border-[#F6C945]/60 hover:text-[#F6C945] transition';

  return (
    <div className={`space-y-2 ${className}`}>
      {showHeading && <p className={headingCls}>{t('social.followConnect')}</p>}
      <div className="flex flex-wrap gap-2">
        {visibleLinks.map((link) => {
          const Icon = getPlatformIcon(link.platform);
          const displayLabel = getSocialLinkDisplayLabel(link, t);
          return (
            <a
              key={link.id}
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${displayLabel} — ${t('social.visitLink')}`}
              className={linkCls}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{displayLabel}</span>
              <ExternalLink className="h-3 w-3 opacity-70 shrink-0" />
            </a>
          );
        })}
      </div>
    </div>
  );
}

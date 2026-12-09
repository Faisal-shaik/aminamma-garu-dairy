import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download, Printer, Share2, AlertTriangle, Info, RotateCcw } from 'lucide-react';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useToast } from '../../context/ToastContext';
import { BrandLogo } from '../../components/common/BrandLogo';
import { getMergedContactNumbers } from '../../utils/dairyContact';
import {
  PRODUCTION_APP_URL,
  QR_IMAGE_OPTIONS,
  resolveProductionQrUrl,
  validateQrTargetUrl,
} from '../../utils/qrConfig';

export function AdminQrCodePage() {
  const { settings } = useDairySettings();
  const { toast } = useToast();

  const envUrl = import.meta.env.VITE_APP_URL || '';
  const runtimeOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const resolvedDefaultUrl = resolveProductionQrUrl({
    publicAppUrl: settings.public_app_url,
    envAppUrl: envUrl,
    runtimeOrigin,
  });

  const [targetUrl, setTargetUrl] = useState(resolvedDefaultUrl);
  const [qrDataUrl, setQrDataUrl] = useState('');

  useEffect(() => {
    setTargetUrl(
      resolveProductionQrUrl({
        publicAppUrl: settings.public_app_url,
        envAppUrl: envUrl,
        runtimeOrigin,
      })
    );
  }, [settings.public_app_url, envUrl, runtimeOrigin]);

  const urlCheck = validateQrTargetUrl(targetUrl);

  useEffect(() => {
    if (!urlCheck.valid) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(urlCheck.url, QR_IMAGE_OPTIONS)
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) {
          setQrDataUrl('');
          toast.error('Could not generate QR code for the entered URL.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [urlCheck.valid, urlCheck.url, toast]);

  const handleDownloadPng = () => {
    if (!urlCheck.valid || !qrDataUrl) {
      toast.error(urlCheck.reason || 'Enter a valid production URL before downloading.');
      return;
    }
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = 'aminamma-gari-dairy-qr.png';
    link.click();
  };

  const handlePrint = () => {
    if (!urlCheck.valid || !qrDataUrl) {
      toast.error(urlCheck.reason || 'Enter a valid production URL before printing.');
      return;
    }
    window.print();
  };

  const handleShare = async () => {
    if (!urlCheck.valid) {
      toast.error(urlCheck.reason || 'Please enter a valid production URL before sharing.');
      return;
    }
    const cleanUrl = urlCheck.url;
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Aminamma Gari Dairy',
          text: 'Scan or open to order fresh buffalo & cow milk from Aminamma Gari Dairy.',
          url: cleanUrl,
        });
        return;
      }
      await navigator.clipboard.writeText(cleanUrl);
      toast.success('Deployed app URL copied to clipboard!');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      try {
        await navigator.clipboard.writeText(cleanUrl);
        toast.success('Deployed app URL copied to clipboard!');
      } catch {
        toast.error('Could not share link. Please copy the URL manually.');
      }
    }
  };

  const contactList = getMergedContactNumbers(settings.contact_phone);

  return (
    <div className="space-y-6">
      <div className="no-print space-y-2">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24]">
          QR Code & Promotional Poster
        </h1>
        <p className="text-xs sm:text-sm text-[#4A554E]">
          Generate a scannable QR code pointing to your live deployed Vercel customer application URL.
        </p>
      </div>

      {!urlCheck.valid && (
        <div className="rounded-2xl border border-red-300 bg-red-50 p-4 flex flex-wrap items-start justify-between gap-3 text-xs sm:text-sm text-red-950 no-print">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
            <div>
              <strong>{urlCheck.isLocalhost ? 'Localhost URL Blocked:' : 'Invalid QR URL:'}</strong>{' '}
              {urlCheck.reason}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTargetUrl(PRODUCTION_APP_URL)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-3 py-1.5 text-xs font-bold text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Use Production URL
          </button>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6 items-start">
        <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-4 no-print min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="qr-target-url" className="block text-xs font-bold text-[#102B24]">
              Deployed Customer Application URL
            </label>
            {targetUrl.trim() !== PRODUCTION_APP_URL && (
              <button
                type="button"
                onClick={() => setTargetUrl(PRODUCTION_APP_URL)}
                className="text-[11px] font-bold text-[#173D32] hover:underline cursor-pointer"
              >
                Reset to {PRODUCTION_APP_URL}
              </button>
            )}
          </div>
          <input
            id="qr-target-url"
            type="url"
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder={PRODUCTION_APP_URL}
            className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm"
          />

          <div className="flex flex-wrap gap-2.5 pt-2">
            <button
              type="button"
              disabled={!urlCheck.valid || !qrDataUrl}
              onClick={handleDownloadPng}
              className="inline-flex items-center gap-2 rounded-xl bg-[#173D32] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
            >
              <Download className="h-4 w-4" /> Download QR PNG
            </button>
            <button
              type="button"
              disabled={!urlCheck.valid || !qrDataUrl}
              onClick={handlePrint}
              className="inline-flex items-center gap-2 rounded-xl bg-[#B8754B] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#9E603A] disabled:opacity-50 cursor-pointer"
            >
              <Printer className="h-4 w-4" /> Print Promotional Poster
            </button>
            <button
              type="button"
              disabled={!urlCheck.valid}
              onClick={handleShare}
              className="inline-flex items-center gap-2 rounded-xl border border-[#173D32]/20 bg-white px-4 py-2.5 text-xs font-bold text-[#102B24] disabled:opacity-50 cursor-pointer"
            >
              <Share2 className="h-4 w-4" /> Share Link
            </button>
          </div>

          <div className="rounded-2xl bg-[#F8F5EC] p-4 flex items-start gap-2.5 text-xs text-[#102B24]">
            <Info className="h-4 w-4 shrink-0 mt-0.5 text-[#173D32]" />
            <p>
              <strong>PWA & App Installation Note:</strong> Customers scanning this QR code can install
              Aminamma Gari Dairy directly via <em>Add to Home Screen</em> on Android & iOS. Installing a
              Progressive Web App (PWA) does not automatically generate a Google Play Store APK; if a Play
              Store listing is desired later, wrap the deployed PWA using Trusted Web Activity (TWA / PWABuilder).
            </p>
          </div>
        </div>

        {/* Printable Promotional Poster */}
        <div className="rounded-3xl bg-[#FFFFFF] border-4 border-[#173D32] p-4 sm:p-8 text-center space-y-5 shadow-md print:shadow-none print:max-w-lg print:mx-auto min-w-0">
          <div className="flex justify-center">
            <BrandLogo size="lg" showTagline />
          </div>
          <div className="rounded-2xl bg-[#173D32] text-white py-4 px-4 sm:px-5 space-y-1">
            <p className="font-display text-lg sm:text-xl font-bold text-[#E8B890]">
              Scan to Order Fresh Milk from Aminamma Gari Dairy
            </p>
            <p className="text-xs sm:text-sm font-medium text-emerald-50">
              Fresh Farm Buffalo &amp; Cow Milk
            </p>
            <p className="text-xs text-emerald-100">
              Daily Morning &amp; Evening Subscriptions
            </p>
          </div>

          {urlCheck.valid && qrDataUrl ? (
            <div className="inline-block max-w-full rounded-3xl border-2 border-[#173D32]/20 bg-white p-3 sm:p-4 shadow-xs">
              <img src={qrDataUrl} alt="Aminamma Gari Dairy QR Code" className="h-44 w-44 sm:h-60 sm:w-60 max-w-full mx-auto" />
            </div>
          ) : (
            <div className="rounded-2xl border-2 border-dashed border-red-200 bg-red-50/50 py-12 px-4 text-xs font-semibold text-red-700">
              Enter a valid non-localhost URL to preview and print the production QR poster.
            </div>
          )}

          {urlCheck.valid && (
            <p className="font-mono text-xs text-[#4A554E] break-all">{urlCheck.url}</p>
          )}
          <p className="text-sm font-bold text-[#102B24]">
            Call / WhatsApp: {contactList.join(' · ')}
          </p>
        </div>
      </div>
    </div>
  );
}

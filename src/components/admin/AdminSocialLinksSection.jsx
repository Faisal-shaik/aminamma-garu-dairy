import { useEffect, useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  ExternalLink,
  Eye,
  EyeOff,
  Check,
  X,
  Link2,
  AlertTriangle,
} from 'lucide-react';
import { useDairySettings } from '../../context/DairySettingsContext';
import { useToast } from '../../context/ToastContext';
import { updateSocialBusinessLinks } from '../../services/financeService';
import { formatDbError } from '../../utils/formatters';
import {
  SOCIAL_LINK_PLATFORMS,
  createSocialLinkId,
  getSocialLinkDisplayLabel,
  normalizeSocialBusinessLinks,
  validateSocialLinkUrl,
} from '../../utils/socialLinks';
import { ConfirmDialog } from '../common/ConfirmDialog';

const EMPTY_FORM = {
  id: null,
  platform: 'instagram',
  label: '',
  url: '',
  enabled: true,
};

export function AdminSocialLinksSection() {
  const { settings, refreshSettings } = useDairySettings();
  const { toast } = useToast();

  const [links, setLinks] = useState(() => normalizeSocialBusinessLinks(settings?.social_links));
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [schemaWarning, setSchemaWarning] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);

  useEffect(() => {
    setLinks(normalizeSocialBusinessLinks(settings?.social_links));
  }, [settings?.social_links]);

  const activePlatformMeta =
    SOCIAL_LINK_PLATFORMS.find((p) => p.id === form.platform) || SOCIAL_LINK_PLATFORMS[0];

  const persistLinks = async (nextLinks, successMsg) => {
    if (saving) return false;
    if (!settings?.id) {
      toast.error('Dairy settings record is not loaded yet. Please refresh the page.');
      return false;
    }

    setSaving(true);
    setSchemaWarning('');
    try {
      const saved = await updateSocialBusinessLinks(settings.id, nextLinks);
      const updatedList = normalizeSocialBusinessLinks(saved?.social_links ?? nextLinks);
      setLinks(updatedList);
      await refreshSettings();
      toast.success(successMsg);
      return true;
    } catch (err) {
      if (err?.code === 'MISSING_SOCIAL_LINKS_COLUMN') {
        setSchemaWarning(err.message);
      }
      toast.error(formatDbError(err, 'Could not update social media & business links.'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setFormError('');

    const urlCheck = validateSocialLinkUrl(form.url);
    if (!urlCheck.valid) {
      setFormError(urlCheck.reason);
      return;
    }

    const cleanLabel = String(form.label || '').trim();
    if (form.platform === 'other' && !cleanLabel) {
      setFormError('Please enter a display name for Other Custom Business Link.');
      return;
    }

    const itemPayload = {
      id: form.id || createSocialLinkId(),
      platform: form.platform,
      label: cleanLabel,
      url: urlCheck.url,
      enabled: Boolean(form.enabled),
    };

    const isEdit = Boolean(form.id);
    const nextLinks = isEdit
      ? links.map((l) => (l.id === form.id ? itemPayload : l))
      : [...links, itemPayload];

    const ok = await persistLinks(
      nextLinks,
      isEdit ? 'Business link updated.' : 'Business link added.'
    );
    if (ok) {
      setForm(EMPTY_FORM);
    }
  };

  const handleToggleEnabled = async (targetLink) => {
    const nextEnabled = !targetLink.enabled;
    const nextLinks = links.map((l) =>
      l.id === targetLink.id ? { ...l, enabled: nextEnabled } : l
    );
    await persistLinks(
      nextLinks,
      nextEnabled ? 'Link enabled on storefront.' : 'Link hidden from storefront.'
    );
  };

  const handleEdit = (link) => {
    setFormError('');
    setForm({
      id: link.id,
      platform: link.platform,
      label: link.label || '',
      url: link.url || '',
      enabled: link.enabled !== false,
    });
  };

  const handleConfirmRemove = async () => {
    if (!deleteTarget) return;
    const nextLinks = links.filter((l) => l.id !== deleteTarget.id);
    const ok = await persistLinks(nextLinks, 'Business link removed.');
    if (ok) {
      if (form.id === deleteTarget.id) {
        setForm(EMPTY_FORM);
      }
      setDeleteTarget(null);
    }
  };

  const inputCls = 'w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-sm';

  return (
    <div className="rounded-3xl bg-[#FFFFFF] border border-[#173D32]/10 p-4 sm:p-6 space-y-5">
      <div>
        <h2 className="font-display text-lg font-bold text-[#102B24] flex items-center gap-2">
          <Link2 className="h-5 w-5 text-[#173D32]" />
          Social Media &amp; Business Links
        </h2>
        <p className="text-xs sm:text-sm text-[#4A554E] mt-0.5">
          Add, edit, enable/disable, or remove official business links. Enabled, valid links automatically appear in the website footer, Contact section, About Dairy page, and Customer Portal. Empty or disabled links remain hidden, and existing phone numbers and both dairy locations remain unchanged.
        </p>
      </div>

      {schemaWarning && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs sm:text-sm text-amber-900 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
          <span>{schemaWarning}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="rounded-2xl bg-[#F8F5EC]/80 border border-[#173D32]/10 p-4 space-y-4">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="social-platform" className="block text-xs font-semibold mb-1 text-[#102B24]">
              Platform *
            </label>
            <select
              id="social-platform"
              value={form.platform}
              onChange={(e) => {
                setFormError('');
                setForm((f) => ({ ...f, platform: e.target.value }));
              }}
              className={inputCls}
            >
              {SOCIAL_LINK_PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="social-label" className="block text-xs font-semibold mb-1 text-[#102B24]">
              Display Label {form.platform === 'other' ? '*' : '(Optional)'}
            </label>
            <input
              id="social-label"
              type="text"
              maxLength={60}
              value={form.label}
              onChange={(e) => {
                setFormError('');
                setForm((f) => ({ ...f, label: e.target.value }));
              }}
              placeholder={activePlatformMeta.label}
              className={inputCls}
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="social-url" className="block text-xs font-semibold mb-1 text-[#102B24]">
              Link URL *
            </label>
            <input
              id="social-url"
              type="url"
              required
              value={form.url}
              onChange={(e) => {
                setFormError('');
                setForm((f) => ({ ...f, url: e.target.value }));
              }}
              placeholder={activePlatformMeta.defaultPlaceholder}
              className={inputCls}
            />
          </div>
        </div>

        {formError && (
          <p className="text-xs font-semibold text-red-700" role="alert">
            {formError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#102B24] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(form.enabled)}
              onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
            />
            Visible to customers when saved
          </label>

          <div className="flex flex-wrap items-center gap-2">
            {form.id && (
              <button
                type="button"
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setFormError('');
                }}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-bold text-[#4A554E] hover:text-[#102B24] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                Cancel Edit
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#173D32] px-5 py-2 text-xs sm:text-sm font-bold text-white hover:bg-[#102B24] disabled:opacity-60 cursor-pointer"
            >
              {form.id ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {saving ? 'Saving...' : form.id ? 'Save Link Changes' : 'Add Business Link'}
            </button>
          </div>
        </div>
      </form>

      {links.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#173D32]/20 p-6 text-center text-xs sm:text-sm text-[#4A554E]">
          No social media or custom business links configured yet. Nothing is shown on customer pages until you add and enable a verified URL above.
        </div>
      ) : (
        <div className="space-y-2.5">
          {links.map((link) => {
            const label = getSocialLinkDisplayLabel(link);
            const platformTitle =
              SOCIAL_LINK_PLATFORMS.find((p) => p.id === link.platform)?.label || 'Business Link';
            return (
              <div
                key={link.id}
                className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                  link.enabled
                    ? 'bg-white border-[#173D32]/15'
                    : 'bg-gray-50/80 border-gray-200 opacity-85'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-[#102B24]">{label}</span>
                    <span className="rounded-full bg-[#DCE7D9] px-2 py-0.5 text-[10px] font-bold text-[#173D32]">
                      {platformTitle}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        link.enabled
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-gray-200 text-gray-700'
                      }`}
                    >
                      {link.enabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-[#173D32] hover:underline break-all"
                  >
                    <span>{link.url}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleToggleEnabled(link)}
                    aria-label={link.enabled ? `Disable ${label}` : `Enable ${label}`}
                    title={link.enabled ? 'Disable link' : 'Enable link'}
                    className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-bold cursor-pointer disabled:opacity-50 ${
                      link.enabled
                        ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    }`}
                  >
                    {link.enabled ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {link.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleEdit(link)}
                    aria-label={`Edit ${label}`}
                    title="Edit link"
                    className="p-2 rounded-xl border border-gray-200 bg-white text-[#102B24] hover:bg-[#DCE7D9] cursor-pointer disabled:opacity-50"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setDeleteTarget(link)}
                    aria-label={`Remove ${label}`}
                    title="Remove link"
                    className="p-2 rounded-xl border border-red-200 bg-white text-red-700 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove Business Link?"
        message={`Remove "${deleteTarget ? getSocialLinkDisplayLabel(deleteTarget) : ''}" from your Social Media & Business Links?`}
        confirmLabel="Remove Link"
        cancelLabel="Cancel"
        variant="danger"
        loading={saving}
        onConfirm={handleConfirmRemove}
        onCancel={() => {
          if (!saving) setDeleteTarget(null);
        }}
      />
    </div>
  );
}

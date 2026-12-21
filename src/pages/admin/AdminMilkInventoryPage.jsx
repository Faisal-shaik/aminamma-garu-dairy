import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Droplets,
  Layers,
  Milk,
  RefreshCw,
  Search,
  Syringe,
  Truck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useLanguage } from '../../context/LanguageContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { formatDbError } from '../../utils/formatters';
import { getTodayIST } from '../../utils/istDate';
import { computeVaccinationStatus, normalizeBuffaloNumber } from '../../utils/milkInventoryHelpers';
import {
  getBuffaloBatchMembers,
  getBuffaloBatches,
  getBuffaloHealthRecords,
  getBuffaloMilkCollections,
  getBuffaloVaccinations,
  getBuffaloes,
  getMilkDistributionDestinations,
  getMilkDistributions,
  isMigrationPendingError,
} from '../../services/milkInventoryService';
import { MilkDashboardTab } from '../../components/admin/milk/MilkDashboardTab';
import { MilkEntryTab } from '../../components/admin/milk/MilkEntryTab';
import { BuffaloManagerTab } from '../../components/admin/milk/BuffaloManagerTab';
import { BatchManagerTab } from '../../components/admin/milk/BatchManagerTab';
import { MilkDistributionTab } from '../../components/admin/milk/MilkDistributionTab';
import { MilkForecastAndReportsTab } from '../../components/admin/milk/MilkForecastAndReportsTab';

export function AdminMilkInventoryPage() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const { t } = useLanguage();
  const { settings } = useDairySettings();

  const [activeTab, setActiveTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);

  const [buffaloes, setBuffaloes] = useState([]);
  const [batches, setBatches] = useState([]);
  const [batchMembers, setBatchMembers] = useState([]);
  const [healthRecords, setHealthRecords] = useState([]);
  const [vaccinations, setVaccinations] = useState([]);
  const [collections, setCollections] = useState([]);
  const [destinations, setDestinations] = useState([]);
  const [distributions, setDistributions] = useState([]);

  const [selectedBuffaloId, setSelectedBuffaloId] = useState(null);
  const [entryPrefill, setEntryPrefill] = useState(null);
  const [quickJumpQuery, setQuickJumpQuery] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [
        bufData,
        batchData,
        memberData,
        healthData,
        vaccData,
        colData,
        destData,
        distData,
      ] = await Promise.all([
        getBuffaloes(),
        getBuffaloBatches(),
        getBuffaloBatchMembers(),
        getBuffaloHealthRecords(),
        getBuffaloVaccinations(),
        getBuffaloMilkCollections(),
        getMilkDistributionDestinations(),
        getMilkDistributions(),
      ]);

      setBuffaloes(bufData);
      setBatches(batchData);
      setBatchMembers(memberData);
      setHealthRecords(healthData);
      setVaccinations(vaccData);
      setCollections(colData);
      setDestinations(destData);
      setDistributions(distData);
      setMigrationPending(false);
    } catch (err) {
      if (isMigrationPendingError(err)) {
        setMigrationPending(true);
      } else {
        toast.error(formatDbError(err, 'Could not load milk inventory module data.'));
      }
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const todayStr = getTodayIST();
  const vaccReminders = useMemo(() => {
    const byBuf = new Map();
    for (const v of vaccinations) {
      if (!byBuf.has(v.buffalo_id)) byBuf.set(v.buffalo_id, []);
      byBuf.get(v.buffalo_id).push(v);
    }
    let overdue = 0;
    let dueSoon = 0;
    let unvaccinated = 0;
    for (const b of buffaloes.filter((x) => x.is_active !== false)) {
      const res = computeVaccinationStatus(byBuf.get(b.id) || [], todayStr);
      if (res.status === 'overdue') overdue += 1;
      else if (res.status === 'due_soon') dueSoon += 1;
      else if (res.status === 'not_vaccinated') unvaccinated += 1;
    }
    return { overdue, dueSoon, unvaccinated };
  }, [buffaloes, vaccinations, todayStr]);

  const handleQuickRecordMissing = ({ buffaloId, date, shift }) => {
    setEntryPrefill({ buffaloId, date, shift });
    setActiveTab('entry');
  };

  const handleOpenBuffaloProfile = (buffaloId) => {
    setSelectedBuffaloId(buffaloId);
    setActiveTab('buffaloes');
  };

  const handleQuickJumpSubmit = (e) => {
    e.preventDefault();
    const norm = normalizeBuffaloNumber(quickJumpQuery);
    if (!norm) return;
    const exact = buffaloes.find((b) => normalizeBuffaloNumber(b.buffalo_number) === norm);
    const partial =
      exact ||
      buffaloes.find(
        (b) =>
          b.buffalo_number?.toUpperCase().includes(norm) ||
          b.buffalo_name?.toUpperCase().includes(norm)
      );
    if (!partial) {
      toast.info(`No buffalo matching "${quickJumpQuery}" found.`);
      return;
    }
    setQuickJumpQuery('');
    handleOpenBuffaloProfile(partial.id);
  };

  const tabs = [
    { id: 'dashboard', label: t('milkModule.tabs.dashboard'), icon: BarChart3 },
    { id: 'entry', label: t('milkModule.tabs.entry'), icon: Droplets },
    { id: 'buffaloes', label: t('milkModule.tabs.buffaloes'), icon: Milk },
    { id: 'batches', label: t('milkModule.tabs.batches'), icon: Layers },
    { id: 'distribution', label: t('milkModule.tabs.distribution'), icon: Truck },
    { id: 'analytics', label: t('milkModule.tabs.analytics'), icon: BarChart3 },
  ];

  return (
    <div className="space-y-6">
      {/* Header + Quick Buffalo Lookup */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#B8754B]">
            Farm Herd &amp; Milk Operations
          </span>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24] mt-0.5">
            {t('milkModule.title')}
          </h1>
          <p className="text-xs sm:text-sm text-[#4A554E] mt-1">{t('milkModule.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={handleQuickJumpSubmit} className="flex items-center gap-2 flex-1 sm:flex-initial">
            <div className="relative flex-1 sm:w-56">
              <Search className="h-4 w-4 text-[#4A554E] absolute left-3 top-2.5" />
              <input
                value={quickJumpQuery}
                onChange={(e) => setQuickJumpQuery(e.target.value)}
                placeholder="Open Buffalo No..."
                className="w-full rounded-xl border border-[#173D32]/20 bg-white pl-9 pr-3 py-2 text-base sm:text-xs font-semibold"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-[#173D32] px-3.5 py-2 text-xs font-bold text-white cursor-pointer"
            >
              Open
            </button>
          </form>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {/* Database Migration Notice (if 016 SQL hasn't been executed by owner yet) */}
      {migrationPending && (
        <div className="rounded-3xl border border-[#B8754B]/50 bg-[#F5E7DC] p-5 space-y-2 text-[#102B24]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 text-[#8F5430] shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs sm:text-sm">
              <p className="font-bold">Database Setup Required for Milk Inventory Module</p>
              <p className="text-xs text-[#292D29]">
                The new Milk Inventory tables (<code className="font-mono">buffaloes</code>,{' '}
                <code className="font-mono">buffalo_batches</code>,{' '}
                <code className="font-mono">buffalo_milk_collections</code>,{' '}
                <code className="font-mono">milk_distribution</code>, etc.) have not been applied in Supabase yet.
                Please review and execute <code className="font-mono">supabase/migrations/016_milk_inventory_module.sql</code> in the Supabase SQL Editor, then click Refresh.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Vaccination Alert Banner */}
      {!migrationPending && (vaccReminders.overdue > 0 || vaccReminders.dueSoon > 0) && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-amber-950 font-semibold">
            <Syringe className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              Vaccination Reminders: <strong>{vaccReminders.overdue} overdue</strong>,{' '}
              <strong>{vaccReminders.dueSoon} due within 7 days</strong>,{' '}
              {vaccReminders.unvaccinated} unvaccinated.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelectedBuffaloId(null);
              setActiveTab('buffaloes');
            }}
            className="font-bold text-[#173D32] hover:underline cursor-pointer"
          >
            Review Vaccinations →
          </button>
        </div>
      )}

      {/* Section Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                active
                  ? 'bg-[#173D32] text-white shadow-xs'
                  : 'bg-white text-[#102B24] border border-[#173D32]/15 hover:bg-[#DCE7D9]/45'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <LoadingSpinner label="Loading milk inventory & herd data..." />
      ) : (
        <>
          {activeTab === 'dashboard' && (
            <MilkDashboardTab
              buffaloes={buffaloes}
              batches={batches}
              collections={collections}
              onQuickRecordMissing={handleQuickRecordMissing}
              onOpenBuffaloProfile={handleOpenBuffaloProfile}
            />
          )}

          {activeTab === 'entry' && (
            <MilkEntryTab
              buffaloes={buffaloes}
              batches={batches}
              batchMembers={batchMembers}
              collections={collections}
              profileId={profile?.id}
              toast={toast}
              prefill={entryPrefill}
              onClearPrefill={() => setEntryPrefill(null)}
              onRefresh={loadAll}
            />
          )}

          {activeTab === 'buffaloes' && (
            <BuffaloManagerTab
              buffaloes={buffaloes}
              batches={batches}
              batchMembers={batchMembers}
              healthRecords={healthRecords}
              vaccinations={vaccinations}
              collections={collections}
              selectedBuffaloId={selectedBuffaloId}
              onSelectBuffaloId={setSelectedBuffaloId}
              profileId={profile?.id}
              settings={settings}
              toast={toast}
              onRefresh={loadAll}
            />
          )}

          {activeTab === 'batches' && (
            <BatchManagerTab
              buffaloes={buffaloes}
              batches={batches}
              batchMembers={batchMembers}
              profileId={profile?.id}
              toast={toast}
              onRefresh={loadAll}
              onOpenBuffaloProfile={handleOpenBuffaloProfile}
            />
          )}

          {activeTab === 'distribution' && (
            <MilkDistributionTab
              collections={collections}
              destinations={destinations}
              distributions={distributions}
              profileId={profile?.id}
              toast={toast}
              onRefresh={loadAll}
            />
          )}

          {activeTab === 'analytics' && (
            <MilkForecastAndReportsTab
              buffaloes={buffaloes}
              batches={batches}
              collections={collections}
              distributions={distributions}
              vaccinations={vaccinations}
              settings={settings}
              toast={toast}
            />
          )}
        </>
      )}
    </div>
  );
}

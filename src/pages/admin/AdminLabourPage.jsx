import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CalendarCheck2,
  CreditCard,
  FileText,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useLanguage } from '../../context/LanguageContext';
import { useDairySettings } from '../../context/DairySettingsContext';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { formatDbError } from '../../utils/formatters';
import {
  getLabourAdjustments,
  getLabourAttendance,
  getLabourAuditLogs,
  getLabourPayments,
  getLabourers,
  isLabourMigrationPendingError,
} from '../../services/labourService';
import { LabourDashboardTab } from '../../components/admin/labour/LabourDashboardTab';
import { LabourListTab } from '../../components/admin/labour/LabourListTab';
import { LabourDetailPanel } from '../../components/admin/labour/LabourDetailPanel';
import { LabourAttendanceTab } from '../../components/admin/labour/LabourAttendanceTab';
import { LabourSalaryTab } from '../../components/admin/labour/LabourSalaryTab';
import { LabourPaymentsTab } from '../../components/admin/labour/LabourPaymentsTab';
import { LabourReportsTab } from '../../components/admin/labour/LabourReportsTab';

export function AdminLabourPage() {
  const { profile } = useAuth();
  const { toast } = useToast();
  const { t } = useLanguage();
  const { settings } = useDairySettings();

  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedLabourerId, setSelectedLabourerId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [migrationPending, setMigrationPending] = useState(false);

  const [labourers, setLabourers] = useState([]);
  const [attendance, setAttendance] = useState([]);
  const [adjustments, setAdjustments] = useState([]);
  const [payments, setPayments] = useState([]);
  const [audits, setAudits] = useState([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [lData, attData, adjData, payData, audData] = await Promise.all([
        getLabourers(),
        getLabourAttendance(),
        getLabourAdjustments(),
        getLabourPayments(),
        getLabourAuditLogs(),
      ]);
      setLabourers(lData);
      setAttendance(attData);
      setAdjustments(adjData);
      setPayments(payData);
      setAudits(audData);
      setMigrationPending(false);
    } catch (err) {
      if (isLabourMigrationPendingError(err)) {
        setMigrationPending(true);
      } else {
        toast.error(formatDbError(err, t('labourModule.errors.loadFailed')));
      }
    } finally {
      setLoading(false);
    }
  }, [toast, t]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const selectedLabourer = useMemo(
    () => labourers.find((l) => l.id === selectedLabourerId) || null,
    [labourers, selectedLabourerId]
  );

  const handleOpenLabourDetails = (labourerId) => {
    setSelectedLabourerId(labourerId);
    setActiveTab('labourers');
  };

  const tabs = [
    { id: 'dashboard', label: t('labourModule.tabs.dashboard'), icon: BarChart3 },
    { id: 'labourers', label: t('labourModule.tabs.labourers'), icon: Users },
    { id: 'attendance', label: t('labourModule.tabs.attendance'), icon: CalendarCheck2 },
    { id: 'salary', label: t('labourModule.tabs.salary'), icon: Wallet },
    { id: 'payments', label: t('labourModule.tabs.payments'), icon: CreditCard },
    { id: 'reports', label: t('labourModule.tabs.reports'), icon: FileText },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#B8754B]">
            {t('labourModule.eyebrow')}
          </span>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#102B24] mt-0.5">
            {t('labourModule.title')}
          </h1>
          <p className="text-xs sm:text-sm text-[#4A554E] mt-1">
            {t('labourModule.subtitle')}
          </p>
        </div>

        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#173D32]/20 bg-white px-3.5 py-2 text-xs font-bold text-[#102B24] hover:bg-[#F8F5EC] cursor-pointer self-start"
        >
          <RefreshCw className="h-3.5 w-3.5" /> {t('labourModule.refresh')}
        </button>
      </div>

      {migrationPending && (
        <div className="rounded-3xl border border-[#B8754B]/50 bg-[#F5E7DC] p-5 text-xs sm:text-sm text-[#102B24]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-5 w-5 text-[#8F5430] shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">{t('labourModule.setupTitle')}</p>
              <p className="mt-1">{t('labourModule.setupBody')}</p>
            </div>
          </div>
        </div>
      )}

      <div className="flex overflow-x-auto gap-2 pb-1">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id !== 'labourers') setSelectedLabourerId(null);
              }}
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold whitespace-nowrap transition cursor-pointer ${
                active
                  ? 'bg-[#173D32] text-white shadow-xs'
                  : 'bg-white border border-[#173D32]/15 text-[#4A554E] hover:bg-[#F8F5EC]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {loading ? (
        <LoadingSpinner label={t('labourModule.loading')} />
      ) : (
        <>
          {activeTab === 'dashboard' && (
            <LabourDashboardTab
              labourers={labourers}
              attendance={attendance}
              adjustments={adjustments}
              payments={payments}
              onOpenDetails={handleOpenLabourDetails}
              onSwitchTab={setActiveTab}
              t={t}
            />
          )}
          {activeTab === 'labourers' && !selectedLabourer && (
            <LabourListTab
              labourers={labourers}
              attendance={attendance}
              adjustments={adjustments}
              payments={payments}
              profileId={profile?.id}
              onOpenDetails={handleOpenLabourDetails}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}
          {activeTab === 'labourers' && selectedLabourer && (
            <LabourDetailPanel
              labourer={selectedLabourer}
              attendance={attendance}
              adjustments={adjustments}
              payments={payments}
              audits={audits}
              settings={settings}
              onBack={() => setSelectedLabourerId(null)}
              toast={toast}
              t={t}
            />
          )}
          {activeTab === 'attendance' && (
            <LabourAttendanceTab
              labourers={labourers}
              attendance={attendance}
              profileId={profile?.id}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}
          {activeTab === 'salary' && (
            <LabourSalaryTab
              labourers={labourers}
              attendance={attendance}
              adjustments={adjustments}
              payments={payments}
              profileId={profile?.id}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}
          {activeTab === 'payments' && (
            <LabourPaymentsTab
              labourers={labourers}
              attendance={attendance}
              adjustments={adjustments}
              payments={payments}
              settings={settings}
              profileId={profile?.id}
              onRefresh={loadAll}
              toast={toast}
              t={t}
            />
          )}
          {activeTab === 'reports' && (
            <LabourReportsTab
              labourers={labourers}
              attendance={attendance}
              adjustments={adjustments}
              payments={payments}
              settings={settings}
              toast={toast}
              t={t}
            />
          )}
        </>
      )}
    </div>
  );
}

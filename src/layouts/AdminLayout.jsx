import { useState } from 'react';
import { NavLink, Outlet, Link, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Milk,
  Warehouse,
  Boxes,
  Package,
  FolderTree,
  Users,
  UserCheck,
  CalendarSync,
  Truck,
  ShoppingCart,
  Receipt,
  CreditCard,
  BookOpen,
  Gauge,
  BarChart3,
  Megaphone,
  QrCode,
  Info,
  Settings,
  ChevronDown,
  ChevronRight,
  LogOut,
  ExternalLink,
  Menu,
  X,
} from 'lucide-react';
import { BrandLogo } from '../components/common/BrandLogo';
import { LanguageSwitcher } from '../components/common/LanguageSwitcher';
import { SetupBanner } from '../components/common/SetupBanner';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';

export function AdminLayout() {
  const { t } = useLanguage();
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState({
    milk: true,
    stock: true,
    labour: true,
    catalog: true,
    operations: true,
    finance: true,
    growth: true,
  });

  const toggleGroup = (key) => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const navGroups = [
    {
      key: 'milk',
      label: 'Milk & Quality',
      items: [
        { to: '/admin/milk-inventory', label: t('admin.farmMilkInventory'), icon: Milk },
        { to: '/admin/collections', label: t('admin.milkCollection'), icon: Milk },
        { to: '/admin/inventory', label: t('admin.milkInventory'), icon: Warehouse },
        { to: '/admin/rates', label: t('admin.rateManagement'), icon: Gauge },
      ],
    },
    {
      key: 'stock',
      label: 'Stock & Supplies',
      items: [
        { to: '/admin/stock-inventory', label: t('admin.stockInventory'), icon: Boxes },
      ],
    },
    {
      key: 'labour',
      label: 'Workforce & Payroll',
      items: [
        { to: '/admin/labour', label: t('admin.labourManagement'), icon: UserCheck },
      ],
    },
    {
      key: 'catalog',
      label: 'Catalog & Customers',
      items: [
        { to: '/admin/products', label: t('admin.products'), icon: Package },
        { to: '/admin/categories', label: t('admin.categories'), icon: FolderTree },
        { to: '/admin/customers', label: t('admin.customers'), icon: Users },
      ],
    },
    {
      key: 'operations',
      label: 'Orders & Deliveries',
      items: [
        { to: '/admin/subscriptions', label: t('admin.subscriptions'), icon: CalendarSync },
        { to: '/admin/deliveries', label: t('admin.dailyDeliveries'), icon: Truck },
        { to: '/admin/orders', label: t('admin.onlineOrders'), icon: ShoppingCart },
      ],
    },
    {
      key: 'finance',
      label: 'Billing & Ledger',
      items: [
        { to: '/admin/billing', label: t('admin.billing'), icon: Receipt },
        { to: '/admin/payments', label: t('admin.payments'), icon: CreditCard },
        { to: '/admin/ledger', label: t('admin.customerLedger'), icon: BookOpen },
        { to: '/admin/reports', label: t('admin.reports'), icon: BarChart3 },
      ],
    },
    {
      key: 'growth',
      label: 'Marketing & Settings',
      items: [
        { to: '/admin/promotions', label: t('admin.promotions'), icon: Megaphone },
        { to: '/admin/qr-code', label: t('admin.qrCode'), icon: QrCode },
        { to: '/admin/dairy-info', label: t('admin.dairyInfo'), icon: Info },
        { to: '/admin/settings', label: t('admin.settings'), icon: Settings },
      ],
    },
  ];

  const handleLogout = async () => {
    await signOut();
    navigate('/admin/login');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#102B24] text-[#F8F5EC]">
      <div className="p-4 border-b border-[#173D32] flex items-center justify-between">
        <Link to="/admin" onClick={() => setSidebarOpen(false)}>
          <BrandLogo light size="sm" />
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close admin sidebar"
          className="lg:hidden p-1.5 rounded-lg text-[#DCE7D9] hover:bg-[#173D32]"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-4">
        <NavLink
          to="/admin"
          end
          onClick={() => setSidebarOpen(false)}
          className={({ isActive }) =>
            `flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
              isActive ? 'bg-[#B8754B] text-white shadow-xs' : 'text-[#DCE7D9] hover:bg-[#173D32]'
            }`
          }
        >
          <LayoutDashboard className="h-4 w-4 shrink-0" />
          <span>{t('admin.dashboard')}</span>
        </NavLink>

        {navGroups.map((group) => (
          <div key={group.key} className="space-y-1">
            <button
              type="button"
              onClick={() => toggleGroup(group.key)}
              aria-expanded={Boolean(openGroups[group.key])}
              className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-[#E8B890]/80 hover:text-white cursor-pointer"
            >
              <span>{group.label}</span>
              {openGroups[group.key] ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
            {openGroups[group.key] && (
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setSidebarOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                          isActive
                            ? 'bg-[#173D32] text-white ring-1 ring-[#B8754B]/50 shadow-xs'
                            : 'text-[#DCE7D9]/85 hover:bg-[#173D32]/65 hover:text-white'
                        }`
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="p-3 border-t border-[#173D32] space-y-2">
        <Link
          to="/"
          className="flex items-center justify-center gap-2 rounded-xl border border-[#DCE7D9]/25 px-3 py-2 text-xs font-semibold text-[#F8F5EC] hover:bg-[#173D32] transition"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Open Customer Storefront
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-red-950/60 hover:bg-red-900 px-3 py-2 text-xs font-semibold text-red-200 transition cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          {t('nav.logout')}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8F5EC]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-68 shrink-0 sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div className="w-72 max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Close navigation menu"
            className="flex-1 bg-black/50"
            onClick={() => setSidebarOpen(false)}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <SetupBanner />
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur-md border-b border-[#173D32]/10 px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-[#173D32]/15 bg-[#F8F5EC] text-[#102B24]"
              aria-label="Open admin sidebar"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#B8754B]">
                Admin Management Portal
              </p>
              <p className="text-sm font-bold text-[#102B24] truncate">
                {profile?.full_name || 'Dairy Administrator'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <LanguageSwitcher compact />
          </div>
        </header>

        <main className="flex-1 p-3.5 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto min-w-0">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

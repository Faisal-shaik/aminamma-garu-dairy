import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const ROUTE_TITLES = [
  { prefix: '/products/', title: 'Product Details — Aminamma Gari Dairy' },
  { prefix: '/products', title: 'Fresh Dairy Products — Aminamma Gari Dairy' },
  { prefix: '/subscriptions', title: 'Milk Subscriptions — Aminamma Gari Dairy' },
  { prefix: '/about', title: 'About Our Farm & Dairy — Aminamma Gari Dairy' },
  { prefix: '/track-order', title: 'Track Your Order — Aminamma Gari Dairy' },
  { prefix: '/cart', title: 'Shopping Cart — Aminamma Gari Dairy' },
  { prefix: '/checkout', title: 'Checkout — Aminamma Gari Dairy' },
  { prefix: '/account', title: 'Customer Account — Aminamma Gari Dairy' },
  { prefix: '/login', title: 'Customer Sign In — Aminamma Gari Dairy' },
  { prefix: '/register', title: 'Create Free Account — Aminamma Gari Dairy' },
  { prefix: '/forgot-password', title: 'Reset Password — Aminamma Gari Dairy' },
  { prefix: '/reset-password', title: 'Set New Password — Aminamma Gari Dairy' },
  { prefix: '/admin/login', title: 'Admin Sign In — Aminamma Gari Dairy' },
  { prefix: '/admin/milk-inventory', title: 'Milk Inventory & Herd Management — Aminamma Gari Dairy' },
  { prefix: '/admin/stock-inventory', title: 'Stock Inventory Management — Aminamma Gari Dairy' },
  { prefix: '/admin/labour', title: 'Labour Management & Payroll — Aminamma Gari Dairy' },
  { prefix: '/admin', title: 'Admin Portal — Aminamma Gari Dairy' },
];

const DEFAULT_TITLE = 'Aminamma Gari Dairy — Pure Freshness, Straight from Our Farm to Your Home';

export function resolveRouteDocumentTitle(pathname = '/') {
  if (pathname === '/') return DEFAULT_TITLE;
  const hit = ROUTE_TITLES.find((r) => pathname.startsWith(r.prefix));
  return hit ? hit.title : DEFAULT_TITLE;
}

export function RouteTitleManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = resolveRouteDocumentTitle(pathname);
    }
  }, [pathname]);

  return null;
}

import { Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { LanguageProvider } from './context/LanguageContext';
import { ToastProvider } from './context/ToastContext';
import { DairySettingsProvider } from './context/DairySettingsContext';
import { AuthProvider } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { LiveSyncProvider } from './context/LiveSyncContext';
import { ProtectedRoute } from './components/common/ProtectedRoute';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { LoadingSpinner } from './components/common/LoadingSpinner';
import { PwaUpdateBanner } from './components/common/PwaUpdateBanner';
import { RouteTitleManager } from './components/common/RouteTitleManager';
import { lazyPage } from './utils/pwaUpdate';

import { CustomerLayout } from './layouts/CustomerLayout';
import { HomePage } from './pages/customer/HomePage';

const AdminLayout = lazyPage(() => import('./layouts/AdminLayout'), 'AdminLayout');

// Auth Pages
const LoginPage = lazyPage(() => import('./pages/auth/LoginPage'), 'LoginPage');
const RegisterPage = lazyPage(() => import('./pages/auth/RegisterPage'), 'RegisterPage');
const ForgotPasswordPage = lazyPage(() => import('./pages/auth/ForgotPasswordPage'), 'ForgotPasswordPage');
const ResetPasswordPage = lazyPage(() => import('./pages/auth/ResetPasswordPage'), 'ResetPasswordPage');
const AdminLoginPage = lazyPage(() => import('./pages/auth/AdminLoginPage'), 'AdminLoginPage');

// Customer Pages
const ProductsPage = lazyPage(() => import('./pages/customer/ProductsPage'), 'ProductsPage');
const ProductDetailsPage = lazyPage(() => import('./pages/customer/ProductDetailsPage'), 'ProductDetailsPage');
const CartPage = lazyPage(() => import('./pages/customer/CartPage'), 'CartPage');
const CheckoutPage = lazyPage(() => import('./pages/customer/CheckoutPage'), 'CheckoutPage');
const TrackOrderPage = lazyPage(() => import('./pages/customer/TrackOrderPage'), 'TrackOrderPage');
const AboutDairyPage = lazyPage(() => import('./pages/customer/AboutDairyPage'), 'AboutDairyPage');
const SubscriptionsPublicPage = lazyPage(() => import('./pages/customer/SubscriptionsPublicPage'), 'SubscriptionsPublicPage');
const CustomerAccountPage = lazyPage(() => import('./pages/customer/CustomerAccountPage'), 'CustomerAccountPage');

// Admin Pages
const AdminDashboardPage = lazyPage(() => import('./pages/admin/AdminDashboardPage'), 'AdminDashboardPage');
const AdminCollectionsPage = lazyPage(() => import('./pages/admin/AdminCollectionsPage'), 'AdminCollectionsPage');
const AdminMilkInventoryPage = lazyPage(() => import('./pages/admin/AdminMilkInventoryPage'), 'AdminMilkInventoryPage');
const AdminStockInventoryPage = lazyPage(() => import('./pages/admin/AdminStockInventoryPage'), 'AdminStockInventoryPage');
const AdminLabourPage = lazyPage(() => import('./pages/admin/AdminLabourPage'), 'AdminLabourPage');
const AdminInventoryPage = lazyPage(() => import('./pages/admin/AdminInventoryPage'), 'AdminInventoryPage');
const AdminProductsPage = lazyPage(() => import('./pages/admin/AdminProductsPage'), 'AdminProductsPage');
const AdminCategoriesPage = lazyPage(() => import('./pages/admin/AdminCategoriesPage'), 'AdminCategoriesPage');
const AdminCustomersPage = lazyPage(() => import('./pages/admin/AdminCustomersPage'), 'AdminCustomersPage');
const AdminSubscriptionsPage = lazyPage(() => import('./pages/admin/AdminSubscriptionsPage'), 'AdminSubscriptionsPage');
const AdminDeliveriesPage = lazyPage(() => import('./pages/admin/AdminDeliveriesPage'), 'AdminDeliveriesPage');
const AdminOrdersPage = lazyPage(() => import('./pages/admin/AdminOrdersPage'), 'AdminOrdersPage');
const AdminBillingPage = lazyPage(() => import('./pages/admin/AdminBillingPage'), 'AdminBillingPage');
const AdminPaymentsPage = lazyPage(() => import('./pages/admin/AdminPaymentsPage'), 'AdminPaymentsPage');
const AdminLedgerPage = lazyPage(() => import('./pages/admin/AdminLedgerPage'), 'AdminLedgerPage');
const AdminRateManagementPage = lazyPage(() => import('./pages/admin/AdminRateManagementPage'), 'AdminRateManagementPage');
const AdminReportsPage = lazyPage(() => import('./pages/admin/AdminReportsPage'), 'AdminReportsPage');
const AdminPromotionsPage = lazyPage(() => import('./pages/admin/AdminPromotionsPage'), 'AdminPromotionsPage');
const AdminQrCodePage = lazyPage(() => import('./pages/admin/AdminQrCodePage'), 'AdminQrCodePage');
const AdminDairyInfoPage = lazyPage(() => import('./pages/admin/AdminDairyInfoPage'), 'AdminDairyInfoPage');
const AdminSettingsPage = lazyPage(() => import('./pages/admin/AdminSettingsPage'), 'AdminSettingsPage');

export function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <LanguageProvider>
          <ToastProvider>
            <DairySettingsProvider>
              <AuthProvider>
                <CartProvider>
                  <LiveSyncProvider>
                    <RouteTitleManager />
                    <PwaUpdateBanner />
                    <Suspense fallback={<LoadingSpinner fullScreen label="Loading page..." />}>
                      <Routes>
                      {/* Customer Storefront & Portal */}
                      <Route element={<CustomerLayout />}>
                        <Route path="/" element={<HomePage />} />
                        <Route path="/products" element={<ProductsPage />} />
                        <Route path="/products/:id" element={<ProductDetailsPage />} />
                        <Route path="/cart" element={<CartPage />} />
                        <Route path="/checkout" element={<CheckoutPage />} />
                        <Route path="/track-order" element={<TrackOrderPage />} />
                        <Route path="/about" element={<AboutDairyPage />} />
                        <Route path="/subscriptions" element={<SubscriptionsPublicPage />} />

                        <Route path="/login" element={<LoginPage />} />
                        <Route path="/register" element={<RegisterPage />} />
                        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                        <Route path="/reset-password" element={<ResetPasswordPage />} />

                        <Route
                          path="/account/*"
                          element={
                            <ProtectedRoute>
                              <CustomerAccountPage />
                            </ProtectedRoute>
                          }
                        />
                      </Route>

                      {/* Admin Auth */}
                      <Route path="/admin/login" element={<AdminLoginPage />} />

                      {/* Protected Admin Portal */}
                      <Route
                        path="/admin"
                        element={
                          <ProtectedRoute requireAdmin>
                            <AdminLayout />
                          </ProtectedRoute>
                        }
                      >
                        <Route index element={<AdminDashboardPage />} />
                        <Route path="collections" element={<AdminCollectionsPage />} />
                        <Route path="milk-inventory" element={<AdminMilkInventoryPage />} />
                        <Route path="stock-inventory" element={<AdminStockInventoryPage />} />
                        <Route path="labour" element={<AdminLabourPage />} />
                        <Route path="inventory" element={<AdminInventoryPage />} />
                        <Route path="products" element={<AdminProductsPage />} />
                        <Route path="categories" element={<AdminCategoriesPage />} />
                        <Route path="customers" element={<AdminCustomersPage />} />
                        <Route path="subscriptions" element={<AdminSubscriptionsPage />} />
                        <Route path="deliveries" element={<AdminDeliveriesPage />} />
                        <Route path="orders" element={<AdminOrdersPage />} />
                        <Route path="billing" element={<AdminBillingPage />} />
                        <Route path="payments" element={<AdminPaymentsPage />} />
                        <Route path="ledger" element={<AdminLedgerPage />} />
                        <Route path="rates" element={<AdminRateManagementPage />} />
                        <Route path="reports" element={<AdminReportsPage />} />
                        <Route path="promotions" element={<AdminPromotionsPage />} />
                        <Route path="qr-code" element={<AdminQrCodePage />} />
                        <Route path="dairy-info" element={<AdminDairyInfoPage />} />
                        <Route path="settings" element={<AdminSettingsPage />} />
                      </Route>

                      <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                  </Suspense>
                  </LiveSyncProvider>
                </CartProvider>
              </AuthProvider>
            </DairySettingsProvider>
          </ToastProvider>
        </LanguageProvider>
      </ErrorBoundary>
    </BrowserRouter>
  );
}

export default App;

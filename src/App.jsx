import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { LanguageProvider } from './context/LanguageContext';
import { ToastProvider } from './context/ToastContext';
import { DairySettingsProvider } from './context/DairySettingsContext';
import { AuthProvider } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { ProtectedRoute } from './components/common/ProtectedRoute';

import { CustomerLayout } from './layouts/CustomerLayout';
import { AdminLayout } from './layouts/AdminLayout';

// Auth Pages
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterPage } from './pages/auth/RegisterPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { AdminLoginPage } from './pages/auth/AdminLoginPage';

// Customer Pages
import { HomePage } from './pages/customer/HomePage';
import { ProductsPage } from './pages/customer/ProductsPage';
import { ProductDetailsPage } from './pages/customer/ProductDetailsPage';
import { CartPage } from './pages/customer/CartPage';
import { CheckoutPage } from './pages/customer/CheckoutPage';
import { TrackOrderPage } from './pages/customer/TrackOrderPage';
import { AboutDairyPage } from './pages/customer/AboutDairyPage';
import { SubscriptionsPublicPage } from './pages/customer/SubscriptionsPublicPage';
import { CustomerAccountPage } from './pages/customer/CustomerAccountPage';

// Admin Pages
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminCollectionsPage } from './pages/admin/AdminCollectionsPage';
import { AdminInventoryPage } from './pages/admin/AdminInventoryPage';
import { AdminProductsPage } from './pages/admin/AdminProductsPage';
import { AdminCategoriesPage } from './pages/admin/AdminCategoriesPage';
import { AdminCustomersPage } from './pages/admin/AdminCustomersPage';
import { AdminSubscriptionsPage } from './pages/admin/AdminSubscriptionsPage';
import { AdminDeliveriesPage } from './pages/admin/AdminDeliveriesPage';
import { AdminOrdersPage } from './pages/admin/AdminOrdersPage';
import { AdminBillingPage } from './pages/admin/AdminBillingPage';
import { AdminPaymentsPage } from './pages/admin/AdminPaymentsPage';
import { AdminLedgerPage } from './pages/admin/AdminLedgerPage';
import { AdminRateManagementPage } from './pages/admin/AdminRateManagementPage';
import { AdminReportsPage } from './pages/admin/AdminReportsPage';
import { AdminPromotionsPage } from './pages/admin/AdminPromotionsPage';
import { AdminQrCodePage } from './pages/admin/AdminQrCodePage';
import { AdminDairyInfoPage } from './pages/admin/AdminDairyInfoPage';
import { AdminSettingsPage } from './pages/admin/AdminSettingsPage';

export function App() {
  return (
    <BrowserRouter>
      <LanguageProvider>
        <ToastProvider>
          <DairySettingsProvider>
            <AuthProvider>
              <CartProvider>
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
              </CartProvider>
            </AuthProvider>
          </DairySettingsProvider>
        </ToastProvider>
      </LanguageProvider>
    </BrowserRouter>
  );
}

export default App;

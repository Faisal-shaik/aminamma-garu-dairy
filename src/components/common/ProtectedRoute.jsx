import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { LoadingSpinner } from './LoadingSpinner';

export function ProtectedRoute({ children, requireAdmin = false }) {
  const { user, isAdmin, isActive, loading, signOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return <LoadingSpinner fullScreen label="Verifying access..." />;
  }

  if (!user) {
    const loginPath = requireAdmin ? '/admin/login' : '/login';
    return <Navigate to={loginPath} state={{ from: location }} replace />;
  }

  if (!isActive) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-5 sm:p-8 text-center shadow-sm">
          <h2 className="font-display text-xl font-bold text-red-800">Account Deactivated</h2>
          <p className="mt-2 text-sm text-[#5A645A]">
            Your Aminamma Gari Dairy account is currently inactive. Please contact the dairy administrator for assistance.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
            >
              Sign Out
            </button>
            <Link
              to="/"
              className="inline-flex rounded-xl bg-[#1B5E20] px-5 py-2 text-sm font-semibold text-white hover:bg-[#143D18]"
            >
              Return to Storefront
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (requireAdmin && !isAdmin) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-5 sm:p-8 text-center shadow-sm">
          <h2 className="font-display text-xl font-bold text-red-800">Admin Access Required</h2>
          <p className="mt-2 text-sm text-[#5A645A]">
            Your account does not have administrator permissions for the Aminamma Gari Dairy Admin Portal.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-100 cursor-pointer"
            >
              Sign Out
            </button>
            <Link
              to="/"
              className="inline-flex rounded-xl bg-[#1B5E20] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#143D18]"
            >
              Return to Storefront
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return children;
}

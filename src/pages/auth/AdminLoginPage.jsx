import { useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck, Lock, Mail } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { BrandLogo } from '../../components/common/BrandLogo';
import { formatAuthError } from '../../utils/authHelpers';
import { parseAuthRedirectOutcome } from '../../utils/adminEmailChange';

export function AdminLoginPage() {
  const { signIn, signOut } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);

  const fromLocation = location.state?.from;
  const redirectFeedback = parseAuthRedirectOutcome({
    search: fromLocation?.search || location.search || '',
    hash: fromLocation?.hash || location.hash || '',
  });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const { profile } = await signIn({ email, password });
      if (profile?.roles?.name !== 'admin' || profile?.is_active === false) {
        await signOut();
        toast.error('Access denied: this account does not have active Administrator privileges.');
        return;
      }
      toast.success('Welcome to Aminamma Gari Dairy Admin Portal');
      const targetPath =
        fromLocation?.pathname && fromLocation.pathname.startsWith('/admin')
          ? `${fromLocation.pathname}${fromLocation.search || ''}`
          : '/admin';
      navigate(targetPath, { replace: true });
    } catch (err) {
      toast.error(formatAuthError(err, 'Admin sign in failed.'));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#143D18] flex items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md rounded-3xl bg-[#FFFDF8] p-5 sm:p-8 shadow-2xl border border-[#F6C945]/30">
        <div className="text-center mb-6">
          <div className="flex justify-center mb-3">
            <BrandLogo size="md" />
          </div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#E6F3E6] px-3 py-1 text-xs font-bold text-[#143D18] mb-2">
            <ShieldCheck className="h-3.5 w-3.5 text-[#1B5E20]" />
            Protected Admin Portal
          </div>
          <h1 className="font-display text-2xl font-bold text-[#143D18]">Administrator Sign In</h1>
          <p className="text-xs text-[#5A645A] mt-1">
            Manage milk collection, inventory, deliveries, subscriptions & billing.
          </p>
        </div>

        {redirectFeedback.type === 'error' && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
            {redirectFeedback.message}
          </div>
        )}
        {redirectFeedback.type === 'notice' && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            {redirectFeedback.message}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#143D18] mb-1">Admin Email</label>
            <div className="relative">
              <Mail className="h-4 w-4 text-[#5A645A] absolute left-3.5 top-3" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@yourdomain.com"
                className="w-full rounded-xl border border-gray-200 bg-white pl-10 pr-4 py-2.5 text-base sm:text-sm focus:border-[#1B5E20] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#143D18] mb-1">Password</label>
            <div className="relative">
              <Lock className="h-4 w-4 text-[#5A645A] absolute left-3.5 top-3" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-gray-200 bg-white pl-10 pr-4 py-2.5 text-base sm:text-sm focus:border-[#1B5E20] focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#1B5E20] py-3 text-sm font-bold text-white hover:bg-[#143D18] transition disabled:opacity-60 cursor-pointer"
          >
            {submitting ? 'Authenticating...' : 'Sign In to Admin Portal'}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-gray-100 flex items-center justify-between text-xs">
          <Link to="/forgot-password" className="font-semibold text-[#2E7D32] hover:underline">
            Reset Password
          </Link>
          <Link to="/" className="font-semibold text-[#5A645A] hover:text-[#143D18]">
            ← Back to Storefront
          </Link>
        </div>
      </div>
    </div>
  );
}

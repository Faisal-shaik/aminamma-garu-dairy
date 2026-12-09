import { useRef, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { LogIn, Mail, Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { BrandLogo } from '../../components/common/BrandLogo';
import { formatAuthError, normalizeEmail } from '../../utils/authHelpers';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export function LoginPage() {
  const { signIn, signOut } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(schema) });

  const onSubmit = async (values) => {
    if (submitLockRef.current || submitting) return;
    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const { profile } = await signIn({
        email: normalizeEmail(values.email),
        password: values.password,
      });
      if (profile?.is_active === false) {
        await signOut();
        toast.error('Your account has been deactivated. Please contact the dairy administrator.');
        return;
      }
      toast.success('Welcome back to Aminamma Gari Dairy!');
      const redirectTo = location.state?.from?.pathname;
      if (redirectTo) {
        navigate(redirectTo, { replace: true });
      } else if (profile?.roles?.name === 'admin') {
        navigate('/admin', { replace: true });
      } else {
        navigate('/account', { replace: true });
      }
    } catch (err) {
      toast.error(formatAuthError(err, 'Login failed. Please check your credentials.'));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md rounded-3xl bg-white border border-[#1B5E20]/10 p-5 sm:p-8 shadow-sm">
        <div className="text-center mb-6">
          <div className="flex justify-center mb-3">
            <BrandLogo size="md" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#143D18]">Customer Sign In</h1>
          <p className="text-sm text-[#5A645A] mt-1">
            Access your orders, daily subscriptions, and monthly bills.
          </p>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#143D18] mb-1">Email Address</label>
            <div className="relative">
              <Mail className="h-4 w-4 text-[#5A645A] absolute left-3.5 top-3" />
              <input
                type="email"
                {...register('email')}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-gray-200 bg-[#FAF6EE]/50 pl-10 pr-4 py-2.5 text-base sm:text-sm focus:border-[#1B5E20] focus:outline-none"
              />
            </div>
            {errors.email && <p className="text-xs text-red-600 mt-1">{errors.email.message}</p>}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-[#143D18]">Password</label>
              <Link to="/forgot-password" className="text-xs font-semibold text-[#2E7D32] hover:underline">
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <Lock className="h-4 w-4 text-[#5A645A] absolute left-3.5 top-3" />
              <input
                type="password"
                {...register('password')}
                placeholder="••••••••"
                className="w-full rounded-xl border border-gray-200 bg-[#FAF6EE]/50 pl-10 pr-4 py-2.5 text-base sm:text-sm focus:border-[#1B5E20] focus:outline-none"
              />
            </div>
            {errors.password && <p className="text-xs text-red-600 mt-1">{errors.password.message}</p>}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#1B5E20] py-3 text-sm font-bold text-white hover:bg-[#143D18] transition disabled:opacity-60 cursor-pointer"
          >
            <LogIn className="h-4 w-4" />
            {submitting ? 'Signing In...' : 'Sign In'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-gray-100 text-center space-y-2 text-sm">
          <p className="text-[#5A645A]">
            New to Aminamma Gari Dairy?{' '}
            <Link to="/register" className="font-bold text-[#1B5E20] hover:underline">
              Create Account
            </Link>
          </p>
          <p className="text-xs text-[#5A645A]">
            Administrator?{' '}
            <Link to="/admin/login" className="font-semibold text-[#143D18] hover:underline">
              Sign in to Admin Portal
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

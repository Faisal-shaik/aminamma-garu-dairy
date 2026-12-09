import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { BrandLogo } from '../../components/common/BrandLogo';
import { formatAuthError, normalizeEmail, resolveSignupOutcome } from '../../utils/authHelpers';

const schema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required'),
  mobile: z.string().trim().regex(/^[0-9]{10}$/, 'Enter a valid 10-digit mobile number'),
  email: z.string().trim().email('Enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export function RegisterPage() {
  const { signUp } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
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
      const res = await signUp({
        ...values,
        fullName: values.fullName.trim(),
        mobile: values.mobile.trim(),
        email: normalizeEmail(values.email),
      });
      const outcome = resolveSignupOutcome(res);
      toast.success(outcome.message);
      navigate(outcome.redirectTo, { replace: true });
    } catch (err) {
      toast.error(formatAuthError(err, 'Registration failed. Please try again.'));
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-8 shadow-sm">
        <div className="text-center mb-6">
          <div className="flex justify-center mb-3">
            <BrandLogo size="md" />
          </div>
          <h1 className="font-display text-2xl font-bold text-[#102B24]">Create Free Customer Account</h1>
          <p className="text-sm text-[#4A554E] mt-1">
            100% free registration & usage — order fresh milk, manage subscriptions, and view bills with zero platform fees.
          </p>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Full Name</label>
            <input
              type="text"
              {...register('fullName')}
              placeholder="e.g., Lakshmi Narayana"
              className="w-full rounded-xl border border-gray-200 bg-[#F8F5EC]/50 px-4 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none"
            />
            {errors.fullName && <p className="text-xs text-red-600 mt-1">{errors.fullName.message}</p>}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Mobile Number</label>
            <input
              type="tel"
              {...register('mobile')}
              placeholder="10-digit mobile number"
              className="w-full rounded-xl border border-gray-200 bg-[#F8F5EC]/50 px-4 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none"
            />
            {errors.mobile && <p className="text-xs text-red-600 mt-1">{errors.mobile.message}</p>}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Email Address</label>
            <input
              type="email"
              {...register('email')}
              placeholder="you@example.com"
              className="w-full rounded-xl border border-gray-200 bg-[#F8F5EC]/50 px-4 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none"
            />
            {errors.email && <p className="text-xs text-red-600 mt-1">{errors.email.message}</p>}
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#102B24] mb-1">Password</label>
            <input
              type="password"
              {...register('password')}
              placeholder="Minimum 6 characters"
              className="w-full rounded-xl border border-gray-200 bg-[#F8F5EC]/50 px-4 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none"
            />
            {errors.password && <p className="text-xs text-red-600 mt-1">{errors.password.message}</p>}
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#173D32] py-3 text-sm font-bold text-white hover:bg-[#102B24] transition disabled:opacity-60 cursor-pointer"
          >
            <UserPlus className="h-4 w-4" />
            {submitting ? 'Creating Account...' : 'Create Account'}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-[#4A554E]">
          Already have an account?{' '}
          <Link to="/login" className="font-bold text-[#173D32] hover:underline">
            Sign In
          </Link>
        </p>
      </div>
    </div>
  );
}

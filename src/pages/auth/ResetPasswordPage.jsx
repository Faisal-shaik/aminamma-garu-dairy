import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingSpinner } from '../../components/common/LoadingSpinner';
import { formatAuthError } from '../../utils/authHelpers';

export function ResetPasswordPage() {
  const { session, loading: authLoading, signOut } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const submitLockRef = useRef(false);

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || loading) return;
    if (!supabase) {
      toast.error('Supabase is not configured. Please check environment settings.');
      return;
    }
    if (!session) {
      toast.error('Your password reset link has expired or is invalid. Please request a new one.');
      return;
    }
    if (password.length < 6) {
      toast.error('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      toast.error('Passwords do not match.');
      return;
    }
    submitLockRef.current = true;
    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      await signOut();
      toast.success('Password updated successfully! Please sign in with your new password.');
      navigate('/login', { replace: true });
    } catch (err) {
      toast.error(formatAuthError(err, 'Failed to update password.'));
    } finally {
      submitLockRef.current = false;
      setLoading(false);
    }
  };

  if (authLoading) {
    return <LoadingSpinner fullScreen label="Verifying password reset link..." />;
  }

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md rounded-3xl bg-white border border-[#173D32]/10 p-5 sm:p-8 shadow-sm">
        <h1 className="font-display text-2xl font-bold text-[#102B24]">Set New Password</h1>
        {!session ? (
          <div className="mt-4 space-y-4">
            <p className="text-sm text-[#4A554E]">
              This password reset link is missing or has expired. Please request a new reset link.
            </p>
            <Link
              to="/forgot-password"
              className="inline-flex w-full items-center justify-center rounded-xl bg-[#173D32] py-3 text-sm font-bold text-white hover:bg-[#102B24]"
            >
              Request New Reset Link
            </Link>
          </div>
        ) : (
          <form onSubmit={handleUpdate} className="mt-5 space-y-4">
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter new password"
              className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-base sm:text-sm focus:border-[#173D32] focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#173D32] py-3 text-sm font-bold text-white hover:bg-[#102B24] disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

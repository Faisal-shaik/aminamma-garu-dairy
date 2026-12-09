import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Mail, ArrowLeft } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatAuthError } from '../../utils/authHelpers';

export function ForgotPasswordPage() {
  const { resetPassword } = useAuth();
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const submitLockRef = useRef(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitLockRef.current || loading) return;
    submitLockRef.current = true;
    setLoading(true);
    try {
      await resetPassword(email);
      setSent(true);
      toast.success('Password reset instructions sent to your email.');
    } catch (err) {
      toast.error(formatAuthError(err, 'Could not send reset email.'));
    } finally {
      submitLockRef.current = false;
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[75vh] flex items-center justify-center px-4 py-8 sm:py-12">
      <div className="w-full max-w-md rounded-3xl bg-white border border-[#1B5E20]/10 p-5 sm:p-8 shadow-sm">
        <h1 className="font-display text-2xl font-bold text-[#143D18]">Reset Your Password</h1>
        <p className="text-sm text-[#5A645A] mt-1">
          Enter your registered email and we will send you a password recovery link.
        </p>

        {sent ? (
          <div className="mt-6 rounded-2xl bg-[#E6F3E6] p-4 text-sm text-[#143D18]">
            Check your inbox for the reset link. You can close this page or return to login.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="relative">
              <label htmlFor="forgot-password-email" className="sr-only">Email address</label>
              <Mail className="h-4 w-4 text-[#5A645A] absolute left-3.5 top-3.5 sm:top-3" />
              <input
                id="forgot-password-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-gray-200 bg-[#FAF6EE]/50 pl-10 pr-4 py-2.5 text-base sm:text-sm focus:border-[#1B5E20] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#1B5E20] py-3 text-sm font-bold text-white hover:bg-[#143D18] disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Sending...' : 'Send Reset Link'}
            </button>
          </form>
        )}

        <Link to="/login" className="mt-5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B5E20] hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Sign In
        </Link>
      </div>
    </div>
  );
}

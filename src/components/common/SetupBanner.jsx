import { AlertCircle } from 'lucide-react';
import { isSupabaseConfigured } from '../../lib/supabase';

export function SetupBanner() {
  if (isSupabaseConfigured) return null;

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-amber-950 text-xs sm:text-sm no-print">
      <div className="max-w-7xl mx-auto flex items-start gap-2.5">
        <AlertCircle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
        <p className="min-w-0 break-words leading-relaxed">
          <strong>Configuration Required:</strong> Set <code className="bg-amber-100 px-1 rounded">VITE_SUPABASE_URL</code> and{' '}
          <code className="bg-amber-100 px-1 rounded">VITE_SUPABASE_ANON_KEY</code> in <code className="bg-amber-100 px-1 rounded">.env</code> and apply migrations in{' '}
          <code className="bg-amber-100 px-1 rounded">supabase/migrations/</code> to enable live database operations.
        </p>
      </div>
    </div>
  );
}

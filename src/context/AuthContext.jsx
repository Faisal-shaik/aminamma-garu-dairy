import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { normalizeEmail } from '../utils/authHelpers';
import {
  requestAdminEmailChange,
  syncAdminProfileEmailIfNeeded,
} from '../utils/adminEmailChange';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);

  const fetchProfile = useCallback(async (authUser) => {
    if (!supabase || !authUser) {
      setProfile(null);
      return null;
    }
    const { data, error } = await supabase
      .from('profiles')
      .select('*, roles(name, description)')
      .eq('user_id', authUser.id)
      .maybeSingle();

    if (error) {
      console.error('Error loading profile:', error.message);
      setProfile(null);
      return null;
    }

    let resolvedProfile = data;
    if (resolvedProfile && authUser?.email) {
      try {
        const syncResult = await syncAdminProfileEmailIfNeeded({
          supabaseClient: supabase,
          authUser,
          profile: resolvedProfile,
        });
        if (syncResult?.profile) {
          resolvedProfile = syncResult.profile;
        }
      } catch (syncErr) {
        console.warn('Could not sync administrator profile email:', syncErr?.message || syncErr);
      }
    }

    setProfile(resolvedProfile);
    return resolvedProfile;
  }, []);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setLoading(false);
      return;
    }

    let mounted = true;
    supabase.auth
      .getSession()
      .then(async ({ data: { session: initialSession } }) => {
        if (!mounted) return;
        setSession(initialSession);
        setUser(initialSession?.user ?? null);
        if (initialSession?.user) {
          await fetchProfile(initialSession.user);
        }
      })
      .catch((err) => {
        console.error('Error initializing auth session:', err?.message || err);
        if (!mounted) return;
        setSession(null);
        setUser(null);
        setProfile(null);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!mounted) return;
      setSession(nextSession);
      setUser(nextSession?.user ?? null);
      if (nextSession?.user) {
        await fetchProfile(nextSession.user);
      } else {
        setProfile(null);
      }
      if (mounted) setLoading(false);
    });

    return () => {
      mounted = false;
      listener?.subscription?.unsubscribe();
    };
  }, [fetchProfile]);

  const signIn = async ({ email, password }) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const normalizedEmail = normalizeEmail(email);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    });
    if (error) throw error;
    const activeUser = data.session?.user ?? data.user ?? null;
    if (data.session) {
      setSession(data.session);
      setUser(activeUser);
    }
    const loadedProfile = activeUser ? await fetchProfile(activeUser) : null;
    return { ...data, profile: loadedProfile };
  };

  const signUp = async ({ email, password, fullName, mobile }) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const normalizedEmail = normalizeEmail(email);
    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        data: {
          full_name: String(fullName || '').trim(),
          mobile: String(mobile || '').trim(),
        },
      },
    });
    if (error) throw error;
    if (Array.isArray(data?.user?.identities) && data.user.identities.length === 0) {
      throw new Error('An account with this email already exists. Please sign in instead.');
    }
    const activeSession = data.session ?? null;
    const activeUser = activeSession?.user ?? data.user ?? null;
    if (activeSession) {
      setSession(activeSession);
      setUser(activeUser);
    }
    const loadedProfile = activeSession?.user ? await fetchProfile(activeSession.user) : null;
    return { ...data, session: activeSession, user: activeUser, profile: loadedProfile };
  };

  const signOut = async () => {
    if (!supabase) return;
    try {
      const { error } = await supabase.auth.signOut();
      if (error) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      }
    } catch {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    } finally {
      setSession(null);
      setUser(null);
      setProfile(null);
    }
  };

  const resetPassword = async (email) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const normalizedEmail = normalizeEmail(email);
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw error;
  };

  const refreshAuthSession = useCallback(async () => {
    if (!supabase) return { user: null, session: null, profile: null };
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;

    let latestUser = userData?.user ?? null;
    const { data: sessionData } = await supabase.auth.getSession();
    let latestSession = sessionData?.session ?? null;

    if (
      latestUser &&
      latestSession?.user &&
      normalizeEmail(latestUser.email) !== normalizeEmail(latestSession.user.email)
    ) {
      const { data: refreshed } = await supabase.auth.refreshSession().catch(() => ({ data: null }));
      if (refreshed?.session) {
        latestSession = refreshed.session;
        latestUser = refreshed.user ?? refreshed.session.user ?? latestUser;
      }
    }

    setSession(latestSession);
    setUser(latestUser);
    const loadedProfile = latestUser ? await fetchProfile(latestUser) : null;
    return { user: latestUser, session: latestSession, profile: loadedProfile };
  }, [fetchProfile]);

  const updateAdminEmail = async ({ newEmail, confirmEmail, redirectTo }) => {
    if (!supabase) throw new Error('Supabase is not configured');
    const { data: userData, error: userError } = await supabase.auth.getUser();
    if (userError) throw userError;

    const latestUser = userData?.user ?? user;
    if (latestUser) {
      setUser(latestUser);
    }
    const latestProfile = latestUser ? await fetchProfile(latestUser) : profile;

    const outcome = await requestAdminEmailChange({
      supabaseClient: supabase,
      authUser: latestUser,
      profile: latestProfile,
      newEmail,
      confirmEmail,
      emailRedirectTo: redirectTo,
    });

    if (outcome.user) {
      setUser(outcome.user);
    }
    if (outcome.status === 'updated' && outcome.profile) {
      setProfile(outcome.profile);
    }
    return outcome;
  };

  const roleName = profile?.roles?.name || 'customer';
  const isActive = profile ? profile.is_active !== false : true;
  const isAdmin = Boolean(user && roleName === 'admin' && isActive);

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        roleName,
        isActive,
        isAdmin,
        loading,
        signIn,
        signUp,
        signOut,
        resetPassword,
        refreshProfile: () => fetchProfile(user),
        refreshAuthSession,
        updateAdminEmail,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

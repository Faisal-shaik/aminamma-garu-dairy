// Edge Function: delete-account
// Allows:
//   1) An active customer to delete their own account (self-service)
//   2) An active admin to delete a non-admin customer account
// Enforces unpaid-dues and active-order checks atomically in PostgreSQL via
// public.delete_customer_account(), then removes the Supabase Auth user.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  evaluateCors,
  getHeaderValue,
  isValidUuid,
  parseAllowedOrigins,
  parseJsonObjectBody,
} from '../_shared/auth.js';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type';

const BUSINESS_RULE_MESSAGES = [
  'Cannot delete account',
  'Administrator accounts cannot be deleted',
  'Inactive accounts cannot perform self-service deletion',
  'This account has already been deleted',
  'Target account profile is required',
];

function classifyRpcErrorStatus(message) {
  if (!message) return 500;
  if (message.includes('Account profile not found')) return 404;
  if (BUSINESS_RULE_MESSAGES.some((prefix) => message.includes(prefix))) return 400;
  return 500;
}

Deno.serve(async (req) => {
  const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS') || '');
  const cors = evaluateCors({
    headers: req.headers,
    allowedOrigins,
    allowHeaders: ALLOW_HEADERS,
    methods: 'POST, OPTIONS',
  });

  if (req.method === 'OPTIONS') {
    if (!cors.allowed) {
      return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
        status: 403,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }
    return new Response('ok', { headers: cors.headers });
  }

  if (!cors.allowed) {
    return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
      status: 403,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Server configuration incomplete' }),
        { status: 500, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const authHeader = getHeaderValue(req.headers, 'authorization');
    if (!authHeader.toLowerCase().startsWith('bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized: Bearer token required' }),
        { status: 401, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const jwt = authHeader.slice(7).trim();
    if (!jwt) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized: missing token' }),
        { status: 401, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const parsedBody = await parseJsonObjectBody(req);
    if (!parsedBody.ok) {
      return new Response(JSON.stringify({ error: parsedBody.error }), {
        status: parsedBody.status || 400,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    const rawTargetId = parsedBody.data?.targetProfileId;
    if (rawTargetId !== undefined && rawTargetId !== null && !isValidUuid(String(rawTargetId))) {
      return new Response(JSON.stringify({ error: 'Invalid targetProfileId format' }), {
        status: 400,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: userRes, error: userErr } = await adminClient.auth.getUser(jwt);
    if (userErr || !userRes?.user) {
      return new Response(JSON.stringify({ error: 'Unauthorized: invalid session' }), {
        status: 401,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    const { data: callerProfile, error: callerErr } = await adminClient
      .from('profiles')
      .select('id, is_active, roles(name)')
      .eq('user_id', userRes.user.id)
      .maybeSingle();

    if (callerErr) {
      return new Response(JSON.stringify({ error: 'Failed to verify caller account' }), {
        status: 500,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    if (!callerProfile || callerProfile.is_active === false) {
      return new Response(
        JSON.stringify({ error: 'Forbidden: active user account required' }),
        { status: 403, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const callerRole = callerProfile.roles?.name || 'customer';
    const effectiveTargetId = rawTargetId ? String(rawTargetId).trim() : callerProfile.id;
    const isSelf = effectiveTargetId === callerProfile.id;

    if (!isSelf && callerRole !== 'admin') {
      return new Response(
        JSON.stringify({ error: 'Forbidden: admin privileges required to delete another account' }),
        { status: 403, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    if (isSelf && callerRole === 'admin') {
      return new Response(
        JSON.stringify({ error: 'Administrator accounts cannot be deleted.' }),
        { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const { data: rpcResult, error: rpcErr } = await adminClient.rpc('delete_customer_account', {
      p_target_profile_id: effectiveTargetId,
      p_actor_profile_id: callerProfile.id,
      p_is_self: isSelf,
    });

    if (rpcErr) {
      const status = classifyRpcErrorStatus(rpcErr.message);
      const clientMessage = status === 500 ? 'Failed to delete account' : rpcErr.message;
      return new Response(JSON.stringify({ error: clientMessage }), {
        status,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    let authUserDeleted = false;
    if (rpcResult?.auth_user_id) {
      const { error: deleteAuthErr } = await adminClient.auth.admin.deleteUser(
        rpcResult.auth_user_id
      );
      if (deleteAuthErr && deleteAuthErr.status !== 404) {
        return new Response(
          JSON.stringify({
            error: 'Account data was removed, but login cleanup failed. Please contact support.',
          }),
          { status: 500, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
      }
      authUserDeleted = true;
    }

    return new Response(
      JSON.stringify({
        deleted: true,
        mode: rpcResult?.mode || 'hard_deleted',
        authUserDeleted,
      }),
      { status: 200, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
    );
  } catch {
    return new Response(JSON.stringify({ error: 'Failed to delete account' }), {
      status: 500,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  }
});

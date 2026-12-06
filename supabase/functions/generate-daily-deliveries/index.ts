// Supabase Edge Function: generate-daily-deliveries
// Scheduled via Supabase Cron or invoked by an authenticated Admin.
// Requires `x-cron-secret` matching CRON_SECRET OR an active Admin Bearer JWT.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  authorizeEdgeRequest,
  evaluateCors,
  getTodayIST,
  isValidIsoDate,
  parseAllowedOrigins,
  parseJsonObjectBody,
} from '../_shared/auth.js';

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type, x-cron-secret';

Deno.serve(async (req) => {
  const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS') || '');
  const cors = evaluateCors({
    headers: req.headers,
    allowedOrigins,
    allowHeaders: ALLOW_HEADERS,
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

  if (req.method !== 'GET' && req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const cronSecret = Deno.env.get('CRON_SECRET') || '';

    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Server configuration incomplete' }),
        { status: 500, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const authResult = await authorizeEdgeRequest({
      headers: req.headers,
      secretHeaderName: 'x-cron-secret',
      expectedSecret: cronSecret,
      verifyAdminJwt: async (jwt) => {
        const { data: userRes, error: userErr } = await adminClient.auth.getUser(jwt);
        if (userErr || !userRes?.user) return false;
        const { data: prof } = await adminClient
          .from('profiles')
          .select('is_active, roles(name)')
          .eq('user_id', userRes.user.id)
          .maybeSingle();
        return Boolean(prof && prof.is_active && prof.roles?.name === 'admin');
      },
    });

    if (!authResult.authorized) {
      return new Response(JSON.stringify({ error: authResult.error }), {
        status: authResult.status || 401,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    let targetDate = getTodayIST();
    if (req.method === 'POST') {
      const parsedBody = await parseJsonObjectBody(req);
      if (!parsedBody.ok) {
        return new Response(JSON.stringify({ error: parsedBody.error }), {
          status: parsedBody.status || 400,
          headers: { ...cors.headers, 'Content-Type': 'application/json' },
        });
      }

      if (parsedBody.data?.target_date !== undefined) {
        if (!isValidIsoDate(parsedBody.data.target_date)) {
          return new Response(JSON.stringify({ error: 'Invalid target_date format (expected YYYY-MM-DD)' }), {
            status: 400,
            headers: { ...cors.headers, 'Content-Type': 'application/json' },
          });
        }
        targetDate = parsedBody.data.target_date;
      }
    }

    const { data, error } = await adminClient.rpc('generate_daily_deliveries', {
      p_target_date: targetDate,
    });

    if (error) {
      return new Response(JSON.stringify({ error: 'Failed to generate daily deliveries' }), {
        status: 400,
        headers: { ...cors.headers, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true, authorized_via: authResult.method, result: data }), {
      status: 200,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...cors.headers, 'Content-Type': 'application/json' },
    });
  }
});

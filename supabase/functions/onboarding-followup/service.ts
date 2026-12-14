import { isJsonRecord } from '../_shared/json-record.ts';
import { readRuntimeEnv, sendResendEmail } from '../_shared/resend-mailer.ts';
import {
  buildOnboardingFollowupEmailHtml,
  buildOnboardingFollowupEmailText
} from './email-template.ts';

export interface FollowupCandidateRow {
  id: string;
  email: string | null;
  full_name: string | null;
  status: string | null;
  is_superadmin: boolean | null;
  onboarding_followup_sent_at: string | null;
  created_at: string;
}

function isCandidate(row: unknown): row is FollowupCandidateRow {
  return isJsonRecord(row) && typeof row.id === 'string' && row.id.trim() !== ''
    && typeof row.created_at === 'string' && row.is_superadmin === false && row.onboarding_followup_sent_at === null
    && [row.email, row.full_name, row.status].every((v) => v === null || typeof v === 'string');
}

export interface OnboardingFollowupSupabaseClient {
  from: (table: string) => {
    select: (cols: string) => {
      is: (col: string, val: null) => {
        eq: (col: string, val: boolean) => {
          lte: (col: string, val: string) => {
            gte: (col: string, val: string) => {
              order: (col: string, opts: { ascending: boolean }) => {
                limit: (n: number) => PromiseLike<{
                  data: unknown[] | null;
                  error: { message?: string } | null;
                }>;
              };
            };
          };
        };
      };
      in: (col: string, vals: string[]) => PromiseLike<{
        data: unknown[] | null;
        error: { message?: string } | null;
      }>;
    };
    update: (vals: Record<string, unknown>) => {
      eq: (col: string, val: string) => {
        is: (col2: string, val2: null) => {
          select: (cols: string) => PromiseLike<{
            data: Array<{ id?: string }> | null;
            error: { message?: string } | null;
          }>;
        };
      } & PromiseLike<{ error: { message?: string } | null }>;
    };
  };
}

export interface OnboardingFollowupRunResult {
  ok: true;
  checked: number;
  sent: number;
  skippedWithCompanies: number;
  failed: number;
  reason?: string;
}

export async function runOnboardingFollowupSweep(
  supabase: OnboardingFollowupSupabaseClient,
  options: {
    maxUsers?: number;
    nowMs?: number;
    fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  } = {}
): Promise<{ ok: true; data: OnboardingFollowupRunResult } | { ok: false; error: string }> {
  const apiKey = readRuntimeEnv('RESEND_API_KEY');
  if (!apiKey) {
    return {
      ok: true,
      data: {
        ok: true,
        checked: 0,
        sent: 0,
        skippedWithCompanies: 0,
        failed: 0,
        reason: 'missing_api_key'
      }
    };
  }

  const nowMs = options.nowMs ?? Date.now();
  const maxUsers = Math.min(50, Math.max(1, Number(options.maxUsers) || 20));
  const twoHoursAgoIso = new Date(nowMs - 2 * 60 * 60 * 1000).toISOString();
  const fortyEightHoursAgoIso = new Date(nowMs - 48 * 60 * 60 * 1000).toISOString();

  const { data: candidates, error: candErr } = await supabase
    .from('user_profiles')
    .select('id, email, full_name, status, is_superadmin, onboarding_followup_sent_at, created_at')
    .is('onboarding_followup_sent_at', null)
    .eq('is_superadmin', false)
    .lte('created_at', twoHoursAgoIso)
    .gte('created_at', fortyEightHoursAgoIso)
    .order('created_at', { ascending: true })
    .limit(maxUsers);

  if (candErr) {
    return { ok: false, error: candErr.message || 'Error consultando candidatos de onboarding' };
  }

  const activeCandidates = (candidates ?? []).filter(isCandidate).filter(
    (u) =>
      String(u.status || 'ACTIVO').trim().toUpperCase() === 'ACTIVO' &&
      Boolean((u.email || '').trim())
  );

  if (activeCandidates.length === 0) {
    return {
      ok: true,
      data: { ok: true, checked: 0, sent: 0, skippedWithCompanies: 0, failed: 0 }
    };
  }

  const candidateIds = activeCandidates.map((u) => u.id);
  const { data: companiesRows, error: compErr } = await supabase
    .from('companies')
    .select('user_id')
    .in('user_id', candidateIds);

  if (compErr) {
    return { ok: false, error: compErr.message || 'Error consultando empresas de candidatos' };
  }

  const usersWithCompanies = new Set<string>();
  for (const row of companiesRows ?? []) {
    if (!isJsonRecord(row) || typeof row.user_id !== 'string' || !row.user_id.trim()) {
      return { ok: false, error: 'Respuesta de empresas de candidatos incompleta' };
    }
    usersWithCompanies.add(row.user_id.trim());
  }

  const fromEmail = readRuntimeEnv('RESEND_FROM_EMAIL') || 'LibrePaq Pro <notificaciones@librepaq.com>';
  const appBaseUrl = readRuntimeEnv('APP_BASE_URL') || 'https://librepaq.com';
  const fetchImpl = options.fetchImpl ?? fetch;

  let sent = 0;
  let skippedWithCompanies = 0;
  let failed = 0;

  for (const user of activeCandidates) {
    if (usersWithCompanies.has(user.id)) {
      skippedWithCompanies++;
      continue;
    }

    const email = (user.email || '').trim();
    const claimIso = new Date(nowMs).toISOString();
    const claimRes = await supabase
      .from('user_profiles')
      .update({ onboarding_followup_sent_at: claimIso })
      .eq('id', user.id)
      .is('onboarding_followup_sent_at', null)
      .select('id');

    if (claimRes.error || !claimRes.data || claimRes.data.length === 0) {
      continue;
    }

    const sendRes = await sendResendEmail(
      {
        apiKey,
        from: fromEmail,
        to: [email],
        subject: '¿Te ayudo a cargar tu primera empresa en LibrePaq Pro?',
        html: buildOnboardingFollowupEmailHtml({ fullName: user.full_name, email, appBaseUrl }),
        text: buildOnboardingFollowupEmailText({ fullName: user.full_name, email, appBaseUrl })
      },
      fetchImpl
    );

    if (sendRes.ok) {
      sent++;
    } else {
      failed++;
      try {
        await supabase
          .from('user_profiles')
          .update({ onboarding_followup_sent_at: null })
          .eq('id', user.id);
      } catch {
        /* ignore rollback failure */
      }
    }
  }

  return {
    ok: true,
    data: {
      ok: true,
      checked: activeCandidates.length,
      sent,
      skippedWithCompanies,
      failed
    }
  };
}

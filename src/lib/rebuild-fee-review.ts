import { z } from 'zod';
import { withApprovalLock } from './rebuild-approval';
import { canReadExerciseReports } from './rebuild-year';
import { getRequiredSupabase } from './supabase';

export const step = z.enum(['prepare', 'approve', 'reject']);
export type MatchStep = z.infer<typeof step>;
export type MatchScope = { company: string; year: number; book: string };
type Review = MatchScope & {
  revision: number;
  permission: 'read' | 'review' | 'prepare';
  owner: boolean;
  blocked: boolean;
  pending: { packet: string; mine: boolean; stale: boolean } | null;
};
type Receipt = MatchScope & { step: MatchStep; request: string; packet: string; revision: number };

export function sameScope(x: MatchScope, s: MatchScope) {
  return x.company === s.company && x.year === s.year && x.book === s.book;
}

export function reviewSteps(x: Review): MatchStep[] {
  if (!x.pending) return x.permission === 'prepare' && !x.owner && !x.blocked ? ['prepare'] : [];
  if (x.permission !== 'review' || x.pending.mine) return [];
  return x.blocked || x.pending.stale ? ['reject'] : ['approve', 'reject'];
}

export function canSend(x: Review, action: MatchStep, reason: string, verified: boolean) {
  return reviewSteps(x).includes(action) && reason.trim().length >= 12 && reason.length <= 400 &&
    (action === 'reject' || verified);
}

export function matchesReceipt(x: Review, ack: Receipt, action: MatchStep, request: string) {
  return sameScope(ack, x) && ack.revision === x.revision + 1 && ack.request === request &&
    ack.step === action && ack.packet === (action === 'prepare' ? request : x.pending?.packet);
}

type Procedure = 'exercise_fees' | 'exercise_fee_issuers' | 'exercise_fee_vat' | 'exercise_mixed_services';

export function reviewRpc(name: Procedure, check: (ok: boolean) => void, busyMessage?: string) {
  return async (s: MatchScope, action: MatchStep | 'list', fields: Record<string, unknown>) => {
    check(canReadExerciseReports());
    const { data, error } = await withApprovalLock(action, () => getRequiredSupabase().rpc(name, {
      p_company: s.company, p_year: s.year, p_action: action, p_data: { book: s.book, ...fields }
    }));
    if (busyMessage && error?.code === '55P03') throw Error(busyMessage);
    check(!error);
    return data;
  };
}

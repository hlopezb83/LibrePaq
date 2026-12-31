import type { ReclassifyAccountInput, ReclassifyAccountResult } from '../../shared/types/chart.types';
import { supabase } from '../supabase';
import { assertReclassification, reclassificationPeriods } from '../../shared/engine/reclassification';
import { logCompanyAuditEvent } from './audit-logger';
import { isMissingPolizaRpc } from './supabase-polizas';

export type CloudReclassifyAccountInput = ReclassifyAccountInput;

export type CloudReclassifyAccountResult = ReclassifyAccountResult;

export function recordReclassification(
  input: ReclassifyAccountInput,
  { pFrom, pTo }: ReturnType<typeof reclassificationPeriods>,
  result: ReclassifyAccountResult,
  codes?: { fromAccountCode: string; toAccountCode: string }
) {
  const accounts = codes ?? { fromAccountId: input.fromAccountId, toAccountId: input.toAccountId };
  logCompanyAuditEvent({
    companyId: input.companyId,
    action: 'ACCOUNT_RECLASSIFY',
    entityType: 'account',
    entityId: input.fromAccountId,
    metadata: { ...accounts, ejercicio: input.ejercicio, periodFrom: pFrom, periodTo: pTo, ...result }
  });
  return result;
}

export async function tryReclassifyAccounts(
  client: NonNullable<typeof supabase>, input: CloudReclassifyAccountInput
) {
  assertReclassification(input);
  const range = reclassificationPeriods(input);

  if (typeof client.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await client.rpc('reclassify_account_movements_atomic', {
      p_company_id: input.companyId,
      p_from_account_id: input.fromAccountId,
      p_to_account_id: input.toAccountId,
      p_ejercicio: input.ejercicio,
      p_period_from: range.pFrom,
      p_period_to: range.pTo
    });
    if (!rpcErr && rpcData) {
      const result = rpcData as Partial<ReclassifyAccountResult>;
      return recordReclassification(input, range, {
        updatedMovementsCount: Number(result.updatedMovementsCount ?? 0),
        affectedPolizasCount: Number(result.affectedPolizasCount ?? 0)
      });
    }
    if (rpcErr && !isMissingPolizaRpc(rpcErr)) {
      throw new Error(rpcErr.message);
    }
  }
  return range;
}

import { supabase } from '../supabase';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import { logCompanyAuditEvent } from './audit-logger';
import { isMissingPolizaRpc } from './supabase-polizas';

export interface CloudReclassifyAccountInput {
  companyId: string;
  fromAccountId: string;
  toAccountId: string;
  ejercicio: number;
  periodFrom?: number;
  periodTo?: number;
}

export interface CloudReclassifyAccountResult {
  updatedMovementsCount: number;
  affectedPolizasCount: number;
}

export async function tryReclassifyAccounts(
  client: NonNullable<typeof supabase>, input: CloudReclassifyAccountInput
) {

  assertAccountingInvariant(
    Boolean(input.companyId && input.fromAccountId && input.toAccountId),
    'INVALID_RECLASSIFY_PAYLOAD',
    'Debes seleccionar la empresa, cuenta origen y cuenta destino.'
  );
  assertAccountingInvariant(
    input.fromAccountId !== input.toAccountId,
    'SAME_ACCOUNT_RECLASSIFY',
    'La cuenta origen y la cuenta destino deben ser distintas.'
  );

  const pFrom = Math.max(1, Math.min(13, input.periodFrom ?? 1));
  const pTo = Math.max(pFrom, Math.min(13, input.periodTo ?? 13));

  if (typeof client.rpc === 'function') {
    const { data: rpcData, error: rpcErr } = await client.rpc('reclassify_account_movements_atomic', {
      p_company_id: input.companyId,
      p_from_account_id: input.fromAccountId,
      p_to_account_id: input.toAccountId,
      p_ejercicio: input.ejercicio,
      p_period_from: pFrom,
      p_period_to: pTo
    });
    if (!rpcErr && rpcData) {
      const res = rpcData as { updatedMovementsCount?: number; affectedPolizasCount?: number };
      const out = {
        updatedMovementsCount: Number(res.updatedMovementsCount ?? 0),
        affectedPolizasCount: Number(res.affectedPolizasCount ?? 0)
      };
      logCompanyAuditEvent({
        companyId: input.companyId,
        action: 'ACCOUNT_RECLASSIFY',
        entityType: 'account',
        entityId: input.fromAccountId,
        metadata: {
          fromAccountId: input.fromAccountId,
          toAccountId: input.toAccountId,
          ejercicio: input.ejercicio,
          periodFrom: pFrom,
          periodTo: pTo,
          updatedMovementsCount: out.updatedMovementsCount,
          affectedPolizasCount: out.affectedPolizasCount
        }
      });
      return out;
    }
    if (rpcErr && !isMissingPolizaRpc(rpcErr)) {
      throw new Error(rpcErr.message);
    }
  }
  return { pFrom, pTo };
}

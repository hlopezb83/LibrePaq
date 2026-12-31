import { db } from '../connection';
import { collectLedgerDescendants } from '../../shared/engine/ledger-descendants';
import { buildAccountLedger } from '../../shared/engine/ledger-balance.engine';
import type { AccountLedgerResponse, PolizaType } from '../../shared/types';
import { computeTrialBalance } from './trial-balance.repo';

export function getAccountLedger(
  companyId: string,
  accountId: string,
  ejercicio: number,
  periodo: number,
  periodTo?: number
): AccountLedgerResponse | null {
  const effectiveFrom = periodTo !== undefined ? Math.min(periodo, periodTo) : periodo;
  const effectiveTo = periodTo !== undefined ? Math.max(periodo, periodTo) : periodo;
  const isRange = effectiveTo !== effectiveFrom;
  const trialBalance = computeTrialBalance(companyId, ejercicio, effectiveFrom);
  const targetAcc = trialBalance.find((a) => a.id === accountId);
  if (!targetAcc) return null;
  const endTrial = isRange ? computeTrialBalance(companyId, ejercicio, effectiveTo) : trialBalance;
  const targetAccEnd = endTrial.find((a) => a.id === accountId) ?? targetAcc;

  const idsArray = [...collectLedgerDescendants(trialBalance, targetAcc).ids];
  const ledger = {
    account: targetAcc, ejercicio, periodo: effectiveFrom, isRange, finalBalance: targetAccEnd.finalBalance
  };
  if (!idsArray.length) return buildAccountLedger(ledger);

  const placeholders = idsArray.map(() => '?').join(',');
  const rows = db
    .query<{
    movement_id: string;
    poliza_id: string;
    fecha: string;
    periodo: number;
    tipo_poliza: PolizaType;
    folio_poliza: number;
    account_code: string;
    account_name: string;
    referencia: string;
    concepto: string;
    cfdi_uuid: string | null;
    cargo: number;
    abono: number;
  }, [string, number, number, number, ...string[]]>(`
      SELECT
        m.id as movement_id,
        m.poliza_id,
        p.fecha,
        p.periodo,
        p.tipo as tipo_poliza,
        p.folio as folio_poliza,
        m.account_code,
        m.account_name,
        m.referencia,
        m.concepto,
        m.cfdi_uuid,
        m.cargo,
        m.abono
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      WHERE p.company_id = ? AND p.ejercicio = ? AND p.periodo BETWEEN ? AND ?
        AND m.account_id IN (${placeholders})
      ORDER BY p.periodo ASC, p.fecha ASC, p.folio ASC, m.id ASC
    `)
    .all(companyId, ejercicio, effectiveFrom, effectiveTo, ...idsArray);

  return buildAccountLedger(ledger, rows.map(r => ({
    movementId: r.movement_id,
    polizaId: r.poliza_id,
    fecha: r.fecha,
    periodo: Number(r.periodo),
    tipoPoliza: r.tipo_poliza,
    folioPoliza: r.folio_poliza,
    accountCode: r.account_code,
    accountName: r.account_name,
    referencia: r.referencia,
    concepto: r.concepto,
    cfdiUuid: r.cfdi_uuid,
    cargo: r.cargo,
    abono: r.abono
  })));
}

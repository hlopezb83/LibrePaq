import { db } from '../connection';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from '../../shared/engine/annual-tax-inflation.helper';
import type { FiscalLossUpdateInput } from '../../shared/engine/fiscal-params-carryforward.helper';
import type { TaxParametersRecord } from '../../shared/types';
import {
  computeNet113RetainedIsrCents,
  type Isr113MovementLike
} from '../../shared/engine/fiscal-trial-balance-retentions.helper';

type Ytd113Row = Isr113MovementLike & {
  code?: string | null;
  name?: string | null;
  sat_group_code?: string | null;
  is_affectable?: number | boolean | null;
};

function queryYtd113Rows(companyId: string, ejercicio: number, cutoffPeriod: number): Ytd113Row[] {
  return db
    .query<Ytd113Row, [string, number, number]>(`
      SELECT m.cargo, m.abono, m.referencia, m.concepto,
             a.code, a.name, a.sat_group_code, a.is_affectable
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      INNER JOIN accounts a ON m.account_id = a.id
      WHERE p.company_id = ? AND p.ejercicio = ? AND p.periodo >= 1 AND p.periodo <= ?
        AND (a.code LIKE '113-02%' OR a.sat_group_code LIKE '113.02%' OR a.sat_group_code LIKE '113.03%')
    `)
    .all(companyId, ejercicio, cutoffPeriod);
}

function toAccLike(r: Ytd113Row) {
  return {
    isAffectable: Boolean(r.is_affectable ?? 1),
    code: r.code ?? '',
    satGroupCode: r.sat_group_code ?? '',
    name: r.name ?? ''
  };
}

/** ISR retenido neto acumulado (113-02-001, excluyendo bancario Art. 54 y puente 113-02-003) del ejercicio hasta cutoffPeriod. */
export function getYtd113IsrCharges(companyId: string, ejercicio: number, cutoffPeriod: number): number {
  const rows = queryYtd113Rows(companyId, ejercicio, cutoffPeriod).filter((r) => {
    const acc = toAccLike(r);
    return !isBankIsrRetentionAccount(acc) && !isPendingCollection113Account(acc) && (acc.code === '113-02-001' || acc.satGroupCode === '113.02');
  });
  return fromCents(computeNet113RetainedIsrCents(rows));
}

/** CR-05 (Art. 54 LISR): acumulado YTD neto de ISR retenido por bancos (`isBankIsrRetentionAccount`). */
export function getYtdBank113IsrCharges(companyId: string, ejercicio: number, cutoffPeriod: number): number {
  const bankRows = queryYtd113Rows(companyId, ejercicio, cutoffPeriod).filter((r) => isBankIsrRetentionAccount(toAccLike(r)));
  return fromCents(computeNet113RetainedIsrCents(bankRows));
}

/** AL-09d: cargos pagados YTD en pasivos SUA/IMSS (`211-01-002`) e ISN (`213-01-004` / `213.04`). */
export function getYtdSuaIsnPaidCharges(companyId: string, ejercicio: number, cutoffPeriod: number): number {
  const rows = db
    .query(`
      SELECT COALESCE(SUM(m.cargo), 0) as total_cargo
      FROM poliza_movements m
      INNER JOIN polizas p ON m.poliza_id = p.id
      INNER JOIN accounts a ON m.account_id = a.id
      WHERE p.company_id = ? AND p.ejercicio = ? AND p.periodo >= 1 AND p.periodo <= ?
        AND a.is_affectable = 1
        AND (a.code IN ('211-01-002', '213-01-004') OR a.sat_group_code = '213.04')
    `)
    .get(companyId, ejercicio, cutoffPeriod) as { total_cargo?: number } | null;
  return fromCents(Math.max(0, toCents(rows?.total_cargo ?? 0)));
}

/** CR-06: consulta `fiscal_loss_carryforwards` sin crear dependencia circular con `annual-tax.repo`. */
export function getFiscalLossesForWorkpaper(companyId: string): FiscalLossUpdateInput[] {
  const hasTbl = db
    .query("SELECT 1 as ok FROM sqlite_master WHERE type = 'table' AND name = 'fiscal_loss_carryforwards'")
    .get() as { ok?: number } | null;
  if (!hasTbl) return [];
  const rows = db
    .query<Record<string, unknown>, [string]>('SELECT loss_year, remaining_amount, inpc_first_update_month, inpc_last_applied FROM fiscal_loss_carryforwards WHERE company_id = ? ORDER BY loss_year ASC')
    .all(companyId);
  return rows.map((r) => ({
    lossYear: Number(r.loss_year),
    remainingAmount: Number(r.remaining_amount ?? 0),
    inpcFirstUpdateMonth: r.inpc_first_update_month !== null && r.inpc_first_update_month !== undefined ? Number(r.inpc_first_update_month) : null,
    inpcLastApplied: r.inpc_last_applied !== null && r.inpc_last_applied !== undefined ? Number(r.inpc_last_applied) : null
  }));
}

export function hasTaxParamIvaRetColumns(): boolean {
  const cols = db.query<{ name: string }, []>('PRAGMA table_info(tax_parameters)').all();
  const names = new Set(cols.map((c) => c.name));
  return names.has('iva_retenido_enterado_mes_anterior') && names.has('override_iva_retenido_enterado');
}

export function upsertSqliteTaxParamsRow(next: TaxParametersRecord, periodo: number): void {
  const withIvaRet = hasTaxParamIvaRetColumns();
  const extraCols = withIvaRet ? ', iva_retenido_enterado_mes_anterior, override_iva_retenido_enterado' : '';
  const extraVals = withIvaRet ? ', ?, ?' : '';
  const extraUpd = withIvaRet
    ? ',\n      iva_retenido_enterado_mes_anterior = excluded.iva_retenido_enterado_mes_anterior,\n      override_iva_retenido_enterado = excluded.override_iva_retenido_enterado'
    : '';
  const args: Array<string | number> = [
    next.companyId, next.ejercicio, periodo, next.coeficienteUtilidad,
    fromCents(toCents(next.perdidasFiscalesPendientes)),
    fromCents(toCents(next.pagosProvisionalesAnteriores)),
    fromCents(toCents(next.saldoFavorIvaAnterior)),
    next.tipoCambioDofCierre,
    fromCents(toCents(next.ptuPagadaEjercicio ?? 0)),
    next.overridePagosAnteriores ? 1 : 0,
    next.overrideSaldoFavorIva ? 1 : 0
  ];
  if (withIvaRet) {
    args.push(fromCents(toCents(next.ivaRetenidoEnteradoMesAnterior ?? 0)), next.overrideIvaRetenidoEnterado ? 1 : 0);
  }
  db.prepare(`
    INSERT INTO tax_parameters (
      company_id, ejercicio, periodo, coeficiente_utilidad, perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores, saldo_favor_iva_anterior, tipo_cambio_dof_cierre, ptu_pagada_ejercicio,
      override_pagos_anteriores, override_saldo_favor_iva${extraCols}
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?${extraVals})
    ON CONFLICT(company_id, ejercicio, periodo) DO UPDATE SET
      coeficiente_utilidad = excluded.coeficiente_utilidad,
      perdidas_fiscales_pendientes = excluded.perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores = excluded.pagos_provisionales_anteriores,
      saldo_favor_iva_anterior = excluded.saldo_favor_iva_anterior,
      tipo_cambio_dof_cierre = excluded.tipo_cambio_dof_cierre,
      ptu_pagada_ejercicio = excluded.ptu_pagada_ejercicio,
      override_pagos_anteriores = excluded.override_pagos_anteriores,
      override_saldo_favor_iva = excluded.override_saldo_favor_iva${extraUpd}
  `).run(...args);
}

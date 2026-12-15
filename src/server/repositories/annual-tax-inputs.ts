import { sueldos605ManualInputs } from '../../shared/accounting-json';
import { db, type TaxParametersDbRow } from '../connection';
import { resolveAnnualInpcPair } from '../../shared/engine/annual-tax.engine';
import { assertAccountingInvariant, fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { CustomInpcEntry } from '../../shared/types';
import type { AnnualTaxInputs } from '../../shared/types/annual-tax.types';
import type { Sueldos605ManualInputs } from '../../shared/engine/sueldos-605.types';
import { getCompanyById } from './companies.repo';
import { assertPeriodOpen } from './period-locks.repo';
import { ensureAnnualAndInventoryTables } from './annual-fiscal-losses';

interface AnnualSnapshotDbRow {
  id: string; company_id: string; ejercicio: number;
  inpc_cierre_anterior: number; inpc_cierre_actual: number;
  cuca_inicial: number; aportaciones_capital: number; reducciones_capital: number;
  cufin_inicial: number; dividendos_pagados: number;
  ptu_pagada_anterior: number; no_deducibles_manual: number;
  deducciones_personales?: number; sueldos_605_inputs?: string | null; updated_at: string;
}

function mapSnapshotRow(row: AnnualSnapshotDbRow): AnnualTaxInputs {
  let sueldos605Inputs: Sueldos605ManualInputs | undefined;
  if (row.sueldos_605_inputs) {
    try {
      const decoded: unknown = JSON.parse(row.sueldos_605_inputs);
      sueldos605Inputs = sueldos605ManualInputs.safeParse(decoded).data;
    } catch { /* No hay captura manual válida. */ }
  }
  return {
    companyId: row.company_id, ejercicio: Number(row.ejercicio),
    inpcCierreAnterior: Number(row.inpc_cierre_anterior), inpcCierreActual: Number(row.inpc_cierre_actual),
    cucaInicial: Number(row.cuca_inicial ?? 0), aportacionesCapital: Number(row.aportaciones_capital ?? 0),
    reduccionesCapital: Number(row.reducciones_capital ?? 0), cufinInicial: Number(row.cufin_inicial ?? 0),
    dividendosPagados: Number(row.dividendos_pagados ?? 0), ptuPagadaAnterior: Number(row.ptu_pagada_anterior ?? 0),
    noDeduciblesManual: Number(row.no_deducibles_manual ?? 0),
    deduccionesPersonales: Number(row.deducciones_personales ?? 0),
    ...(sueldos605Inputs ? { sueldos605Inputs } : {}),
    updatedAt: row.updated_at
  };
}

export function getAnnualTaxInputsRepo(
  companyId: string,
  ejercicio: number,
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>
): AnnualTaxInputs {
  ensureAnnualAndInventoryTables(db);
  const row = db
    .query('SELECT * FROM annual_tax_snapshots WHERE company_id = ? AND ejercicio = ?')
    .get(companyId, ejercicio) as AnnualSnapshotDbRow | null;
  if (row) return mapSnapshotRow(row);
  const defaults = resolveAnnualInpcPair(ejercicio, undefined, undefined, customInpcEntries);
  return {
    companyId, ejercicio, inpcCierreAnterior: defaults.inpcCierreAnterior, inpcCierreActual: defaults.inpcCierreActual,
    cucaInicial: 0, aportacionesCapital: 0, reduccionesCapital: 0,
    cufinInicial: 0, dividendosPagados: 0, ptuPagadaAnterior: 0, noDeduciblesManual: 0, deduccionesPersonales: 0
  };
}

export function saveAnnualTaxInputsRepo(
  companyId: string,
  ejercicio: number,
  input: Partial<Omit<AnnualTaxInputs, 'companyId' | 'ejercicio' | 'updatedAt'>>,
  userId?: string | null
): AnnualTaxInputs {
  ensureAnnualAndInventoryTables(db);
  return db.transaction(() => {
    const company = getCompanyById(companyId, userId);
    assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');
    assertPeriodOpen(companyId, ejercicio, 12);
    assertPeriodOpen(companyId, ejercicio, 13);

    const current = getAnnualTaxInputsRepo(companyId, ejercicio);
    const cleanNum = (val: number | undefined, fallback: number) => {
      if (val === undefined) return fallback;
      assertAccountingInvariant(Number.isFinite(val) && Number.isSafeInteger(toCents(val)),
        'INVALID_ANNUAL_AMOUNT', 'Importe anual inválido.');
      return Math.max(0, val);
    };
    const inpcAnt = input.inpcCierreAnterior !== undefined && Number(input.inpcCierreAnterior) > 0 ? Number(input.inpcCierreAnterior) : current.inpcCierreAnterior;
    const inpcAct = input.inpcCierreActual !== undefined && Number(input.inpcCierreActual) > 0 ? Number(input.inpcCierreActual) : current.inpcCierreActual;
    const next: AnnualTaxInputs = {
      companyId, ejercicio, inpcCierreAnterior: inpcAnt, inpcCierreActual: inpcAct,
      cucaInicial: fromCents(toCents(cleanNum(input.cucaInicial, current.cucaInicial))),
      aportacionesCapital: fromCents(toCents(cleanNum(input.aportacionesCapital, current.aportacionesCapital))),
      reduccionesCapital: fromCents(toCents(cleanNum(input.reduccionesCapital, current.reduccionesCapital))),
      cufinInicial: fromCents(toCents(cleanNum(input.cufinInicial, current.cufinInicial))),
      dividendosPagados: fromCents(toCents(cleanNum(input.dividendosPagados, current.dividendosPagados))),
      ptuPagadaAnterior: fromCents(toCents(cleanNum(input.ptuPagadaAnterior, current.ptuPagadaAnterior))),
      noDeduciblesManual: fromCents(toCents(cleanNum(input.noDeduciblesManual, current.noDeduciblesManual))),
      deduccionesPersonales: fromCents(toCents(cleanNum(input.deduccionesPersonales, 0)))
    };
    if (input.sueldos605Inputs != null) {
      assertAccountingInvariant(sueldos605ManualInputs.safeParse(input.sueldos605Inputs).success,
        'INVALID_SALARY_DATA', 'Captura del régimen 605 inválida.');
    }
    const next605Json = input.sueldos605Inputs == null ? null : JSON.stringify(input.sueldos605Inputs);
    const now = new Date().toISOString();
    const id = `ats_${companyId}_${ejercicio}`;
    const snapshot = db.prepare(`
      INSERT INTO annual_tax_snapshots (
        id, company_id, ejercicio, inpc_cierre_anterior, inpc_cierre_actual,
        cuca_inicial, aportaciones_capital, reducciones_capital,
        cufin_inicial, dividendos_pagados, ptu_pagada_anterior, no_deducibles_manual, deducciones_personales, sueldos_605_inputs, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(company_id, ejercicio) DO UPDATE SET
        inpc_cierre_anterior = excluded.inpc_cierre_anterior, inpc_cierre_actual = excluded.inpc_cierre_actual,
        cuca_inicial = excluded.cuca_inicial, aportaciones_capital = excluded.aportaciones_capital,
        reducciones_capital = excluded.reducciones_capital, cufin_inicial = excluded.cufin_inicial,
        dividendos_pagados = excluded.dividendos_pagados, ptu_pagada_anterior = excluded.ptu_pagada_anterior,
        no_deducibles_manual = excluded.no_deducibles_manual, updated_at = excluded.updated_at,
        deducciones_personales = CASE WHEN ? THEN excluded.deducciones_personales ELSE annual_tax_snapshots.deducciones_personales END,
        sueldos_605_inputs = CASE WHEN ? THEN excluded.sueldos_605_inputs ELSE annual_tax_snapshots.sueldos_605_inputs END
    `).run(
      id, companyId, ejercicio, next.inpcCierreAnterior, next.inpcCierreActual,
      next.cucaInicial, next.aportacionesCapital, next.reduccionesCapital,
      next.cufinInicial, next.dividendosPagados, next.ptuPagadaAnterior,
      next.noDeduciblesManual, next.deduccionesPersonales ?? 0, next605Json, now,
      Number(input.deduccionesPersonales !== undefined), Number(input.sueldos605Inputs !== undefined)
    );
    assertAccountingInvariant(snapshot.changes === 1, 'ANNUAL_SNAPSHOT_WRITE', 'No se guardó el resumen anual.');
    if (input.pagosProvisionalesEfectuados !== undefined) {
      saveProvisionalPayment(companyId, ejercicio, input.pagosProvisionalesEfectuados);
    }
    return getAnnualTaxInputsRepo(companyId, ejercicio);
  })();
}

function saveProvisionalPayment(companyId: string, ejercicio: number, amount: number) {
  const cents = toCents(amount);
  assertAccountingInvariant(Number.isFinite(amount) && cents <= 99_999_999_999_999 && Number.isSafeInteger(cents),
    'INVALID_ANNUAL_PAYMENT', 'Pago provisional inválido.');
  const ref = db.query<TaxParametersDbRow & { ptu_pagada_ejercicio: number | null }, [string, number]>(`
    SELECT * FROM tax_parameters WHERE company_id = ? AND ejercicio = ? AND periodo IN (13, 12, 0)
    ORDER BY periodo DESC LIMIT 1
  `).get(companyId, ejercicio);
  const payment = db.prepare(`
    INSERT INTO tax_parameters (
      company_id, ejercicio, periodo, coeficiente_utilidad, perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores, saldo_favor_iva_anterior, tipo_cambio_dof_cierre,
      ptu_pagada_ejercicio, override_pagos_anteriores, override_saldo_favor_iva
    ) VALUES (?, ?, 13, ?, ?, ?, ?, ?, ?, 1, 0)
    ON CONFLICT(company_id, ejercicio, periodo) DO UPDATE SET
      pagos_provisionales_anteriores = excluded.pagos_provisionales_anteriores, override_pagos_anteriores = 1
  `).run(companyId, ejercicio, ref?.coeficiente_utilidad ?? 0, ref?.perdidas_fiscales_pendientes ?? 0,
    fromCents(Math.max(0, cents)), ref?.saldo_favor_iva_anterior ?? 0,
    ref?.tipo_cambio_dof_cierre ?? 0, ref?.ptu_pagada_ejercicio ?? 0);
  assertAccountingInvariant(payment.changes === 1, 'ANNUAL_PAYMENT_WRITE', 'No se guardaron los pagos provisionales.');
}

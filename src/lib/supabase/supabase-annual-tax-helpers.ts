import { readDbAmount, readRows } from './validated-rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeAnnualProvisionalPayments,
  type AnnualJoinedPolizaMovementInput
} from '../../shared/engine/annual-tax-balances.helper';
import { resolveAnnualInpcPair } from '../../shared/engine/annual-tax.engine';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import {
  TUITION_LEVEL_CAPS_MXN,
  type Sueldos605ManualInputs,
  type TuitionLevelD10
} from '../../shared/engine/sueldos-605.types';
import type { AnnualTaxInputs } from '../../shared/types/annual-tax.types';
import type { CustomInpcEntry, FixedAssetCategory, FixedAssetRecord } from '../../shared/types/fiscal.types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import type { Account } from '../../shared/types/core.types';

export function normalizeSueldos605Inputs(raw: unknown): Sueldos605ManualInputs | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const lvl = obj.nivelColegiaturaD10;
  return {
    interesesHipotecariosD05: Math.max(0, Number(obj.interesesHipotecariosD05 || 0)),
    interesesBancarios614: Math.max(0, Number(obj.interesesBancarios614 || 0)),
    isrRetenidoBancos614: Math.max(0, Number(obj.isrRetenidoBancos614 || 0)),
    nivelColegiaturaD10:
      typeof lvl === 'string' && lvl in TUITION_LEVEL_CAPS_MXN
        ? (lvl as TuitionLevelD10)
        : 'BACHILLERATO'
  };
}

export function mapAnnualSnapshotRow(
  row: Record<string, unknown> | null,
  companyId: string,
  ejercicio: number,
  customInpcEntries?: ReadonlyArray<Pick<CustomInpcEntry, 'year' | 'month' | 'inpcValue'>>
): AnnualTaxInputs {
  const defaults = resolveAnnualInpcPair(ejercicio, undefined, undefined, customInpcEntries);
  if (!row) {
    return {
      companyId,
      ejercicio,
      inpcCierreAnterior: defaults.inpcCierreAnterior,
      inpcCierreActual: defaults.inpcCierreActual,
      cucaInicial: 0,
      aportacionesCapital: 0,
      reduccionesCapital: 0,
      cufinInicial: 0,
      dividendosPagados: 0,
      ptuPagadaAnterior: 0,
      noDeduciblesManual: 0,
      deduccionesPersonales: 0
    };
  }
  const sueldos605Inputs = normalizeSueldos605Inputs(row.sueldos_605_inputs);
  return {
    companyId: String(row.company_id ?? companyId),
    ejercicio: Number(row.ejercicio ?? ejercicio),
    inpcCierreAnterior: Number(row.inpc_cierre_anterior ?? defaults.inpcCierreAnterior),
    inpcCierreActual: Number(row.inpc_cierre_actual ?? defaults.inpcCierreActual),
    cucaInicial: Number(row.cuca_inicial ?? 0),
    aportacionesCapital: Number(row.aportaciones_capital ?? 0),
    reduccionesCapital: Number(row.reducciones_capital ?? 0),
    cufinInicial: Number(row.cufin_inicial ?? 0),
    dividendosPagados: Number(row.dividendos_pagados ?? 0),
    ptuPagadaAnterior: Number(row.ptu_pagada_anterior ?? 0),
    noDeduciblesManual: Number(row.no_deducibles_manual ?? 0),
    deduccionesPersonales: Number(row.deducciones_personales ?? 0),
    ...(sueldos605Inputs ? { sueldos605Inputs } : {}),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

export function mapAnnualAssetRow(row: Record<string, unknown>): FixedAssetRecord {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    codigo: String(row.codigo ?? ''),
    nombre: String(row.nombre ?? ''),
    categoria: (row.categoria as FixedAssetCategory) || 'MOBILIARIO_10',
    fechaAdquisicion: String(row.fecha_adquisicion ?? ''),
    cfdiUuid: row.cfdi_uuid ? String(row.cfdi_uuid) : null,
    montoOriginalInversion: Number(row.monto_original_inversion ?? 0),
    tasaAnualPct: Number(row.tasaAnualPct ?? row.tasa_anual_pct ?? 10),
    mesesDepreciadosPrevios: Number(row.meses_depreciados_previos ?? 0),
    inpcAdquisicion: Number(row.inpc_adquisicion ?? 138),
    inpcMedioPeriodo: Number(row.inpc_medio_periodo ?? 138),
    cuentaActivoCode: String(row.cuenta_activo_code ?? '156-01-001'),
    cuentaDepAcumCode: String(row.cuenta_dep_acum_code ?? '171-01-001'),
    cuentaGastoDepCode: String(row.cuenta_gasto_dep_code ?? '601-01-006'),
    estatus: (row.estatus as FixedAssetRecord['estatus']) || 'ACTIVO',
    fechaBaja: row.fecha_baja ? String(row.fecha_baja) : null,
    precioVenta: row.precio_venta !== null && row.precio_venta !== undefined ? Number(row.precio_venta) : null,
    bajaPolizaId: row.baja_poliza_id ? String(row.baja_poliza_id) : null,
    vehicleCapType: row.vehicle_cap_type ? String(row.vehicle_cap_type) : null,
    createdAt: String(row.created_at ?? '')
  };
}

export function mapAnnualFiscalLossRow(row: Record<string, unknown>): FiscalLossCarryforward {
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    lossYear: Number(row.loss_year),
    originalAmount: Number(row.original_amount ?? 0),
    appliedAmount: Number(row.applied_amount ?? 0),
    remainingAmount: Number(row.remaining_amount ?? 0),
    inpcFirstUpdateMonth:
      row.inpc_first_update_month !== null && row.inpc_first_update_month !== undefined
        ? Number(row.inpc_first_update_month)
        : null,
    inpcLastApplied:
      row.inpc_last_applied !== null && row.inpc_last_applied !== undefined
        ? Number(row.inpc_last_applied)
        : null,
    notes: String(row.notes ?? ''),
    updatedAt: row.updated_at ? String(row.updated_at) : undefined
  };
}

export function resolveAnnualPaymentsProvisioned(params: {
  accounts: readonly Account[];
  movs: readonly AnnualJoinedPolizaMovementInput[];
  ejercicio: number;
  taxRows: ReadonlyArray<Record<string, unknown>>;
}): number {
  const p13Override = params.taxRows.find(
    (r) => Number(r.periodo) === 13 && Boolean(r.override_pagos_anteriores)
  );
  if (p13Override) {
    return fromCents(Math.max(0, toCents(Number(p13Override.pagos_provisionales_anteriores ?? 0))));
  }
  return computeAnnualProvisionalPayments({
    accounts: params.accounts,
    movs: params.movs,
    ejercicio: params.ejercicio,
    taxParameterRows: params.taxRows.map((r) => ({
      periodo: Number(r.periodo ?? 0),
      pagosProvisionalesAnteriores: Number(r.pagos_provisionales_anteriores ?? 0)
    }))
  });
}

export async function prepareAnnualProvisionalOverride(
  sb: SupabaseClient,
  companyId: string,
  ejercicio: number,
  pagosProvisionalesEfectuados: number
) {
  const { data, error } = await sb
    .from('tax_parameters')
    .select('*')
    .eq('company_id', companyId)
    .eq('ejercicio', ejercicio)
    .in('periodo', [13, 12, 0])
    .order('periodo', { ascending: false })
    .limit(1);
  if (error) throw new Error(`No se pudieron consultar los parámetros del cierre. ${error.message}`);

  const rows = readRows(data, companyId);
  const ref = rows[0];
  if (rows.length > 1 || (ref && (ref.company_id !== companyId || ref.ejercicio !== ejercicio ||
    (ref.periodo !== 13 && ref.periodo !== 12 && ref.periodo !== 0)))) {
    throw new Error('Los parámetros no corresponden al cierre de esta empresa y ejercicio.');
  }
  const payment = {
    company_id: companyId,
    ejercicio,
    periodo: 13,
    pagos_provisionales_anteriores: fromCents(Math.max(0, toCents(pagosProvisionalesEfectuados))),
    override_pagos_anteriores: true
  };
  // Si ya existe el periodo 13, no reenviar campos que otro usuario pudo modificar.
  if (ref?.periodo === 13) return payment;
  return {
    ...payment,
    coeficiente_utilidad: ref ? readDbAmount(ref.coeficiente_utilidad) : 0,
    perdidas_fiscales_pendientes: ref ? readDbAmount(ref.perdidas_fiscales_pendientes) : 0,
    saldo_favor_iva_anterior: ref ? readDbAmount(ref.saldo_favor_iva_anterior) : 0,
    tipo_cambio_dof_cierre: ref ? readDbAmount(ref.tipo_cambio_dof_cierre) : 0,
    ptu_pagada_ejercicio: readDbAmount(ref?.ptu_pagada_ejercicio ?? 0)
  };
}

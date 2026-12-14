import { supabase } from '../supabase';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { buildPersistableTaxParams } from '../../shared/engine/fiscal-params-carryforward.helper';
import type { TaxParametersRecord } from '../../shared/types';
import { logCompanyAuditEvent } from './audit-logger';
import { loadSupabaseTaxParamMap, mapSupabaseTaxParamRow, resolveSupabaseTaxParams } from './supabase-fiscal-workpaper-helpers';
import { assertSupabasePeriodOpen } from './supabase-polizas';

export const taxPeriods = {
  async getTaxParameters(
    companyId: string,
    ejercicio: number,
    periodo = 0
  ): Promise<TaxParametersRecord> {
    if (!supabase) return mapSupabaseTaxParamRow(companyId, ejercicio, periodo, null);
    const byPeriod = await loadSupabaseTaxParamMap(companyId, ejercicio, periodo);
    return resolveSupabaseTaxParams(companyId, ejercicio, periodo, byPeriod);
  },

  async saveTaxParameters(payload: {
    companyId: string;
    ejercicio: number;
    periodo?: number;
    coeficienteUtilidad?: number;
    perdidasFiscalesPendientes?: number;
    pagosProvisionalesAnteriores?: number;
    saldoFavorIvaAnterior?: number;
    tipoCambioDofCierre?: number;
    ptuPagadaEjercicio?: number;
    overridePagosAnteriores?: boolean;
    overrideSaldoFavorIva?: boolean;
    overridePerdidasFiscales?: boolean;
    ivaRetenidoEnteradoMesAnterior?: number;
    overrideIvaRetenidoEnterado?: boolean;
  }): Promise<TaxParametersRecord> {
    if (!supabase) throw new Error('Supabase no disponible');
    const targetPeriod = payload.periodo ?? 0;
    if (targetPeriod > 0) {
      await assertSupabasePeriodOpen(payload.companyId, payload.ejercicio, targetPeriod);
    } else {
      for (let p = 1; p <= 13; p += 1) await assertSupabasePeriodOpen(payload.companyId, payload.ejercicio, p);
    }
    const byPeriod = await loadSupabaseTaxParamMap(payload.companyId, payload.ejercicio, targetPeriod);
    const withoutTarget = new Map(byPeriod);
    if (targetPeriod > 1) withoutTarget.delete(targetPeriod);
    const autoCarried = await resolveSupabaseTaxParams(payload.companyId, payload.ejercicio, targetPeriod, withoutTarget);
    const next = buildPersistableTaxParams({
      companyId: payload.companyId,
      ejercicio: payload.ejercicio,
      targetPeriod,
      input: payload,
      autoCarried,
      existingSaved: byPeriod.get(targetPeriod)
    });

    const baseRow = {
      company_id: next.companyId,
      ejercicio: next.ejercicio,
      periodo: targetPeriod,
      coeficiente_utilidad: next.coeficienteUtilidad,
      perdidas_fiscales_pendientes: fromCents(toCents(next.perdidasFiscalesPendientes)),
      pagos_provisionales_anteriores: fromCents(toCents(next.pagosProvisionalesAnteriores)),
      saldo_favor_iva_anterior: fromCents(toCents(next.saldoFavorIvaAnterior)),
      tipo_cambio_dof_cierre: next.tipoCambioDofCierre,
      ptu_pagada_ejercicio: fromCents(toCents(next.ptuPagadaEjercicio ?? 0)),
      override_pagos_anteriores: Boolean(next.overridePagosAnteriores),
      override_saldo_favor_iva: Boolean(next.overrideSaldoFavorIva)
    };
    const ivaRetRow = {
      ...baseRow,
      iva_retenido_enterado_mes_anterior: fromCents(toCents(next.ivaRetenidoEnteradoMesAnterior ?? 0)),
      override_iva_retenido_enterado: Boolean(next.overrideIvaRetenidoEnterado)
    };
    const fullRow = {
      ...ivaRetRow,
      override_perdidas_fiscales: Boolean(next.overridePerdidasFiscales)
    };
    let { error } = await supabase.from('tax_parameters').upsert(fullRow, { onConflict: 'company_id,ejercicio,periodo' });
    if (error && /override_perdidas_fiscales/i.test(error.message)) {
      ({ error } = await supabase.from('tax_parameters').upsert(ivaRetRow, { onConflict: 'company_id,ejercicio,periodo' }));
    }
    if (error && /iva_retenido_enterado|override_iva_retenido_enterado/i.test(error.message)) {
      ({ error } = await supabase.from('tax_parameters').upsert(baseRow, { onConflict: 'company_id,ejercicio,periodo' }));
    }

    if (error) throw new Error(error.message);
    logCompanyAuditEvent({
      companyId: next.companyId,
      action: 'TAX_PARAMS_SAVE',
      entityType: 'tax_parameters',
      entityId: `${next.ejercicio}-${targetPeriod}`,
      metadata: { ejercicio: next.ejercicio, periodo: targetPeriod, coeficienteUtilidad: next.coeficienteUtilidad }
    });
    return this.getTaxParameters(payload.companyId, payload.ejercicio, targetPeriod);
  },
};

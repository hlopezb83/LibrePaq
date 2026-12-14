import { isCiMockRpcFallbackError, supabase } from '../supabase';
import { resolveCloseYearPolizaArgs, type CloseYearPolizaOptions } from '../close-year-args';
import { buildYearCloseMovements } from '../../shared/accounting-engine';
import { logCompanyAuditEvent } from './audit-logger';
import { supabaseReportsAndDashboard } from './supabase-reports-dashboard';
import { supabasePolizas, assertSupabasePeriodOpen } from './supabase-polizas';
import { buildPolizaMovementInsertRows, resolveAccountsMap } from './supabase-polizas-mappers';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';

export const annualClosing = {
  async closeYearPoliza(
    companyId: string,
    optionsOrYear?: number | boolean | CloseYearPolizaOptions,
    explicitYear?: number
  ): Promise<{ closed: boolean; polizaId: string; utilidadTraspasada: number }> {
    if (!supabase) throw new Error('Supabase no disponible');

    const companies = await supabaseCompaniesAndAccounts.getCompanies();
    const company = companies.find((c) => c.id === companyId);
    if (!company) throw new Error(`Empresa no encontrada: ${companyId}`);

    const { ejercicio: requestedYear, switchToPeriod13 } = resolveCloseYearPolizaArgs(
      optionsOrYear,
      explicitYear
    );
    const ejercicio = requestedYear || company.currentYear || 2026;
    await assertSupabasePeriodOpen(companyId, ejercicio, 13);

    // Calcular balanza pre-cierre (ignorando pólizas CIERRE_ANUAL previas) y validar cuentas/movimientos ANTES de borrar
    const reports = await supabaseReportsAndDashboard.getReports(companyId, ejercicio, 13, {
      ignoreCierreAnual: true
    });
    const { movements, utilidadTraspasada } = buildYearCloseMovements(
      reports.trialBalance,
      ejercicio,
      'finalBalance'
    );

    const concepto = `Póliza de Cierre Anual del Ejercicio ${ejercicio} (Cancelación de Cuentas de Resultados)`;
    const polizaId = `pol_${crypto.randomUUID().slice(0, 12)}`;
    const systemJobKey = `CIERRE_ANUAL:${ejercicio}`;
    const fecha = `${ejercicio}-12-31`;

    if (typeof supabase.rpc === 'function') {
      const accMap = await resolveAccountsMap(companyId);
      const movRows = buildPolizaMovementInsertRows(polizaId, movements, accMap, concepto, null);
      const { data: rpcData, error: rpcErr } = await supabase.rpc('close_year_poliza_atomic', {
        p_company_id: companyId,
        p_ejercicio: ejercicio,
        p_poliza: {
          id: polizaId,
          tipo: 'DIARIO',
          fecha,
          concepto,
          cfdiUuid: null,
          origin: 'CIERRE_ANUAL',
          systemJobKey,
          ejercicio,
          periodo: 13
        },
        p_movements: movRows,
        p_switch_to_period_13: switchToPeriod13
      });
      if (!rpcErr && rpcData) {
        const resObj = rpcData as { polizaId?: string };
        const finalPolizaId = resObj.polizaId || polizaId;
        logCompanyAuditEvent({
          companyId,
          action: 'YEAR_CLOSE',
          entityType: 'poliza',
          entityId: finalPolizaId,
          metadata: { ejercicio, utilidadTraspasada }
        });
        return {
          closed: true,
          polizaId: finalPolizaId,
          utilidadTraspasada
        };
      }
      if (rpcErr && !isCiMockRpcFallbackError(rpcErr)) {
        throw new Error(rpcErr.message);
      }
    }

    const { data: oldPols, error: oldPolsErr } = await supabase
      .from('polizas')
      .select('id')
      .eq('company_id', companyId)
      .eq('ejercicio', ejercicio)
      .eq('periodo', 13)
      .eq('origin', 'CIERRE_ANUAL');
    if (oldPolsErr) throw new Error(oldPolsErr.message);

    // Eliminar cierres previos antes de insertar el nuevo (evita PK duplicada y conflicto con system_job_key único)
    for (const p of oldPols || []) {
      await supabasePolizas.deletePoliza(p.id);
    }

    const createdPol = await supabasePolizas.createPoliza({
      companyId,
      tipo: 'DIARIO',
      fecha,
      concepto,
      cfdiUuid: null,
      origin: 'CIERRE_ANUAL',
      systemJobKey,
      ejercicio,
      periodo: 13,
      movements
    });

    if (switchToPeriod13) {
      const { error: updErr } = await supabase
        .from('companies')
        .update({ current_year: ejercicio, current_period: 13 })
        .eq('id', companyId);
      if (updErr) throw new Error(updErr.message);
    }

    logCompanyAuditEvent({
      companyId,
      action: 'YEAR_CLOSE',
      entityType: 'poliza',
      entityId: createdPol.id,
      metadata: { ejercicio, utilidadTraspasada }
    });

    return {
      closed: true,
      polizaId: createdPol.id,
      utilidadTraspasada
    };
  },
};

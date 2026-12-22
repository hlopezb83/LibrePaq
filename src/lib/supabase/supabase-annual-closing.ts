import { isCiMockRpcFallbackError, supabase } from '../supabase';
import { resolveCloseYearPolizaArgs, type CloseYearPolizaOptions } from '../close-year-args';
import { buildYearCloseMovements } from '../../shared/accounting-engine';
import { logCompanyAuditEvent } from './audit-logger';
import { supabaseReportsAndDashboard } from './supabase-reports-dashboard';
import { supabasePolizas, assertSupabasePeriodOpen } from './supabase-polizas';
import { buildPolizaMovementInsertRows } from './supabase-polizas-mappers';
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
    const ejercicio = requestedYear ?? company.currentYear;
    if (!Number.isInteger(ejercicio) || ejercicio < 2000 || ejercicio > 2100) {
      throw new Error('El ejercicio de cierre debe estar entre 2000 y 2100.');
    }
    await assertSupabasePeriodOpen(companyId, ejercicio, 13);

    // El servidor vuelve a comprobar estas partidas antes de sustituir un cierre.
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

    if (typeof supabase.rpc !== 'function') {
      throw new Error('El servicio de cierre anual no está disponible.');
    }
    const accMap = new Map(reports.trialBalance.map(account => [account.id, account]));
    const movRows = buildPolizaMovementInsertRows(polizaId, movements, accMap, concepto, null);
    const { data: rpcData, error: rpcErr } = await supabase.rpc('erp_close_year', {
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
    if (!rpcErr) {
      // La versión 28 no devolvía la utilidad. Si se recibe, debe coincidir al centavo.
      const resObj = rpcData as (typeof rpcData & {
        companyId?: string; switchedToPeriod13?: boolean; utilidadTraspasada?: number;
      }) | null;
      if (resObj?.closed !== true || typeof resObj.polizaId !== 'string' || !resObj.polizaId.trim()
        || (resObj.companyId !== undefined && resObj.companyId !== companyId)
        || (resObj.ejercicio !== undefined && resObj.ejercicio !== ejercicio)
        || (resObj.periodo !== undefined && resObj.periodo !== 13)
        || (resObj.switchedToPeriod13 !== undefined && resObj.switchedToPeriod13 !== switchToPeriod13)
        || (resObj.utilidadTraspasada !== undefined && resObj.utilidadTraspasada !== utilidadTraspasada)) {
        throw new Error('No se pudo confirmar el cierre anual. Revise las pólizas del periodo 13.');
      }
      const finalPolizaId = resObj.polizaId;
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
    if (!isCiMockRpcFallbackError(rpcErr)) {
      throw new Error(rpcErr.message);
    }

    // Sólo para los simuladores de CI que aún no implementan el RPC.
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

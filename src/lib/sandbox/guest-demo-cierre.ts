import { buildExchangeFluctuationMovements, buildTaxProvisionMovements, buildYearCloseMovements, fromCents, toCents } from '../../shared/accounting-engine';
import { getDefaultDateForPeriod } from '../../shared/date-utils';
import { isTaxProvisionPoliza } from '../../shared/engine/tax-provision-detect.helper';
import type { FinancialStatementsResponse, FiscalWorkpaperResponse, Poliza } from '../../shared/types';
import { resolveCloseYearPolizaArgs, type CloseYearPolizaOptions } from '../close-year-args';
import { requireDemoCompany, assertDemoPeriodOpen, getGuestDemoState } from './guest-demo-store';
import { guestDemoPolizasCfdi } from './guest-demo-polizas-cfdi';
export function buildGuestDemoClosing(deps: {
  getFiscalWorkpaper: (companyId: string, year?: number, period?: number) => Promise<FiscalWorkpaperResponse>;
  getReports: (companyId: string, year?: number, period?: number) => Promise<FinancialStatementsResponse>;
}) {
  return {
    async generateTaxProvisionPoliza(companyId: string, year?: number, period?: number): Promise<Poliza> {
      const s = getGuestDemoState();
      const comp = requireDemoCompany(companyId, s);
      const ejercicio = year || comp.currentYear;
      const periodo = period || comp.currentPeriod;
      assertDemoPeriodOpen(comp.id, ejercicio, periodo);

      const existing = s.polizas.filter(
        (p) => p.companyId === comp.id && p.ejercicio === ejercicio && p.periodo === periodo
      );
      if (existing.some((p) => isTaxProvisionPoliza(p, periodo))) {
        throw new Error(
          `Ya existe una póliza de provisión de impuestos ISR/IVA para ${ejercicio}-${String(periodo).padStart(2, '0')}. Elimínala antes de regenerar.`
        );
      }

      const wp = await deps.getFiscalWorkpaper(comp.id, ejercicio, periodo);
      const rep = await deps.getReports(comp.id, wp.ejercicio, wp.periodo);
      const movements = buildTaxProvisionMovements(wp, rep.trialBalance, wp.periodo, wp.ejercicio, {
        roundArt20Cff: true
      });
      return guestDemoPolizasCfdi.createPoliza({
        companyId: comp.id,
        tipo: 'DIARIO',
        fecha: getDefaultDateForPeriod(wp.ejercicio, wp.periodo),
        ejercicio: wp.ejercicio,
        periodo: wp.periodo,
        concepto: `Póliza de Provisión de Impuestos Federales ISR e IVA (${wp.periodo}/${wp.ejercicio})`,
        systemJobKey: `TAX_PROVISION:${wp.ejercicio}-${String(wp.periodo).padStart(2, '0')}`,
        movements
      });
    },

    async generateExchangePoliza(companyId: string, year?: number, period?: number): Promise<Poliza> {
      const wp = await deps.getFiscalWorkpaper(companyId, year, period);
      const rep = await deps.getReports(companyId, wp.ejercicio, wp.periodo);
      const usdAccById = new Map(
        rep.trialBalance.filter((a) => a.isAffectable && a.currency === 'USD').map((a) => [a.id, a])
      );
      const meAccCents = new Map<string, { cargoCents: number; abonoCents: number }>();
      for (const p of getGuestDemoState().polizas) {
        if (p.companyId !== companyId) continue;
        if (p.ejercicio > wp.ejercicio || (p.ejercicio === wp.ejercicio && p.periodo > wp.periodo)) continue;
        for (const m of p.movements) {
          if (!usdAccById.has(m.accountId)) continue;
          if (m.cargoMe == null && m.abonoMe == null) continue;
          const prev = meAccCents.get(m.accountId) ?? { cargoCents: 0, abonoCents: 0 };
          prev.cargoCents += toCents(Number(m.cargoMe ?? 0));
          prev.abonoCents += toCents(Number(m.abonoMe ?? 0));
          meAccCents.set(m.accountId, prev);
        }
      }
      const meBalancesByAccountId = new Map<string, number>();
      for (const [accountId, sums] of meAccCents.entries()) {
        const acc = usdAccById.get(accountId);
        if (!acc) continue;
        const netCents = acc.nature === 'ACREEDORA' ? sums.abonoCents - sums.cargoCents : sums.cargoCents - sums.abonoCents;
        meBalancesByAccountId.set(accountId, fromCents(netCents));
      }
      const plan = buildExchangeFluctuationMovements(wp, rep.trialBalance, { meBalancesByAccountId });
      return guestDemoPolizasCfdi.createPoliza({
        companyId,
        tipo: 'DIARIO',
        fecha: getDefaultDateForPeriod(wp.ejercicio, wp.periodo),
        ejercicio: wp.ejercicio,
        periodo: wp.periodo,
        concepto: plan.concept,
        movements: plan.movements
      });
    },

    async closeYearPoliza(
      companyId: string,
      optionsOrYear?: number | boolean | CloseYearPolizaOptions,
      explicitYear?: number
    ) {
      const s = getGuestDemoState();
      const comp = requireDemoCompany(companyId, s);
      const { ejercicio: requestedYear, switchToPeriod13 } = resolveCloseYearPolizaArgs(
        optionsOrYear,
        explicitYear
      );
      const ejercicio = requestedYear || comp.currentYear;
      assertDemoPeriodOpen(comp.id, ejercicio, 13);
      s.polizas = s.polizas.filter(
        (p) => !(p.companyId === comp.id && p.ejercicio === ejercicio && p.periodo === 13 && p.origin === 'CIERRE_ANUAL')
      );
      const rep = await deps.getReports(comp.id, ejercicio, 13);
      const { movements, utilidadTraspasada } = buildYearCloseMovements(rep.trialBalance, ejercicio, 'finalBalance');
      const pol = await guestDemoPolizasCfdi.createPoliza({
        companyId: comp.id,
        tipo: 'DIARIO',
        fecha: `${ejercicio}-12-31`,
        ejercicio,
        periodo: 13,
        origin: 'CIERRE_ANUAL',
        concepto: `Póliza de Cierre Anual del Ejercicio ${ejercicio}`,
        movements
      });
      if (switchToPeriod13) {
        comp.currentYear = ejercicio;
        comp.currentPeriod = 13;
      }
      return { closed: true, polizaId: pol.id, utilidadTraspasada };
    },

  };
}

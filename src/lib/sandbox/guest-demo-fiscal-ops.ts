import {
  computeCxcCxpAging,
  computeFiscalWorkpaperFromTrialBalance,
  computeFixedAssetWithDepreciation,
  fromCents,
  toCents
} from '../../shared/accounting-engine';
import { computeDiotReportData } from '../../shared/engine/diot.engine';
import type {
  AccountingRuleDirection,
  AccountingRuleRecord,
  UpsertAccountingRulePayload
} from '../../shared/types/accounting-rules.types';
import type {
  PeriodLock,
  TaxParametersRecord,
  ThirdPartyRecord
} from '../../shared/types';
import { assertDemoPeriodOpen, getGuestDemoState } from './guest-demo-store';
import { computeDemoTrialBalance, getDemoCompanyOrFirst } from './guest-demo-trial-balance';

export const guestDemoFiscalOps = {
  async getActiveBroadcast() {
    return null;
  },

  async getTaxParameters(companyId: string, ejercicio?: number, periodo = 0): Promise<TaxParametersRecord> {
    const s = getGuestDemoState();
    const y = ejercicio || getDemoCompanyOrFirst(companyId).currentYear;
    const row = s.taxParameters.find((t) => t.companyId === companyId && t.ejercicio === y && (t.periodo ?? 0) === periodo)
      ?? s.taxParameters.find((t) => t.companyId === companyId && t.ejercicio === y && (t.periodo ?? 0) === 0);
    return row ?? { companyId, ejercicio: y, periodo, coeficienteUtilidad: 0, perdidasFiscalesPendientes: 0, pagosProvisionalesAnteriores: 0, saldoFavorIvaAnterior: 0, tipoCambioDofCierre: 0 };
  },

  async saveTaxParameters(
    payload: Partial<TaxParametersRecord> & { companyId: string; ejercicio: number }
  ): Promise<TaxParametersRecord> {
    const s = getGuestDemoState();
    const p = payload.periodo ?? 0;
    if (p > 0) assertDemoPeriodOpen(payload.companyId, payload.ejercicio, p);
    s.taxParameters = s.taxParameters.filter(
      (t) => !(t.companyId === payload.companyId && t.ejercicio === payload.ejercicio && (t.periodo ?? 0) === p)
    );
    const saved: TaxParametersRecord = {
      coeficienteUtilidad: 0,
      perdidasFiscalesPendientes: 0,
      pagosProvisionalesAnteriores: 0,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: 0,
      ...payload,
      periodo: p
    };
    s.taxParameters.push(saved);
    return saved;
  },

  async getFiscalWorkpaper(companyId: string, year?: number, period?: number) {
    const s = getGuestDemoState();
    const comp = getDemoCompanyOrFirst(companyId);
    const y = year || comp.currentYear;
    const p = period || comp.currentPeriod;
    const params = await this.getTaxParameters(comp.id, y, p);
    const trialBalance = computeDemoTrialBalance(comp, y, p);
    return computeFiscalWorkpaperFromTrialBalance({
      company: comp, ejercicio: y, periodo: p, parameters: params,
      trialBalance, cfdis: s.cfdis.filter((c) => c.companyId === comp.id)
    });
  },

  async getDiotReport(companyId: string, year?: number, period?: number) {
    const s = getGuestDemoState();
    const comp = getDemoCompanyOrFirst(companyId);
    const y = year || comp.currentYear;
    const p = period || comp.currentPeriod;
    const trialBalance = computeDemoTrialBalance(comp, y, p);
    return computeDiotReportData({
      company: comp, ejercicio: y, periodo: p,
      cfdis: s.cfdis.filter((c) => c.companyId === comp.id),
      polizaIdsInPeriod: new Set(s.polizas.filter((pol) => pol.companyId === comp.id && pol.ejercicio === y && pol.periodo === p).map((pol) => pol.id)),
      trialBalance,
      thirdParties: s.thirdParties.filter((t) => t.companyId === comp.id)
    });
  },

  async getCxcCxpAging(companyId: string, asOfIso?: string) {
    return computeCxcCxpAging({
      companyId,
      cfdis: getGuestDemoState().cfdis.filter((c) => c.companyId === companyId),
      asOfIso
    });
  },

  async getPeriodLock(companyId: string, year?: number, period?: number): Promise<PeriodLock> {
    const s = getGuestDemoState();
    const y = year || 2026;
    const p = period || 1;
    return s.periodLocks.find((l) => l.companyId === companyId && l.ejercicio === y && l.periodo === p)
      ?? { companyId, ejercicio: y, periodo: p, isLocked: false, lockedAt: null, notes: '' };
  },

  async getPeriodLocksByYear(companyId: string, ejercicio: number): Promise<PeriodLock[]> {
    const locks = getGuestDemoState().periodLocks.filter(
      (l) => l.companyId === companyId && l.ejercicio === ejercicio
    );
    return Array.from({ length: 13 }, (_, idx) => {
      const p = idx + 1;
      return (
        locks.find((l) => l.periodo === p) ?? {
          companyId,
          ejercicio,
          periodo: p,
          isLocked: false,
          lockedAt: null,
          notes: ''
        }
      );
    });
  },

  async setPeriodLock(payload: { companyId: string; ejercicio: number; periodo: number; isLocked: boolean; notes?: string }): Promise<PeriodLock> {
    const s = getGuestDemoState();
    s.periodLocks = s.periodLocks.filter((l) => !(l.companyId === payload.companyId && l.ejercicio === payload.ejercicio && l.periodo === payload.periodo));
    const lock: PeriodLock = { companyId: payload.companyId, ejercicio: payload.ejercicio, periodo: payload.periodo, isLocked: payload.isLocked, lockedAt: payload.isLocked ? new Date().toISOString() : null, notes: payload.notes || '' };
    s.periodLocks.push(lock);
    return lock;
  },

  async getThirdParties(companyId: string): Promise<ThirdPartyRecord[]> {
    return getGuestDemoState().thirdParties.filter((t) => t.companyId === companyId);
  },

  async getFixedAssets(companyId: string) {
    const assets = getGuestDemoState().fixedAssets.filter((a) => a.companyId === companyId).map((a) => computeFixedAssetWithDepreciation(a));
    return {
      assets,
      totals: {
        totalMoi: fromCents(assets.reduce((s, a) => s + toCents(a.montoOriginalInversion), 0)),
        totalDepreciacionMensualContable: fromCents(assets.reduce((s, a) => s + toCents(a.depreciacionMensualContable), 0)),
        totalDepreciacionMensualFiscal: fromCents(assets.reduce((s, a) => s + toCents(a.depreciacionMensualFiscalActualizada), 0)),
        totalDepreciacionAcumulada: fromCents(assets.reduce((s, a) => s + toCents(a.depreciacionAcumuladaTotal), 0)),
        totalValorNetoEnLibros: fromCents(assets.reduce((s, a) => s + toCents(a.valorNetoEnLibros), 0))
      }
    };
  },

  async listAccountingRules(companyId: string): Promise<AccountingRuleRecord[]> {
    return getGuestDemoState().accountingRules.filter((r) => r.companyId === companyId);
  },

  async upsertAccountingRule(payload: UpsertAccountingRulePayload): Promise<AccountingRuleRecord> {
    const s = getGuestDemoState();
    const now = new Date().toISOString();
    const dir: AccountingRuleDirection = payload.direction === 'EMITIDO' ? 'EMITIDO' : 'RECIBIDO';
    const rule: AccountingRuleRecord = {
      id: payload.id || `rule_${crypto.randomUUID().slice(0, 8)}`,
      companyId: payload.companyId, name: payload.name || payload.operationAccountCode,
      matchRfc: payload.matchRfc ?? null, matchClaveProdServ: payload.matchClaveProdServ ?? null,
      matchUsoCfdi: payload.matchUsoCfdi ?? null, direction: dir,
      operationAccountCode: payload.operationAccountCode, counterAccountCode: payload.counterAccountCode ?? null,
      deductiblePct: payload.deductiblePct ?? 100, priority: payload.priority ?? 10,
      autoLearned: Boolean(payload.autoLearned), createdAt: now, updatedAt: now
    };
    s.accountingRules = [...s.accountingRules.filter((r) => r.id !== rule.id), rule];
    return rule;
  },

  async deleteAccountingRule(companyId: string, ruleId: string) {
    const s = getGuestDemoState();
    s.accountingRules = s.accountingRules.filter((r) => !(r.companyId === companyId && r.id === ruleId));
    return { deleted: true };
  }
};

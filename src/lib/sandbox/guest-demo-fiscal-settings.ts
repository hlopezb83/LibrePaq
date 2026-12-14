import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { CustomInpcEntry } from '../../shared/types';
import type { FiscalLossCarryforward } from '../../shared/types/fiscal-annual.types';
import type { DeliverableBrandingConfig, DofRateLookupResult, PayrollPeriodSettingsRecord } from '../data-client.types';
import { readLocalDeliverableBranding, writeLocalDeliverableBranding } from '../deliverable-branding';
import { resolveDofMonthlyFallback } from '../dof-rates';
import { normalizePayrollSettingsRecord, readLocalPayrollSettings, writeLocalPayrollSettings } from '../payroll-settings-storage';
import { requireDemoCompany, assertDemoPeriodOpen, getGuestDemoState } from './guest-demo-store';
export const guestDemoFiscalSettings = {
  async listCustomInpcEntries(companyId: string): Promise<CustomInpcEntry[]> {
    return getGuestDemoState().customInpcEntries.filter((e) => e.companyId === companyId);
  },

  async upsertCustomInpcEntry(payload: {
    companyId: string;
    year: number;
    month: number;
    inpcValue: number;
    source?: string;
  }): Promise<CustomInpcEntry> {
    if (!Number.isFinite(payload.inpcValue) || payload.inpcValue <= 0) {
      throw new Error('El INPC debe ser un número mayor a cero.');
    }
    if (!Number.isInteger(payload.month) || payload.month < 1 || payload.month > 12) {
      throw new Error('El mes del INPC debe estar entre 1 y 12.');
    }
    const s = getGuestDemoState();
    const entry: CustomInpcEntry = {
      companyId: payload.companyId,
      year: payload.year,
      month: payload.month,
      inpcValue: payload.inpcValue,
      source: payload.source ?? 'MANUAL',
      updatedAt: new Date().toISOString()
    };
    s.customInpcEntries = [
      ...s.customInpcEntries.filter(
        (e) => !(e.companyId === entry.companyId && e.year === entry.year && e.month === entry.month)
      ),
      entry
    ];
    return entry;
  },

  async deleteCustomInpcEntry(companyId: string, year: number, month: number): Promise<void> {
    const s = getGuestDemoState();
    s.customInpcEntries = s.customInpcEntries.filter(
      (e) => !(e.companyId === companyId && e.year === year && e.month === month)
    );
  },

  async checkCatalogReplaceEligibility(
    companyId: string
  ): Promise<{ canReplace: boolean; hasPolizas: boolean; hasBankLines: boolean }> {
    const s = getGuestDemoState();
    const hasPolizas = s.polizas.some((p) => p.companyId === companyId);
    const hasBankLines = s.bankLines.some((l) => l.companyId === companyId);
    return { canReplace: !hasPolizas && !hasBankLines, hasPolizas, hasBankLines };
  },

  async listFiscalLosses(companyId: string): Promise<FiscalLossCarryforward[]> {
    return getGuestDemoState()
      .fiscalLosses.filter((l) => l.companyId === companyId)
      .sort((a, b) => a.lossYear - b.lossYear);
  },

  async upsertFiscalLoss(
    companyId: string,
    payload: Omit<FiscalLossCarryforward, 'id' | 'companyId' | 'updatedAt'> & {
      id?: string;
      ejercicio?: number;
    }
  ): Promise<FiscalLossCarryforward[]> {
    const comp = requireDemoCompany(companyId);
    assertDemoPeriodOpen(companyId, payload.ejercicio ?? comp.currentYear, 12);
    const origCents = toCents(payload.originalAmount);
    const appCents = toCents(payload.appliedAmount);
    if (origCents < 0 || appCents < 0) {
      throw new Error('Los montos de pérdida fiscal no pueden ser negativos.');
    }
    const remCents =
      payload.remainingAmount !== undefined
        ? toCents(payload.remainingAmount)
        : Math.max(0, origCents - appCents);
    const s = getGuestDemoState();
    const id = payload.id || `flc_${companyId}_${payload.lossYear}`;
    const next: FiscalLossCarryforward = {
      id,
      companyId,
      lossYear: Math.round(payload.lossYear),
      originalAmount: fromCents(origCents),
      appliedAmount: fromCents(appCents),
      remainingAmount: fromCents(remCents),
      inpcFirstUpdateMonth: payload.inpcFirstUpdateMonth ?? null,
      inpcLastApplied: payload.inpcLastApplied ?? null,
      notes: payload.notes ?? '',
      updatedAt: new Date().toISOString()
    };
    s.fiscalLosses = [...s.fiscalLosses.filter((l) => l.companyId !== companyId || l.id !== id), next];
    return this.listFiscalLosses(companyId);
  },

  async deleteFiscalLoss(
    companyId: string,
    lossId: string,
    ejercicio?: number
  ): Promise<FiscalLossCarryforward[]> {
    const comp = requireDemoCompany(companyId);
    assertDemoPeriodOpen(companyId, ejercicio ?? comp.currentYear, 12);
    const s = getGuestDemoState();
    s.fiscalLosses = s.fiscalLosses.filter((l) => !(l.companyId === companyId && l.id === lossId));
    return this.listFiscalLosses(companyId);
  },

  async getPayrollPeriodSettings(
    companyId: string,
    ejercicio: number,
    periodo: number
  ): Promise<PayrollPeriodSettingsRecord> {
    return readLocalPayrollSettings(companyId, ejercicio, periodo);
  },

  async savePayrollPeriodSettings(
    payload: PayrollPeriodSettingsRecord
  ): Promise<PayrollPeriodSettingsRecord> {
    const normalized = normalizePayrollSettingsRecord(payload);
    assertDemoPeriodOpen(normalized.companyId, normalized.ejercicio, normalized.periodo);
    writeLocalPayrollSettings(normalized);
    return normalized;
  },

  async loadDeliverableBranding(
    companyId: string,
    options?: { organizationId?: string | null; year?: number; period?: number }
  ): Promise<DeliverableBrandingConfig> {
    return readLocalDeliverableBranding(companyId, options);
  },

  async saveDeliverableBranding(
    companyId: string,
    config: DeliverableBrandingConfig,
    options?: {
      isReadOnly?: boolean;
      organizationId?: string | null;
      saveAtOrgLevel?: boolean;
      year?: number;
      period?: number;
    }
  ): Promise<{ savedToCloud: boolean }> {
    if (!companyId || options?.isReadOnly) return { savedToCloud: false };
    writeLocalDeliverableBranding(companyId, config, options);
    return { savedToCloud: false };
  },

  async fetchDofUsdRateForDate(isoDate: string): Promise<DofRateLookupResult> {
    return resolveDofMonthlyFallback(isoDate);
  }
};

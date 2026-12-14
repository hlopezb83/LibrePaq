import { useMemo } from 'react';
import type { Account } from '../../shared/types';
import { buildPolizaImportPreview, type PolizaImportPreview } from '../../lib/services/poliza-import-parser';
import { usePolizaImportPeriodLocks } from '../../hooks/usePolizaImportPeriodLocks';
import type { ContpaqWizardStep } from './useContpaqMigrationWizard';

export function usePreviaPolizasHistoricas(
  isOpen: boolean, companyId: string, currentYear: number, step: ContpaqWizardStep,
  accounts: Account[], polizaSource: { fileName: string; textContent?: string; arrayBuffer?: ArrayBuffer } | null
) {
  const affectableAccounts: Account[] = useMemo(
    () => accounts.filter((a) => a.isAffectable),
    [accounts]
  );

  const basePolizaPreview = useMemo(() => {
    if (!polizaSource) return null;
    return buildPolizaImportPreview({ ...polizaSource, affectableAccounts, lockedPeriods: new Set() });
  }, [polizaSource, affectableAccounts]);

  const yearsToCheck = useMemo(() => {
    const years = new Set<number>([currentYear]);
    if (basePolizaPreview) {
      for (const p of basePolizaPreview.polizas) {
        if (p.ejercicio >= 2000 && p.ejercicio <= 2100) years.add(p.ejercicio);
      }
    }
    return Array.from(years);
  }, [currentYear, basePolizaPreview]);

  const { lockedPeriods, isCheckingLocks } = usePolizaImportPeriodLocks({
    isOpen: isOpen && step === 2,
    companyId,
    yearsToCheck
  });

  const polizaPreview: PolizaImportPreview | null = useMemo(() => {
    if (!basePolizaPreview) return null;
    if (lockedPeriods.size === 0) return basePolizaPreview;
    return {
      ...basePolizaPreview,
      polizas: basePolizaPreview.polizas.map((p) => {
        const isPeriodLocked =
          p.ejercicio > 0 && lockedPeriods.has(`${p.ejercicio}:${p.periodo}`);
        return {
          ...p,
          isPeriodLocked,
          canImport: !isPeriodLocked && p.isBalanced && !p.hasAccountError && p.errors.length === 0
        };
      }),
      lockedCount: basePolizaPreview.polizas.filter(
        (p) => p.ejercicio > 0 && lockedPeriods.has(`${p.ejercicio}:${p.periodo}`)
      ).length,
      validCount: basePolizaPreview.polizas.filter(
        (p) =>
          !(p.ejercicio > 0 && lockedPeriods.has(`${p.ejercicio}:${p.periodo}`)) &&
          p.isBalanced &&
          !p.hasAccountError &&
          p.errors.length === 0
      ).length
    };
  }, [basePolizaPreview, lockedPeriods]);
  return { polizaPreview, isCheckingLocks };
}

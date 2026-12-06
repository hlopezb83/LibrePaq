import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { Account, AccountWithBalance } from '../../shared/types';
import {
  buildCatalogoImportPreview,
  confirmImportCatalogoRows,
  type CatalogoCsvImportPreview
} from '../../lib/services/catalogo-csv.service';
import { useCatalogoReplaceEligibility } from '../../hooks/useCatalogoReplaceGuard';
import { computeDashboardTrialBalanceSummary } from '../../lib/services/dashboard.helpers';
import { executePolizaImportBatch } from '../../lib/services/poliza-import-formats';
import { POLIZA_INVALIDATION_SCOPES } from '../../lib/poliza-invalidation-scopes';
import { buildPolizaImportPreview, type PolizaImportPreview } from '../../lib/services/poliza-import-parser';
import { usePolizaImportPeriodLocks } from '../../hooks/usePolizaImportPeriodLocks';

export type ContpaqWizardStep = 1 | 2 | 3;

export function decodeMigrationTextFile(buffer: ArrayBuffer): string {
  let text = new TextDecoder('utf-8').decode(buffer);
  if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buffer);
  return text;
}

export function useContpaqMigrationWizard(params: {
  isOpen: boolean;
  companyId: string;
  currentYear: number;
  currentPeriod: number;
}) {
  const { isOpen, companyId, currentYear, currentPeriod } = params;
  const queryClient = useQueryClient();
  const toast = useToast();

  const [step, setStep] = useState<ContpaqWizardStep>(1);
  const [catalogSource, setCatalogSource] = useState<{ fileName: string; text: string } | null>(null);
  const [bnBalanceField, setBnBalanceField] = useState<'SaldoIni' | 'SaldoFin'>('SaldoIni');
  const [replaceBaseCatalog, setReplaceBaseCatalog] = useState(false);
  const [isImportingCatalog, setIsImportingCatalog] = useState(false);
  const [catalogImportedCount, setCatalogImportedCount] = useState(0);

  const [polizaSource, setPolizaSource] = useState<{
    fileName: string;
    textContent?: string;
    arrayBuffer?: ArrayBuffer;
  } | null>(null);
  const [isImportingPolizas, setIsImportingPolizas] = useState(false);
  const [importedPolizaKeys, setImportedPolizaKeys] = useState<Set<string>>(() => new Set());
  const [polizaImportErrors, setPolizaImportErrors] = useState<string[]>([]);

  const { data: accounts = [], refetch: refetchAccounts } = useQuery<AccountWithBalance[]>({
    queryKey: ['accounts', companyId, currentYear, currentPeriod],
    queryFn: () => apiClient.getAccounts(companyId, currentYear, currentPeriod),
    enabled: isOpen && Boolean(companyId)
  });

  const { canReplaceBaseCatalog } = useCatalogoReplaceEligibility({
    activeCompanyId: companyId,
    currentYear,
    accounts
  });

  const catalogPreview: CatalogoCsvImportPreview | null = useMemo(() => {
    if (!catalogSource) return null;
    return buildCatalogoImportPreview(catalogSource.fileName, catalogSource.text, accounts, {
      bnBalanceField,
      replaceBaseCatalog: replaceBaseCatalog && canReplaceBaseCatalog
    });
  }, [catalogSource, accounts, bnBalanceField, replaceBaseCatalog, canReplaceBaseCatalog]);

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

  const trialBalanceSummary = useMemo(
    () => computeDashboardTrialBalanceSummary(accounts),
    [accounts]
  );

  const handleCatalogFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = decodeMigrationTextFile(await file.arrayBuffer());
      setCatalogSource({ fileName: file.name, text });
    } catch (err) {
      toast.error('Error al leer catálogo', toFriendlyErrorMessage(err));
    }
  };

  const handleImportCatalog = async () => {
    if (!catalogPreview || catalogPreview.allValidRows.length === 0 || isImportingCatalog) return;
    setIsImportingCatalog(true);
    try {
      await confirmImportCatalogoRows(catalogPreview.allValidRows, companyId, queryClient, toast, {
        replaceBaseCatalog: replaceBaseCatalog && canReplaceBaseCatalog,
        existingAccounts: accounts
      });
      setCatalogImportedCount(catalogPreview.allValidRows.length);
      await refetchAccounts();
      setStep(2);
    } catch (err) {
      toast.error('Error al importar catálogo', toFriendlyErrorMessage(err));
    } finally {
      setIsImportingCatalog(false);
    }
  };

  const handlePolizaFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportedPolizaKeys(new Set());
    setPolizaImportErrors([]);
    try {
      const buffer = await file.arrayBuffer();
      if (file.name.toLowerCase().endsWith('.xlsx')) {
        setPolizaSource({ fileName: file.name, arrayBuffer: buffer });
      } else {
        setPolizaSource({ fileName: file.name, textContent: decodeMigrationTextFile(buffer) });
      }
    } catch (err) {
      toast.error('Error al leer pólizas', toFriendlyErrorMessage(err));
    }
  };

  const handleImportPolizas = async () => {
    if (!polizaPreview || isImportingPolizas || isCheckingLocks) return;
    const pending = polizaPreview.polizas.filter((p) => p.canImport && !importedPolizaKeys.has(p.key));
    if (pending.length === 0) return;
    setIsImportingPolizas(true);
    setPolizaImportErrors([]);
    try {
      const { createdCount, failedMessages } = await executePolizaImportBatch({
        companyId,
        polizas: pending,
        onImported: (key) => setImportedPolizaKeys((prev) => new Set(prev).add(key))
      });
      invalidateAccountingQueries(queryClient, POLIZA_INVALIDATION_SCOPES, companyId);
      await refetchAccounts();
      if (createdCount > 0) toast.success(`${createdCount} póliza(s) históricas importadas`);
      if (failedMessages.length > 0) setPolizaImportErrors(failedMessages);
      else setStep(3);
    } finally {
      setIsImportingPolizas(false);
    }
  };

  const resetWizard = () => {
    setStep(1);
    setCatalogSource(null);
    setReplaceBaseCatalog(false);
    setCatalogImportedCount(0);
    setPolizaSource(null);
    setImportedPolizaKeys(new Set());
    setPolizaImportErrors([]);
  };

  useEffect(() => {
    resetWizard();
  }, [companyId]);

  return {
    step, setStep, accounts, canReplaceBaseCatalog,
    catalogSource, catalogPreview, bnBalanceField, setBnBalanceField,
    replaceBaseCatalog, setReplaceBaseCatalog, isImportingCatalog, catalogImportedCount,
    polizaSource, polizaPreview, isCheckingLocks, isImportingPolizas,
    importedPolizaKeys, polizaImportErrors, trialBalanceSummary,
    handleCatalogFile, handleImportCatalog, handlePolizaFile, handleImportPolizas, resetWizard
  };
}

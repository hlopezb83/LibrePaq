import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { useLockedMutation, useSubmitLock, wrapMutationWithLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { queryKeys } from '../../lib/query-keys';
import { getLastDateForPeriod } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { computePayrollExtendedAmarre, computeSuaAndIsnProvision, MEXICO_ISN_RATES } from '../../shared/engine/payroll-summary.engine';
import type { AccountWithBalance, Company } from '../../shared/types';
import type { SuaAndIsnProvisionResult } from '../../shared/types/payroll-summary.types';
import { useNominaPayrollSettings } from './useNominaPayrollSettings';
import { NominaImssContenido } from './NominaImssContenido';

export interface NominaImssTabProps {
  activeCompanyId: string;
  company?: Company | null;
  currentYear?: number;
  currentPeriod?: number;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  accounts?: readonly AccountWithBalance[];
  onFeedback?: (msg: string, type?: 'success' | 'error') => void;
  onDirtyChange?: (dirty: boolean) => void;
}

function parseNonNeg(val: string): number {
  const n = Number.parseFloat(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function usePanelNomina({
  activeCompanyId, company, currentYear, currentPeriod,
  isPeriodLocked = false, isReadOnlyClient: isReadOnlyClientProp = false,
  accounts: accountsProp, onFeedback, onDirtyChange
}: NominaImssTabProps) {
  const { isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const isLocked = isPeriodLocked || isReadOnly;
  const lockReason = isPeriodLocked
    ? 'Periodo fiscal bloqueado ante el SAT'
    : isReadOnly
      ? 'Modo solo lectura'
      : null;

  const toast = useToast();
  const queryClient = useQueryClient();
  const settingsLock = useSubmitLock();
  const effectiveYear = currentYear ?? company?.currentYear ?? 2026;
  const effectivePeriod = currentPeriod ?? company?.currentPeriod ?? 10;

  const notify = (msg: string, type: 'success' | 'error' = 'success') => {
    if (onFeedback) onFeedback(msg, type);
    else if (type === 'error') toast.error(msg);
    else toast.success(msg);
  };

  const { data: cfdis = [], isLoading: loadingCfdis, isError: isErrCfdis, refetch: refetchCfdis } = useQuery({
    queryKey: queryKeys.cfdis(activeCompanyId),
    queryFn: () => apiClient.getCfdis(activeCompanyId),
    enabled: Boolean(activeCompanyId)
  });

  const { data: reports, isLoading: loadingRep, isError: isErrRep, refetch: refetchRep } = useQuery({
    queryKey: queryKeys.reports(activeCompanyId, effectiveYear, effectivePeriod),
    queryFn: () => apiClient.getReports(activeCompanyId, effectiveYear, effectivePeriod),
    enabled: Boolean(activeCompanyId)
  });

  const { data: periodPolizas = [] } = useQuery({
    queryKey: queryKeys.polizas(activeCompanyId, effectiveYear, effectivePeriod),
    queryFn: () => apiClient.getPolizas(activeCompanyId, effectiveYear, effectivePeriod),
    enabled: Boolean(activeCompanyId)
  });

  const existingSuaPoliza = useMemo(
    () => periodPolizas.find((p) => p.concepto.toUpperCase().includes('SUA') && p.concepto.toUpperCase().includes('ISN')) ?? null,
    [periodPolizas]
  );

  const trialBalance = reports?.trialBalance ?? [];
  const accounts = accountsProp && accountsProp.length > 0 ? accountsProp : trialBalance;
  const isrAccountId = accounts.find((a) => a.code === '216-01-001')?.id;

  const extendedAmarre = useMemo(
    () => computePayrollExtendedAmarre({ cfdis, trialBalance, polizas: periodPolizas, ejercicio: effectiveYear, periodo: effectivePeriod }),
    [cfdis, trialBalance, periodPolizas, effectiveYear, effectivePeriod]
  );
  const summary = extendedAmarre.summary;

  const [confirmPoliza, setConfirmPoliza] = useState<boolean>(false);
  useEffect(() => {
    setConfirmPoliza(false);
  }, [activeCompanyId, effectiveYear, effectivePeriod]);
  const {
    stateCode, handleStateChange, isnRateInput, setIsnRateInput,
    baseInput, setBaseInput, imssInput, setImssInput,
    rcvInput, setRcvInput, infonavitInput, setInfonavitInput,
    isDirty, isIsnRateValid, saveSettingsSilently, saveSettingsMutation: rawSaveSettingsMutation
  } = useNominaPayrollSettings({
    companyId: activeCompanyId,
    year: effectiveYear,
    period: effectivePeriod,
    defaultBase: summary.totalPercepciones,
    isLocked,
    onNotify: notify
  });
  const saveSettingsMutation = useMemo(
    () => wrapMutationWithLock(rawSaveSettingsMutation, settingsLock),
    [rawSaveSettingsMutation, settingsLock]
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const resolvedBase = baseInput === null ? summary.totalPercepciones : parseNonNeg(baseInput);
  const selectedState = useMemo(() => MEXICO_ISN_RATES.find((s) => s.code === stateCode), [stateCode]);

  const { provision, provisionError } = useMemo<{
    provision: SuaAndIsnProvisionResult | null;
    provisionError: string | null;
  }>(() => {
    if (!isIsnRateValid) {
      return {
        provision: null,
        provisionError: 'La tasa ISN debe estar entre 0% y 10%.'
      };
    }
    if (accounts.length === 0) return { provision: null, provisionError: null };
    try {
      const result = computeSuaAndIsnProvision(
        {
          ejercicio: effectiveYear,
          periodo: effectivePeriod,
          stateCode,
          tasaIsnPct: parseNonNeg(isnRateInput),
          baseGravableNomina: resolvedBase,
          imssPatronal: parseNonNeg(imssInput),
          rcv: parseNonNeg(rcvInput),
          infonavit: parseNonNeg(infonavitInput)
        },
        accounts
      );
      return { provision: result, provisionError: null };
    } catch (err) {
      return { provision: null, provisionError: err instanceof Error ? err.message : 'Error de cálculo.' };
    }
  }, [accounts, effectiveYear, effectivePeriod, stateCode, isnRateInput, isIsnRateValid, resolvedBase, imssInput, rcvInput, infonavitInput]);

  const polizaDate = getLastDateForPeriod(effectiveYear, effectivePeriod);

  const createPolizaMutation = useLockedMutation({
    mutationFn: async ({ prov, targetCompanyId }: { prov: SuaAndIsnProvisionResult; targetCompanyId: string }) => {
      if (isLocked) throw new Error('Periodo bloqueado o modo solo lectura: no es posible generar pólizas.');
      await saveSettingsSilently();
      return apiClient.createPoliza({
        companyId: targetCompanyId,
        tipo: prov.polizaTipo,
        fecha: polizaDate,
        concepto: prov.polizaConcept,
        origin: 'MANUAL',
        ejercicio: effectiveYear,
        periodo: effectivePeriod,
        movements: prov.polizaMovements.map((m) => ({
          accountId: m.accountId, referencia: m.referencia, concepto: m.concepto, cargo: m.cargo, abono: m.abono
        }))
      });
    },
    onSuccess: (poliza, variables) => {
      setConfirmPoliza(false);
      invalidatePolizaRelatedQueries(queryClient, variables.targetCompanyId);
      notify(`Póliza de Provisión SUA + ISN (#${poliza.folio}) registrada y cuadrada.`);
    },
    onError: (err: Error) => notify(toFriendlyErrorMessage(err, 'No se pudo registrar la póliza SUA + ISN.'), 'error')
  });

  return {
    activeCompanyId, isLocked, lockReason, effectiveYear, effectivePeriod, loadingCfdis,
    isErrCfdis, refetchCfdis, loadingRep, isErrRep, refetchRep, existingSuaPoliza,
    isrAccountId, extendedAmarre, summary, confirmPoliza, setConfirmPoliza, stateCode,
    handleStateChange, isnRateInput, setIsnRateInput, baseInput, setBaseInput, imssInput,
    setImssInput, rcvInput, setRcvInput, infonavitInput, setInfonavitInput, isDirty,
    isIsnRateValid, saveSettingsMutation, resolvedBase, selectedState, provision,
    provisionError, polizaDate, createPolizaMutation
  };
}

export function NominaImssTab(props: NominaImssTabProps) {
  const estado = usePanelNomina(props);
  return <NominaImssContenido {...estado} />;
}

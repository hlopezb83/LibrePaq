import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { MESES_SAT } from '../../shared/sat-constants';
import { computeProgressiveLedgerEntries } from '../../shared/engine/ledger-balance.engine';
import type { AccountLedgerEntry } from '../../shared/types';
import { useDescargaAuxiliar } from './useDescargaAuxiliar';
export { buildLedgerPeriodSuffix } from './useDescargaAuxiliar';

export function useAccountLedger(
  companyId: string,
  accountId: string | null,
  onClose: () => void
) {
  const { activeCompany } = useCompany();
  const toast = useToast();
  const navigate = useNavigate();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const currentYear = activeCompany?.currentYear;
  const currentPeriod = activeCompany?.currentPeriod;
  const [periodFrom, setPeriodFromState] = useState<number>(currentPeriod ?? 1);
  const [periodTo, setPeriodToState] = useState<number>(currentPeriod ?? 1);
  const [ledgerSearch, setLedgerSearch] = useState('');


  const requestDialogClose = () => {
    dialogRef.current?.close();
    onClose();
  };

  useEffect(() => {
    setLedgerSearch('');
    if (currentPeriod) {
      setPeriodFromState(currentPeriod);
      setPeriodToState(currentPeriod);
    }
  }, [currentPeriod, accountId]);

  const prevCompanyIdRef = useRef(companyId);
  useEffect(() => {
    if (prevCompanyIdRef.current !== companyId) {
      prevCompanyIdRef.current = companyId;
      if (accountId) requestDialogClose();
    }
  }, [companyId, accountId]);

  const setPeriodFrom = (nextFrom: number) => {
    setPeriodFromState(nextFrom);
    setPeriodToState((prevTo) => Math.max(prevTo, nextFrom));
  };

  const setPeriodTo = (nextTo: number) => {
    setPeriodToState(nextTo);
    setPeriodFromState((prevFrom) => Math.min(prevFrom, nextTo));
  };

  const applyRangePreset = (preset: 'CURRENT' | 'YTD' | 'FULL_YEAR') => {
    const active = currentPeriod ?? 1;
    if (preset === 'CURRENT') {
      setPeriodFromState(active);
      setPeriodToState(active);
    } else if (preset === 'YTD') {
      setPeriodFromState(1);
      setPeriodToState(active);
    } else {
      setPeriodFromState(1);
      setPeriodToState(13);
    }
  };

  const effectiveFrom = Math.min(periodFrom, periodTo);
  const effectiveTo = Math.max(periodFrom, periodTo);

  const { data: rawData, isLoading, isFetching, isError: queryFailed, error: queryError, refetch } = useQuery({
    queryKey: ['account-ledger', companyId, accountId, currentYear, effectiveFrom, effectiveTo],
    queryFn: () =>
      apiClient.getAccountLedger(
        companyId,
        accountId ?? '',
        currentYear,
        effectiveFrom,
        effectiveTo
      ),
    enabled: Boolean(companyId && accountId && currentYear && activeCompany?.id === companyId)
  });

  // Los saldos de la selección anterior no se pueden exportar con los datos del nuevo rango.
  const mismatch = Boolean(rawData && (
    activeCompany?.id !== companyId || rawData.account.companyId !== companyId ||
    rawData.account.id !== accountId || rawData.ejercicio !== currentYear || rawData.periodo !== effectiveFrom ||
    rawData.entries.some(e => !Number.isInteger(e.periodo) || e.periodo < effectiveFrom || e.periodo > effectiveTo)
  ));
  const isError = queryFailed || mismatch;
  const error = mismatch ? new Error('El auxiliar recibido no corresponde a la selección actual.') : queryError;
  const data = useMemo(() => {
    if (!rawData || isError) return undefined;
    const { entries } = computeProgressiveLedgerEntries({
      initialBalance: rawData.initialBalance,
      nature: rawData.account.nature,
      entries: rawData.entries,
      sortChronologically: true
    });
    return { ...rawData, entries };
  }, [rawData, isError]);

  const mesFromNombre =
    MESES_SAT.find((m) => m.periodo === effectiveFrom)?.corto || `P${effectiveFrom}`;
  const mesToNombre =
    MESES_SAT.find((m) => m.periodo === effectiveTo)?.corto || `P${effectiveTo}`;
  const mesNombre = data
    ? effectiveFrom !== effectiveTo
      ? `${mesFromNombre}–${mesToNombre}`
      : MESES_SAT.find((m) => m.periodo === data.periodo)?.nombre || `P${data.periodo}`
    : '';

  const filteredEntries = useMemo(() => {
    if (!data) return [];
    if (!ledgerSearch.trim()) return data.entries;
    const q = ledgerSearch.toLowerCase().trim();
    return data.entries.filter(
      (e) =>
        e.concepto.toLowerCase().includes(q) ||
        e.referencia.toLowerCase().includes(q) ||
        String(e.folioPoliza).includes(q) ||
        e.tipoPoliza.toLowerCase().includes(q) ||
        `${e.tipoPoliza} #${e.folioPoliza}`.toLowerCase().includes(q) ||
        (e.cfdiUuid && e.cfdiUuid.toLowerCase().includes(q))
    );
  }, [data, ledgerSearch]);

  const handleGoToPoliza = (entry: Pick<AccountLedgerEntry, 'tipoPoliza' | 'folioPoliza' | 'periodo'>) => {
    const queryStr = `${entry.tipoPoliza} #${entry.folioPoliza}`;
    const isOtherPeriod = Boolean(entry.periodo && currentPeriod && entry.periodo !== currentPeriod);
    if (isOtherPeriod && entry.periodo) {
      toast.info(
        `Mostrando periodo P${String(entry.periodo).padStart(2, '0')}`,
        `Se ajustó el filtro de periodo para mostrar ${queryStr}.`
      );
    }
    requestDialogClose();
    void navigate({
      to: '/polizas',
      search: entry.periodo
        ? {
            search: queryStr,
            periodo: String(entry.periodo),
            scope: isOtherPeriod ? 'RANGE' : 'CURRENT'
          }
        : { search: queryStr }
    });
  };

  const { isExporting, handleExportCsv, handleExportXlsx } = useDescargaAuxiliar(
    data, effectiveFrom, effectiveTo, mesNombre, activeCompany?.rfc
  );

  return {
    dialogRef,
    data,
    isLoading,
    isFetching,
    isError,
    error,
    refetch,
    currentPeriod: currentPeriod ?? 1,
    mesNombre,
    periodFrom,
    setPeriodFrom,
    periodTo,
    setPeriodTo,
    effectiveFrom,
    effectiveTo,
    applyRangePreset,
    ledgerSearch,
    setLedgerSearch,
    filteredEntries,
    isExporting,
    requestDialogClose,
    handleGoToPoliza,
    handleExportCsv,
    handleExportXlsx
  };
}

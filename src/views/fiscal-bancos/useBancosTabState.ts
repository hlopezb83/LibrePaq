import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { detectBankCsvMapping, mapBankCsvRows, parseRawBankCsv } from '../../shared/csv-bank-mapper';
import { decodeBankCsvBytes } from '../../shared/csv-bank-parser';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { AccountWithBalance } from '../../shared/types';

/**
 * Encapsula consultas, mutaciones y carga CSV del módulo de Conciliación Bancaria.
 */
export function useBancosTabState(params: {
  activeCompanyId: string;
  currentYear?: number;
  currentPeriod?: number;
  accounts: AccountWithBalance[];
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  enabled: boolean;
}) {
  const {
    activeCompanyId,
    currentYear,
    currentPeriod,
    accounts,
    isPeriodLocked,
    isReadOnlyClient = false,
    enabled
  } = params;
  const isWriteLocked = isPeriodLocked || isReadOnlyClient;
  const lockMsg = isReadOnlyClient
    ? 'Modo solo lectura: no es posible modificar la conciliación bancaria.'
    : 'Periodo bloqueado ante el SAT. No es posible alterar la conciliación.';
  const queryClient = useQueryClient();
  const toast = useToast();
  const csvLock = useSubmitLock();
  const addLineLock = useSubmitLock();
  const addBankModalRef = useRef<HTMLDialogElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const defaultPeriodDate = getDefaultDateForPeriod(currentYear, currentPeriod);

  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [isCsvUploading, setIsCsvUploading] = useState(false);
  const [bFecha, setBFecha] = useState(() => defaultPeriodDate);
  const [bRef, setBRef] = useState('');
  const [bDesc, setBDesc] = useState('');
  const [bTipo, setBTipo] = useState<'CARGO' | 'ABONO'>('CARGO');
  const [bMonto, setBMonto] = useState(0);

  useEffect(() => {
    setSelectedBankId('');
    setBFecha(defaultPeriodDate);
    setBRef('');
    setBDesc('');
    setBMonto(0);
    if (addBankModalRef.current?.open) {
      addBankModalRef.current.close();
    }
  }, [activeCompanyId, defaultPeriodDate]);

  const bankAccounts = useMemo(
    () => accounts.filter((a) => a.isAffectable && a.code.startsWith('102')),
    [accounts]
  );

  const effectiveBankId = selectedBankId || bankAccounts[0]?.id || '';

  const {
    data: reconData,
    isLoading: isLoadingRecon,
    isError: isErrorRecon,
    error: errorRecon,
    refetch: refetchRecon
  } = useQuery({
    queryKey: ['bank-reconciliation', activeCompanyId, effectiveBankId, currentYear, currentPeriod],
    queryFn: () =>
      apiClient.getBankReconciliation(
        activeCompanyId,
        effectiveBankId,
        currentYear,
        currentPeriod
      ),
    enabled: Boolean(activeCompanyId && effectiveBankId) && enabled
  });

  const autoMatchMutation = useMutation({
    mutationFn: () => {
      if (isWriteLocked) {
        throw new Error(lockMsg);
      }
      return apiClient.autoMatchBankReconciliation(
        activeCompanyId,
        effectiveBankId,
        currentYear,
        currentPeriod
      );
    },
    onSuccess: (res) => {
      invalidateAccountingQueries(
        queryClient,
        ['bank-reconciliation', 'dashboard', 'fiscal-workpaper', 'diot', 'auxiliares-diario', 'annual-tax', 'sat-xml'],
        activeCompanyId
      );
      if (res.matchedCount > 0) {
        toast.success(
          `¡Conciliación automática exitosa! Se cruzaron ${res.matchedCount} movimientos con la contabilidad`
        );
      } else {
        toast.info('Todos los movimientos coincidentes en importe ya se encuentran conciliados');
      }
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo completar la conciliación automática.'));
    }
  });

  const createPolizaFromBankMutation = useMutation({
    mutationFn: (
      arg: string | { lineId: string; counterAccountCode?: string; desglosarIva?: boolean }
    ) => {
      if (isWriteLocked) {
        throw new Error(lockMsg);
      }
      if (typeof arg === 'string') {
        return apiClient.createPolizaFromBankLine(arg, { desglosarIva: true });
      }
      return apiClient.createPolizaFromBankLine(arg.lineId, {
        counterAccountCode: arg.counterAccountCode,
        desglosarIva: arg.desglosarIva ?? true
      });
    },
    onSuccess: () => {
      invalidateAccountingQueries(
        queryClient,
        [
          'bank-reconciliation',
          'polizas',
          'accounts',
          'account-ledger',
          'reports',
          'dashboard',
          'fiscal-workpaper',
          'diot',
          'auxiliares-diario',
          'annual-tax',
          'sat-xml'
        ],
        activeCompanyId
      );
      toast.success(
        '¡Póliza contable generada desde estado de cuenta y partida conciliada!'
      );
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo generar la póliza desde el movimiento bancario.'));
    }
  });

  const unmatchBankLineMutation = useMutation({
    mutationFn: (lineId: string) => {
      if (isWriteLocked) {
        throw new Error(lockMsg);
      }
      return apiClient.unmatchBankLine(lineId);
    },
    onSuccess: () => {
      invalidateAccountingQueries(
        queryClient,
        ['bank-reconciliation', 'dashboard', 'fiscal-workpaper', 'diot', 'auxiliares-diario', 'annual-tax', 'sat-xml'],
        activeCompanyId
      );
      toast.info('Movimiento bancario desconciliado. Disponible para nueva correspondencia.');
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo desconciliar el movimiento bancario.'));
    }
  });

  const addBankLineMutation = useMutation({
    mutationFn: (payload: Parameters<typeof apiClient.addBankStatementLines>[0]) => {
      if (isWriteLocked) {
        throw new Error(lockMsg);
      }
      return apiClient.addBankStatementLines(payload);
    },
    onSuccess: (_data, variables) => {
      invalidateAccountingQueries(
        queryClient,
        ['bank-reconciliation', 'dashboard', 'fiscal-workpaper', 'diot', 'auxiliares-diario', 'annual-tax', 'sat-xml'],
        variables.companyId
      );
      setBRef('');
      setBDesc('');
      setBMonto(0);
      addBankModalRef.current?.close();
      const count = variables.lines.length;
      toast.success(
        count > 1
          ? `Se importaron ${count} movimientos bancarios desde archivo CSV`
          : 'Movimiento registrado en estado de cuenta bancario'
      );
    },
    onError: (err: Error) => {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo guardar el movimiento bancario.'));
    },
    onSettled: () => {
      addLineLock.release();
    }
  });

  const handleCsvFile = async (file: File) => {
    if (!file || isWriteLocked) return;
    await csvLock.runLocked(async () => {
      setIsCsvUploading(true);
      try {
        const buffer = await file.arrayBuffer();
        const text = decodeBankCsvBytes(new Uint8Array(buffer));
        const raw = parseRawBankCsv(text);
        const mapping = detectBankCsvMapping(raw.headers, raw.rows);
        const parsedLines = mapBankCsvRows(raw.rows, mapping, defaultPeriodDate).map((r) => ({
          fecha: r.fecha,
          referencia: r.referencia,
          descripcion: r.descripcion,
          cargoBanco: r.cargo,
          abonoBanco: r.abono
        }));

        if (parsedLines.length > 0) {
          await addBankLineMutation.mutateAsync({
            companyId: activeCompanyId,
            accountId: effectiveBankId,
            lines: parsedLines
          });
        } else {
          toast.error('No se detectaron movimientos válidos en el archivo CSV bancario');
        }
      } catch (err: unknown) {
        toast.error(toFriendlyErrorMessage(err, 'No se pudo importar el archivo CSV bancario.'));
      } finally {
        setIsCsvUploading(false);
      }
    });
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await handleCsvFile(file);
  };

  const reconFormula = useMemo(() => {
    if (!reconData) return null;
    const cargosBancoNoRegistrados = reconData.statementLines
      .filter((l) => !l.matchedMovementId)
      .reduce((s: number, l) => s + l.cargoBanco, 0);
    const depositosBancoNoRegistrados = reconData.statementLines
      .filter((l) => !l.matchedMovementId)
      .reduce((s: number, l) => s + l.abonoBanco, 0);
    const cargosContablesEnTransito = reconData.bookMovements
      .filter((b) => !b.isMatched)
      .reduce((s: number, b) => s + b.cargoContable, 0);
    const abonosContablesEnTransito = reconData.bookMovements
      .filter((b) => !b.isMatched)
      .reduce((s: number, b) => s + b.abonoContable, 0);

    const saldoConciliadoEstimado =
      reconData.summary.saldoFinalLibros +
      depositosBancoNoRegistrados -
      cargosBancoNoRegistrados;

    return {
      cargosBancoNoRegistrados,
      depositosBancoNoRegistrados,
      cargosContablesEnTransito,
      abonosContablesEnTransito,
      saldoConciliadoEstimado
    };
  }, [reconData]);

  const handleAddBankLineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMonto = fromCents(toCents(bMonto));
    if (!Number.isFinite(cleanMonto) || cleanMonto <= 0) {
      toast.error('Captura un importe bancario mayor a $0.00.');
      return;
    }
    if (isWriteLocked || addBankLineMutation.isPending || !addLineLock.tryAcquire()) return;
    addBankLineMutation.mutate({
      companyId: activeCompanyId,
      accountId: effectiveBankId,
      lines: [
        {
          fecha: bFecha,
          referencia: bRef,
          descripcion: bDesc,
          cargoBanco: bTipo === 'CARGO' ? cleanMonto : 0,
          abonoBanco: bTipo === 'ABONO' ? cleanMonto : 0
        }
      ]
    });
  };

  const activeBankLineId = createPolizaFromBankMutation.isPending
    ? (typeof createPolizaFromBankMutation.variables === 'string'
        ? createPolizaFromBankMutation.variables
        : createPolizaFromBankMutation.variables?.lineId ?? null)
    : unmatchBankLineMutation.isPending
    ? unmatchBankLineMutation.variables ?? null
    : null;

  return {
    addBankModalRef,
    csvInputRef,
    selectedBankId,
    setSelectedBankId,
    bFecha,
    setBFecha,
    bRef,
    setBRef,
    bDesc,
    setBDesc,
    bTipo,
    setBTipo,
    bMonto,
    setBMonto,
    bankAccounts,
    effectiveBankId,
    reconData,
    isLoadingRecon,
    isErrorRecon,
    errorRecon,
    refetchRecon,
    autoMatchMutation,
    createPolizaFromBankMutation,
    unmatchBankLineMutation,
    addBankLineMutation,
    activeBankLineId,
    isCsvUploading,
    handleCsvFile,
    handleCsvUpload,
    reconFormula,
    handleAddBankLineSubmit
  };
}

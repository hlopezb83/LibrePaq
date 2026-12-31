import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries, RECON_INVALIDATION_SCOPES } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { detectBankCsvMapping, mapBankCsvRows, readBankCsv, toBankStatementLine } from '../../shared/csv-bank-mapper';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { fromCents, toCents } from '../../shared/accounting-engine';

export function useBancosCsvAndManualForm(params: {
  activeCompanyId: string;
  effectiveBankId: string;
  defaultPeriodDate: string;
  isWriteLocked: boolean;
  lockMsg: string;
}) {
  const { activeCompanyId, effectiveBankId, defaultPeriodDate, isWriteLocked, lockMsg } = params;
  const queryClient = useQueryClient();
  const toast = useToast();
  const csvLock = useSubmitLock();
  const addLineLock = useSubmitLock();
  const addBankModalRef = useRef<HTMLDialogElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  const [isCsvUploading, setIsCsvUploading] = useState(false);
  const [bFecha, setBFecha] = useState(() => defaultPeriodDate);
  const [bRef, setBRef] = useState('');
  const [bDesc, setBDesc] = useState('');
  const [bTipo, setBTipo] = useState<'CARGO' | 'ABONO'>('CARGO');
  const [bMonto, setBMonto] = useState(0);

  useEffect(() => {
    setBFecha(defaultPeriodDate);
    setBRef('');
    setBDesc('');
    setBMonto(0);
    if (addBankModalRef.current?.open) {
      addBankModalRef.current.close();
    }
  }, [activeCompanyId, defaultPeriodDate]);

  const addBankLineMutation = useMutation({
    mutationFn: (payload: Parameters<typeof apiClient.addBankStatementLines>[0]) => {
      if (isWriteLocked) throw new Error(lockMsg);
      return apiClient.addBankStatementLines(payload);
    },
    onSuccess: (_data, variables) => {
      invalidateAccountingQueries(queryClient, RECON_INVALIDATION_SCOPES, variables.companyId);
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
        const raw = await readBankCsv(file);
        const mapping = detectBankCsvMapping(raw.headers, raw.rows);
        const parsedLines = mapBankCsvRows(raw.rows, mapping, defaultPeriodDate).map(toBankStatementLine);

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

  const handleAddBankLineSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMonto = fromCents(toCents(bMonto));
    if (!Number.isFinite(cleanMonto) || cleanMonto <= 0) {
      toast.warning('Importe bancario requerido', 'Captura un importe mayor a $0.00.');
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

  return {
    addBankModalRef,
    csvInputRef,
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
    addBankLineMutation,
    isCsvUploading,
    handleCsvFile,
    handleCsvUpload,
    handleAddBankLineSubmit
  };
}

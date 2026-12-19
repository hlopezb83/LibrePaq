import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '../../context/ToastContext';
import { apiClient, invalidateAccountingQueries } from '../../lib/api-client';
import { getDefaultDateForPeriod } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { decodeBankCsvBytes } from '../../shared/csv-bank-parser';
import { detectBankCsvMapping, parseRawBankCsv, type NormalizedBankCsvRow } from '../../shared/csv-bank-mapper';
import type { BankCsvDraft } from './BankCsvMapperModal';

interface ImportParams {
  companyId: string;
  accountId: string;
  year?: number;
  period?: number;
  isWriteLocked: boolean;
}

export function useBankCsvMapperState(params: ImportParams) {
  return useBancoCsvImportacion(params, apiClient);
}

export function useBancoCsvImportacion(
  params: ImportParams,
  client: Pick<typeof apiClient, 'addBankStatementLines'>
) {
  const { companyId, accountId, year, period, isWriteLocked } = params;
  const queryClient = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState<BankCsvDraft | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const fallbackDate = getDefaultDateForPeriod(year, period);

  const openFile = async (file: File) => {
    if (!file || isWriteLocked) return;
    try {
      const text = decodeBankCsvBytes(new Uint8Array(await file.arrayBuffer()));
      const parsed = parseRawBankCsv(text);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        toast.warning(
          'Sin filas válidas en el CSV',
          'Verifica el formato y las columnas del estado de cuenta bancario.'
        );
        return;
      }
      setDraft({
        fileName: file.name,
        headers: parsed.headers,
        rows: parsed.rows,
        initialMapping: detectBankCsvMapping(parsed.headers, parsed.rows)
      });
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo leer el archivo CSV bancario.'));
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void openFile(file);
  };

  const confirmImport = async (rows: NormalizedBankCsvRow[]) => {
    if (!companyId || !accountId || rows.length === 0 || isWriteLocked || isImporting) return;
    setIsImporting(true);
    try {
      await client.addBankStatementLines({
        companyId,
        accountId,
        lines: rows.map((r) => ({
          fecha: r.fecha,
          referencia: r.referencia,
          descripcion: r.descripcion,
          cargoBanco: r.cargo,
          abonoBanco: r.abono
        }))
      });
      invalidateAccountingQueries(
        queryClient,
        ['bank-reconciliation', 'dashboard', 'fiscal-workpaper', 'diot', 'auxiliares-diario', 'annual-tax', 'sat-xml'],
        companyId
      );
      toast.success(`Se importaron ${rows.length} movimientos bancarios desde CSV`);
      setDraft(null);
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudieron importar los movimientos CSV.'));
    } finally {
      setIsImporting(false);
    }
  };

  return {
    draft,
    isImporting,
    fallbackDate,
    openFile,
    handleFileChange,
    closeModal: () => setDraft(null),
    confirmImport
  };
}

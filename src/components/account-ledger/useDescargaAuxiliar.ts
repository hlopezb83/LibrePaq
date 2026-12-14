import { useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { downloadCsvFile } from '../../lib/formatters';
import { exportAccountLedgerXlsx } from '../../lib/excel-export';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { AccountLedgerResponse } from '../../shared/types';

export function buildLedgerPeriodSuffix(effectiveFrom: number, effectiveTo: number): string {
  const fromStr = String(effectiveFrom).padStart(2, '0');
  const toStr = String(effectiveTo).padStart(2, '0');
  return effectiveFrom !== effectiveTo ? `P${fromStr}-P${toStr}` : `P${fromStr}`;
}

export function useDescargaAuxiliar(data: AccountLedgerResponse | undefined,
  effectiveFrom: number, effectiveTo: number, mesNombre: string, rfc?: string) {
  const toast = useToast();
  const [isExporting, setIsExporting] = useState(false);

  const handleExportCsv = () => {
    if (!data) return;
    const headers = [
      'Fecha',
      'Póliza',
      'Código Cuenta',
      'Nombre Cuenta',
      'Referencia',
      'Concepto',
      'Folio Fiscal (UUID)',
      'Cargo (Debe)',
      'Abono (Haber)',
      'Saldo Progresivo'
    ];
    const rows: Array<Array<string | number>> = [
      [
        `${data.ejercicio}-${String(effectiveFrom).padStart(2, '0')}-01`,
        'SALDO INICIAL',
        data.account.code,
        data.account.name,
        'APERTURA',
        `Saldo Inicial Acumulado al inicio de ${mesNombre} ${data.ejercicio}`,
        '',
        0,
        0,
        data.initialBalance
      ],
      ...data.entries.map((e) => [
        e.fecha,
        `${e.tipoPoliza} #${e.folioPoliza}`,
        e.accountCode,
        e.accountName,
        e.referencia,
        e.concepto,
        e.cfdiUuid || '',
        e.cargo,
        e.abono,
        e.runningBalance
      ])
    ];
    const rangeSuffix = buildLedgerPeriodSuffix(effectiveFrom, effectiveTo);
    downloadCsvFile(
      `Auxiliar_${data.account.code}_${data.ejercicio}_${rangeSuffix}.csv`,
      headers,
      rows
    );
    toast.success('Auxiliar exportado en CSV', `Archivo Auxiliar_${data.account.code}_${data.ejercicio}_${rangeSuffix}.csv descargado.`);
  };

  const handleExportXlsx = async () => {
    if (!data || isExporting) return;
    try {
      setIsExporting(true);
      await exportAccountLedgerXlsx(data, mesNombre, rfc || 'XAXX010101000');
      toast.success(
        'Auxiliar exportado en Excel (.XLSX)',
        `Libro mayor de ${data.account.code} (${mesNombre} ${data.ejercicio}) descargado.`
      );
    } catch (err) {
      console.warn('[AccountLedgerModal] Falló exportación XLSX, usando respaldo CSV:', err);
      toast.warning(
        `${toFriendlyErrorMessage(err, 'No se pudo generar el archivo .XLSX.')} Se exportó en formato .CSV.`
      );
      handleExportCsv();
    } finally {
      setIsExporting(false);
    }
  };
  return {isExporting, handleExportCsv, handleExportXlsx};
}

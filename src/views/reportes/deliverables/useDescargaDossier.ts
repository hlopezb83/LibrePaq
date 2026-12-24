import { useState } from 'react';
import { useOptionalCompany } from '../../../context/CompanyContext';
import { useToast } from '../../../context/ToastContext';
import { apiClient } from '../../../lib/api-client';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import {
  downloadDossierClosingZip,
  exportDossierExcelWorkbook
} from './deliverableDossierExport';
import { useEntregaOperativa } from '../../../hooks/useEntregaOperativa';


export function useDescargaDossier(ejercicio: number, periodo: number, mesNombre: string, isReadOnlyClientProp?: boolean) {
  const companyCtx = useOptionalCompany();
  const toast = useToast();
  const [busyAction, setBusyAction] = useState<'xlsx' | 'zip' | null>(null);
  const isReadOnly =
    isReadOnlyClientProp ?? Boolean(companyCtx?.isReadOnlyClient || companyCtx?.isReadOnlySupportMode);
  const activeCompany = companyCtx?.activeCompany ?? null;
  const { current } = useEntregaOperativa(activeCompany?.id, ejercicio, periodo, isReadOnly);

  const handleOneClickExport = async (mode: 'xlsx' | 'zip') => {
    if (!activeCompany || busyAction) return;
    setBusyAction(mode);
    try {
      const [reportsData, fiscalData] = await Promise.all([
        apiClient.getReports(activeCompany.id, ejercicio, periodo),
        apiClient.getFiscalWorkpaper(activeCompany.id, ejercicio, Math.min(periodo, 12)).catch((cause) => {
          throw new Error('No se pudo cargar Día 17. Reintenta la descarga.', { cause });
        })
      ]);
      if (!current()) return;
      if (mode === 'xlsx') {
        const saved = await exportDossierExcelWorkbook({
          reportsData,
          fiscalData,
          company: activeCompany,
          year: ejercicio,
          period: periodo,
          mesNombre,
          formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%')
        },current);
        if (!saved) return;
        toast.success('Libro Excel (.xlsx) del Dossier descargado.');
      } else {
        const saved = await downloadDossierClosingZip({
          company: activeCompany, year: ejercicio, period: periodo, reportsData, fiscalData
        },current);
        if (!saved) return;
        toast.success('Carpeta de Cierre (.zip) descargada con CSVs y Anexo 24.');
      }
    } catch (err) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo generar el entregable.'));
    } finally {
      setBusyAction(null);
    }
  };

  return { busyAction, activeCompany, handleOneClickExport, isReadOnly };
}

import { useState } from 'react';
import { CalendarClock, FileArchive, FileCheck2, FileSpreadsheet, Printer, Scale, TrendingUp } from 'lucide-react';
import { Button, KpiCard, SectionCard, StatusBadge } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { formatBalanceCutoffLabel, calculateDia17Deadline } from '../../shared/date-utils';
import {
  downloadDossierClosingZip,
  exportDossierExcelWorkbook
} from './deliverables/deliverableDossierExport';
import type { DeliverableTabId } from './deliverables/useExecutiveDeliverables';

interface DossierEntregablesTabProps {
  mesNombre: string;
  ejercicio: number;
  periodo?: number;
  totals: { finalDeudor: number };
  incomeStatement: { utilidadNeta: number };
  balanceSheet: { totalActivo: number };
  isReadOnlyClient?: boolean;
  onOpenDeliverablesModal: (tab?: DeliverableTabId) => void;
}

export function DossierEntregablesTab({
  mesNombre,
  ejercicio,
  periodo = 10,
  totals,
  incomeStatement,
  balanceSheet,
  isReadOnlyClient: isReadOnlyClientProp,
  onOpenDeliverablesModal
}: DossierEntregablesTabProps) {
  const companyCtx = useOptionalCompany();
  const toast = useToast();
  const [busyAction, setBusyAction] = useState<'xlsx' | 'zip' | null>(null);
  const isReadOnly =
    isReadOnlyClientProp ?? Boolean(companyCtx?.isReadOnlyClient || companyCtx?.isReadOnlySupportMode);
  const activeCompany = companyCtx?.activeCompany ?? null;
  const dia17Deadline = calculateDia17Deadline(ejercicio, periodo).formattedSpanish;
  const isLoss = incomeStatement.utilidadNeta < 0;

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
      if (mode === 'xlsx') {
        await exportDossierExcelWorkbook({
          reportsData,
          fiscalData,
          company: activeCompany,
          year: ejercicio,
          period: periodo,
          mesNombre,
          formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%')
        });
        toast.success('Libro Excel (.xlsx) del Dossier descargado.');
      } else {
        downloadDossierClosingZip({ company: activeCompany, year: ejercicio, period: periodo, reportsData, fiscalData });
        toast.success('Carpeta de Cierre (.zip) descargada con CSVs y Anexo 24.');
      }
    } catch (err) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo generar el entregable.'));
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-4">
      <SectionCard as="div" className="p-5! sm:p-6!">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="space-y-1.5 flex-1 min-w-[260px]">
            <StatusBadge tone="blue" icon={<FileCheck2 className="w-3.5 h-3.5" aria-hidden="true" />}>
              Dossier Oficial de Entregables
            </StatusBadge>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
              Carpeta de Cierre Contable y Fiscal —{' '}
              {periodo === 13
                ? formatBalanceCutoffLabel(ejercicio, periodo, mesNombre)
                : `${mesNombre} ${ejercicio}`}
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
              Paquete integral de estados financieros dictaminados bajo NIF mexicanas, cédula fiscal Día 17 y papeles de trabajo para dirección y auditores.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="export"
              size="md"
              loading={busyAction === 'xlsx'}
              disabled={!activeCompany || Boolean(busyAction)}
              onClick={() => void handleOneClickExport('xlsx')}
              leftIcon={<FileSpreadsheet className="w-4 h-4" aria-hidden="true" />}
            >
              Descargar Libro Excel (.xlsx)
            </Button>
            <Button
              variant="export-outline"
              size="md"
              loading={busyAction === 'zip'}
              disabled={!activeCompany || Boolean(busyAction)}
              onClick={() => void handleOneClickExport('zip')}
              leftIcon={<FileArchive className="w-4 h-4" aria-hidden="true" />}
            >
              Carpeta de Cierre (.zip)
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={() => onOpenDeliverablesModal('DOSSIER')}
              leftIcon={<Printer className="w-4 h-4" aria-hidden="true" />}
            >
              Abrir Centro de Impresión / PDF
            </Button>
          </div>
        </div>
      </SectionCard>

      <div className={`grid grid-cols-1 md:grid-cols-2 ${isReadOnly ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-4`}>
        {!isReadOnly && (
          <KpiCard
            label="1 · Balanza de Comprobación"
            value={formatCurrency(totals.finalDeudor)}
            valueClassName="text-emerald-800"
            icon={<FileSpreadsheet className="w-4 h-4" aria-hidden="true" />}
            iconTone="blue"
            hint="Anexo 24 R.M.F. / NIF B-1"
            onClick={() => onOpenDeliverablesModal('BALANZA')}
            footer={
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-600 font-medium">Sumas Iguales</span>
                <span className="font-semibold text-blue-700">Vista previa →</span>
              </div>
            }
          />
        )}

        <KpiCard
          label="2 · Estado de Resultados"
          value={formatCurrency(incomeStatement.utilidadNeta)}
          valueClassName={isLoss ? 'text-red-700' : 'text-slate-900'}
          icon={<TrendingUp className="w-4 h-4" aria-hidden="true" />}
          iconTone="emerald"
          hint="NIF B-3 Integral con Análisis %"
          onClick={() => onOpenDeliverablesModal('RESULTADOS')}
          footer={
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600 font-medium">
                {isLoss ? 'Pérdida Neta' : 'Utilidad Neta'}
              </span>
              <span className="font-semibold text-blue-700">Vista previa →</span>
            </div>
          }
        />

        <KpiCard
          label="3 · Balance General"
          value={formatCurrency(balanceSheet.totalActivo)}
          icon={<Scale className="w-4 h-4" aria-hidden="true" />}
          iconTone="blue"
          hint="NIF B-6 Posición Financiera"
          onClick={() => onOpenDeliverablesModal('BALANCE')}
          footer={
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600 font-medium">Total Activo</span>
              <span className="font-semibold text-blue-700">Vista previa →</span>
            </div>
          }
        />

        <KpiCard
          label="4 · Cédula Fiscal Día 17"
          value={dia17Deadline}
          valueClassName="text-amber-800 text-base sm:text-lg"
          icon={<CalendarClock className="w-4 h-4" aria-hidden="true" />}
          iconTone="amber"
          hint="ISR Art. 14 / RESICO e IVA"
          onClick={() => onOpenDeliverablesModal('DIA17')}
          footer={
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600 font-medium">Vencimiento</span>
              <span className="font-semibold text-blue-700">Vista previa →</span>
            </div>
          }
        />
      </div>
    </div>
  );
}

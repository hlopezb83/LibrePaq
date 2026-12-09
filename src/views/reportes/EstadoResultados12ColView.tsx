import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react';
import { AlertBanner, Button, TableShell } from '../../components/ui';
import { useToast, type ToastContextType } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { exportEr12ColXlsx } from '../../lib/excel-er12-sheet';
import { downloadBlobFile, formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { DeliverableBrandingConfig } from '../../lib/deliverable-branding';
import {
  buildIncomeStatement12ColCsv,
  computeMonthlyIncomeStatement12Col,
  type IncomeStatement12ColAccountRow,
  type IncomeStatement12ColSummaryLine
} from '../../shared/engine/income-statement-12m.engine';
import type { Company } from '../../shared/types';
import { buildEr12SegmentSlug, hasSummary12Activity } from './estadoResultadosHelpers';

export interface EstadoResultados12ColViewProps {
  company: Company;
  ejercicio: number;
  selectedSegmentId?: string;
  segmentLabel?: string | null;
  branding?: Partial<DeliverableBrandingConfig> | null;
  onSelectAccount: (accountId: string) => void;
}

const NUM_CELL = 'py-1.5 px-2 text-right font-mono tabular-nums whitespace-nowrap text-[11px]';
const amtColor = (value: number, normal = 'text-slate-700'): string => (value < -0.005 ? 'text-red-700' : normal);
const NOOP_TOAST: Pick<ToastContextType, 'success' | 'error'> = {
  success: () => '',
  error: () => ''
};

/**
 * Vista matricial de Estado de Resultados 12 Columnas (Enero a Diciembre + Total Anual + % Ventas)
 * con columna de Cuenta fija a la izquierda y exportación CSV / Excel (.xlsx).
 */
export function EstadoResultados12ColView({
  company, ejercicio, selectedSegmentId, segmentLabel, branding, onSelectAccount
}: EstadoResultados12ColViewProps) {
  let toast: Pick<ToastContextType, 'success' | 'error'>;
  try {
    toast = useToast();
  } catch {
    // Fallback para renders SSR aislados sin ToastProvider; useToast() siempre invoca useContext primero.
    toast = NOOP_TOAST;
  }
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);

  const accountsQuery = useQuery({
    queryKey: ['accounts', company.id, ejercicio, 12],
    queryFn: () => apiClient.getAccounts(company.id, ejercicio, 12),
    enabled: Boolean(company.id)
  });

  const polizasQuery = useQuery({
    queryKey: ['polizas', company.id, ejercicio, 'ALL'],
    queryFn: () => apiClient.getPolizas(company.id, ejercicio, 'ALL'),
    enabled: Boolean(company.id)
  });

  const data12 = useMemo(() => {
    if (!accountsQuery.data || !polizasQuery.data) return null;
    return computeMonthlyIncomeStatement12Col(company, accountsQuery.data, polizasQuery.data, ejercicio, {
      businessSegmentId: selectedSegmentId || null
    });
  }, [company, accountsQuery.data, polizasQuery.data, ejercicio, selectedSegmentId]);

  const handleExportCsv = () => {
    if (!data12) return;
    try {
      const csv = buildIncomeStatement12ColCsv(data12, company, segmentLabel);
      const safeRfc = company.rfc.replace(/[^a-zA-Z0-9]/g, '');
      const slug = buildEr12SegmentSlug(segmentLabel);
      downloadBlobFile(`Estado_Resultados_12M_${safeRfc}_${ejercicio}${slug}.csv`, csv, 'text/csv;charset=utf-8;');
      toast.success('Estado de Resultados 12 Columnas exportado en CSV');
    } catch (err) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo exportar el CSV de 12 columnas.'));
    }
  };

  const handleExportXlsx = async () => {
    if (!data12) return;
    setIsExportingXlsx(true);
    try {
      const fileName = await exportEr12ColXlsx({ data: data12, company, branding, segmentLabel });
      toast.success(`Excel generado: ${fileName}`);
    } catch (err) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo exportar el archivo Excel (.xlsx).'));
    } finally {
      setIsExportingXlsx(false);
    }
  };

  if (accountsQuery.isError || polizasQuery.isError) {
    const err = accountsQuery.error ?? polizasQuery.error;
    return (
      <AlertBanner
        tone="danger"
        liveMode="alert"
        action={
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => {
              void accountsQuery.refetch();
              void polizasQuery.refetch();
            }}
          >
            Reintentar
          </Button>
        }
      >
        {toFriendlyErrorMessage(err, 'No se pudieron cargar las pólizas y cuentas anuales.')}
      </AlertBanner>
    );
  }

  if (accountsQuery.isLoading || polizasQuery.isLoading || !data12) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="p-8 rounded-xl border border-slate-200 bg-slate-50 text-slate-600 text-xs flex items-center justify-center gap-2"
      >
        <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
        <span>Calculando Estado de Resultados 12 Columnas (Ene–Dic {ejercicio})...</span>
      </div>
    );
  }

  const { totals } = data12;
  const showRif = data12.rifProductos.length > 0 || data12.rifGastos.length > 0 || hasSummary12Activity(totals.rifNeto);
  const showIsr = data12.isrEjercicio.length > 0 || hasSummary12Activity(totals.isr);
  const isLoss = totals.utilidadNeta.annualTotal < 0;

  const renderSectionHeader = (title: string) => (
    <tr className="bg-slate-50 border-y border-slate-200">
      <th scope="colgroup" className="sticky left-0 z-10 bg-slate-50 border-r border-slate-200 py-1.5 px-3 text-left text-xs font-bold uppercase tracking-wider text-slate-800">
        {title}
      </th>
      <td colSpan={14} className="bg-slate-50" />
    </tr>
  );

  const renderAccountRows = (rows: IncomeStatement12ColAccountRow[]) =>
    rows.length === 0 ? (
      <tr>
        <td className="sticky left-0 z-10 bg-white border-r border-slate-200 text-xs text-slate-600 italic px-3 py-1.5">
          Sin movimientos en el ejercicio.
        </td>
        <td colSpan={14} />
      </tr>
    ) : (
      rows.map((row) => (
        <tr key={row.id} className="hover:bg-blue-50/40 transition group">
          <td className="sticky left-0 z-10 bg-white group-hover:bg-blue-50/90 border-r border-slate-200 py-1.5 px-3 text-xs text-slate-800 min-w-[230px]">
            <button
              type="button"
              onClick={() => onSelectAccount(row.id)}
              title={`Ver auxiliar de ${row.code} — ${row.name}`}
              className="text-left cursor-pointer hover:underline"
            >
              <span className="font-mono mr-2 text-blue-800 underline decoration-dotted whitespace-nowrap">{row.code}</span>
              <span>{row.name}</span>
            </button>
          </td>
          {row.months.map((val, idx) => (
            <td key={idx} className={`${NUM_CELL} ${amtColor(val, 'text-slate-600')}`}>{formatCurrency(val)}</td>
          ))}
          <td className={`${NUM_CELL} font-semibold ${amtColor(row.annualTotal, 'text-slate-900')}`}>{formatCurrency(row.annualTotal)}</td>
          <td className={`${NUM_CELL} ${amtColor(row.pctOfSales, 'text-slate-600')}`}>{row.pctOfSales.toFixed(1)}%</td>
        </tr>
      ))
    );

  const renderSummaryRow = (label: string, summary: IncomeStatement12ColSummaryLine, highlight = false) => {
    const stickyBg = highlight ? 'bg-slate-100' : 'bg-slate-50';
    return (
      <tr className={`border-t border-slate-300 font-bold text-xs ${highlight ? 'bg-slate-100 text-slate-900' : 'bg-slate-50 text-slate-800'}`}>
        <th scope="row" className={`sticky left-0 z-10 ${stickyBg} border-r border-slate-200 py-2 px-3 text-left whitespace-nowrap`}>
          {label}
        </th>
        {summary.months.map((val, idx) => (
          <td key={idx} className={`${NUM_CELL} ${amtColor(val, highlight ? 'text-slate-900' : 'text-slate-700')}`}>{formatCurrency(val)}</td>
        ))}
        <td className={`${NUM_CELL} ${amtColor(summary.annualTotal, 'text-slate-900')}`}>{formatCurrency(summary.annualTotal)}</td>
        <td className={`${NUM_CELL} ${amtColor(summary.pctOfSales, 'text-emerald-800')}`}>{summary.pctOfSales.toFixed(1)}%</td>
      </tr>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 no-print">
        <p className="text-xs text-slate-600">
          Desglose mensual Ene–Dic {ejercicio} (excluye pólizas de cierre anual y periodo 13).
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="export" size="sm" leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />} onClick={handleExportCsv}>
            Exportar CSV
          </Button>
          <Button variant="primary" size="sm" loading={isExportingXlsx} leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />} onClick={() => void handleExportXlsx()}>
            Exportar Excel (.xlsx)
          </Button>
        </div>
      </div>

      <TableShell
        caption={`Estado de Resultados 12 Columnas Ene–Dic ${ejercicio} de ${company.name}`}
        stickyHeader
        tableClassName="min-w-[1320px] border border-slate-200 rounded-xl"
      >
        <thead>
          <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-700">
            <th scope="col" className="sticky left-0 z-20 bg-slate-100 border-r border-slate-200 py-2 px-3 text-left min-w-[230px]">Cuenta</th>
            {data12.monthLabels.map((mes) => (
              <th key={mes} scope="col" className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">{mes}</th>
            ))}
            <th scope="col" className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">Total</th>
            <th scope="col" className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">% Ventas</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {renderSectionHeader('(+) Ingresos Operativos (Ventas Netas)')}
          {renderAccountRows(data12.ingresos)}
          {renderSummaryRow('Total de Ingresos Netos', totals.ingresos)}

          {renderSectionHeader('(-) Costo de Ventas y Servicios')}
          {renderAccountRows(data12.costos)}
          {renderSummaryRow('Total Costo de Ventas', totals.costos)}
          {renderSummaryRow(totals.utilidadBruta.annualTotal < 0 ? '(=) Pérdida Bruta' : '(=) Utilidad Bruta', totals.utilidadBruta, true)}

          {renderSectionHeader('(-) Gastos Generales de Operación')}
          {renderAccountRows(data12.gastos)}
          {renderSummaryRow('Total de Gastos de Operación', totals.gastos)}
          {renderSummaryRow(totals.utilidadOperativa.annualTotal < 0 ? '(=) Pérdida de Operación' : '(=) Utilidad de Operación', totals.utilidadOperativa, true)}

          {showRif && (
            <>
              {renderSectionHeader('(+/-) Resultado Integral de Financiamiento (RIF: 702 − 701)')}
              {data12.rifProductos.length > 0 && renderAccountRows(data12.rifProductos)}
              {data12.rifGastos.length > 0 && renderAccountRows(data12.rifGastos)}
              {renderSummaryRow('(=) RIF Neto', totals.rifNeto)}
            </>
          )}

          {renderSummaryRow(totals.utilidadAntesImpuestos.annualTotal < 0 ? '(=) Pérdida antes de Impuestos (UAI)' : '(=) Utilidad antes de Impuestos (UAI)', totals.utilidadAntesImpuestos, true)}

          {showIsr && (
            <>
              {renderSectionHeader('(-) Provisión de Impuesto a la Utilidad (ISR NIF D-4)')}
              {renderAccountRows(data12.isrEjercicio)}
              {renderSummaryRow('Total ISR del Ejercicio', totals.isr)}
            </>
          )}
        </tbody>
      </TableShell>

      <div className="p-4 rounded-xl bg-[#0A1120] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="text-sm font-bold">{isLoss ? '(=) Pérdida Neta del Ejercicio' : '(=) Utilidad Neta del Ejercicio'} ({ejercicio})</div>
          <div className="text-xs text-slate-300">
            Ingresos Anuales: <strong className="font-mono tabular-nums text-cyan-300">{formatCurrency(totals.ingresos.annualTotal)}</strong> • Margen Neto Anual: <strong className={`font-mono tabular-nums ${isLoss ? 'text-red-300' : 'text-emerald-300'}`}>{totals.utilidadNeta.pctOfSales.toFixed(1)}%</strong>
          </div>
        </div>
        <div className={`text-xl font-bold font-mono tabular-nums whitespace-nowrap ${isLoss ? 'text-red-400' : 'text-emerald-400'}`}>
          {formatCurrency(totals.utilidadNeta.annualTotal)}
        </div>
      </div>
    </div>
  );
}

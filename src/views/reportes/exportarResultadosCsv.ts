import { downloadCsvFile } from '../../lib/formatters';
import type { FinancialStatementsResponse } from '../../shared/types';
import { incomeRows } from '../../shared/engine/deliverables-financial-statements';
import { buildEr12SegmentSlug } from './estadoResultadosHelpers';

export function exportarResultadosCsv(
  data: FinancialStatementsResponse, periodCode: string,
  prevMonthIncomeStatement?: FinancialStatementsResponse["incomeStatement"] | null,
  segmentLabel?: string | null
) {
  if (data.simulation) throw Error('Usa el CSV del laboratorio para una simulación.');
  const activeSegment = segmentLabel?.trim() || 'Consolidado';
  const rows = incomeRows({ reportsData: data, prevMonthIncomeStatement, period: data.periodo }, 'report')
    .map(({ cells: [label, ...rest] }) => [label, activeSegment, ...rest]);
  const segSlug = buildEr12SegmentSlug(segmentLabel);
  downloadCsvFile(
    `Estado_Resultados_${data.company.rfc}_${data.ejercicio}_${periodCode}${segSlug}.csv`,
    ['Rubro Contable', 'Segmento', 'Código', 'Nombre Cuenta', 'Del Mes MXN', '% Mes', 'Mes Ant. MXN', 'Var. MoM %', 'Acumulado YTD MXN', '% s/Ventas'],
    rows
  );
  return 'Estado de Resultados exportado en CSV';
}

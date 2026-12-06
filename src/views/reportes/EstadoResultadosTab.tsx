import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Loader2, TrendingUp } from 'lucide-react';
import { AlertBanner, Button, SectionCard, SegmentedControl, Select, StatusBadge, TableShell } from '../../components/ui';
import { toast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { ronda11Client } from '../../lib/clients/templates-segments.client';
import { DEFAULT_DELIVERABLE_CONFIG, loadDeliverableBranding, type DeliverableBrandingConfig } from '../../lib/clients/deliverables-branding.client';
import { getMomVarianceColorClass } from '../../components/deliverables/DeliverableResultadosDoc';
import { formatIncomePeriodLabel } from '../../shared/date-utils';
import type { AccountWithBalance, Company, FinancialStatementsResponse } from '../../shared/types';
import { EstadoResultados12ColView } from './EstadoResultados12ColView';
import { buildFallbackReportResponse, buildPrevAccMap, fmtPct, fmtVarPct, signedMes, signedYtd } from './estadoResultadosHelpers';
import { exportActiveReportCsv } from './reportesCsvExport';

interface EstadoResultadosTabProps {
  company: Company;
  ejercicio: number;
  periodo?: number;
  mesNombre: string;
  incomeStatement: FinancialStatementsResponse['incomeStatement'];
  onSelectAccount: (accountId: string) => void;
  branding?: Partial<DeliverableBrandingConfig> | null;
  onExportContextChange?: (ctx: {
    data: FinancialStatementsResponse | null;
    prevMonthIncomeStatement: FinancialStatementsResponse['incomeStatement'] | null;
    segmentLabel: string | null;
    viewMode?: '7COL' | '12COL';
    selectedSegmentId?: string;
  }) => void;
}

export function EstadoResultadosTab({
  company, ejercicio, periodo, mesNombre, incomeStatement, onSelectAccount, branding, onExportContextChange
}: EstadoResultadosTabProps) {
  const effectivePeriod = periodo ?? company.currentPeriod ?? 10;
  const { data: loadedBranding } = useQuery({
    queryKey: ['deliverable-branding', company.id, company.organizationId ?? null, ejercicio, effectivePeriod],
    queryFn: () => loadDeliverableBranding(company.id, { organizationId: company.organizationId, year: ejercicio, period: effectivePeriod }),
    enabled: Boolean(company.id) && !branding
  });
  const sig = { ...DEFAULT_DELIVERABLE_CONFIG, ...(loadedBranding ?? {}), ...(branding ?? {}) };
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  const [viewMode, setViewMode] = useState<'7COL' | '12COL'>('7COL');
  useEffect(() => {
    setSelectedSegmentId('');
  }, [company.id]);
  const periodLabel = formatIncomePeriodLabel(ejercicio, effectivePeriod, mesNombre);
  const prevTarget = effectivePeriod === 1
    ? { year: ejercicio - 1, period: 12 }
    : { year: ejercicio, period: Math.min(effectivePeriod - 1, 12) };

  const { data: segments = [] } = useQuery({
    queryKey: ['business-segments', company.id],
    queryFn: () => ronda11Client.listBusinessSegments(company.id),
    enabled: Boolean(company.id)
  });

  const {
    data: segmentReports,
    isLoading: isLoadingSegment,
    isError: isSegmentError,
    error: segmentError
  } = useQuery({
    queryKey: ['reports', company.id, ejercicio, effectivePeriod, selectedSegmentId],
    queryFn: () => ronda11Client.getSegmentFinancialStatements(company.id, ejercicio, effectivePeriod, selectedSegmentId),
    enabled: Boolean(company.id && selectedSegmentId)
  });

  const { data: prevMonthReports, isLoading: isLoadingPrevMonth } = useQuery({
    queryKey: ['reports', company.id, prevTarget.year, prevTarget.period, selectedSegmentId],
    queryFn: () =>
      selectedSegmentId
        ? ronda11Client.getSegmentFinancialStatements(company.id, prevTarget.year, prevTarget.period, selectedSegmentId)
        : apiClient.getReports(company.id, prevTarget.year, prevTarget.period),
    enabled: Boolean(company.id && prevTarget.year > 2000)
  });

  const isWaitingSegment = Boolean(selectedSegmentId && (isLoadingSegment || !segmentReports));
  const er = selectedSegmentId ? (segmentReports?.incomeStatement ?? incomeStatement) : incomeStatement;
  const prevEr = !isLoadingPrevMonth ? (prevMonthReports?.incomeStatement ?? null) : null;
  const p = er.periodTotals;
  const pm = prevEr?.periodTotals;
  const mesSales = p?.totalIngresos ?? 0;

  const utilidadOperativa = er.utilidadOperativa ?? er.utilidadBruta - er.totalGastos;
  const pUtilidadOperativa = p?.utilidadOperativa ?? (p ? p.utilidadBruta - p.totalGastos : 0);
  const pmUtilOp = pm?.utilidadOperativa ?? (pm ? pm.utilidadBruta - pm.totalGastos : 0);
  const rifProductos = er.rifProductos ?? [];
  const rifGastos = er.rifGastos ?? [];
  const rifNeto = er.rifNeto ?? 0;
  const pRifNeto = p?.rifNeto ?? 0;
  const pmRifNeto = pm?.rifNeto ?? 0;
  const uai = er.utilidadAntesImpuestos ?? utilidadOperativa + rifNeto;
  const pUai = p?.utilidadAntesImpuestos ?? pUtilidadOperativa + pRifNeto;
  const pmUai = pm?.utilidadAntesImpuestos ?? pmUtilOp + pmRifNeto;
  const totalIsr = er.totalIsr ?? 0;
  const pIsr = p?.totalIsr ?? 0;
  const pmIsr = pm?.totalIsr ?? 0;
  const isLoss = er.utilidadNeta < 0;

  const prevAccMap = buildPrevAccMap(prevEr);

  const numCellClass = 'py-1.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-[11px]';
  const getVarColor = (mesVal: number, prevMesVal: number, inverse = false) =>
    Math.abs(prevMesVal) < 0.01 ? 'text-slate-600' : getMomVarianceColorClass(mesVal, prevMesVal, effectivePeriod, inverse);

  const renderSectionHeader = (title: string) => (
    <tr className="bg-slate-50 border-y border-slate-200">
      <th colSpan={7} scope="colgroup" className="py-1.5 px-3 text-left text-xs font-bold uppercase tracking-wider text-slate-800">
        {title}
      </th>
    </tr>
  );

  const renderRows = (items: AccountWithBalance[], expected: 'ACREEDORA' | 'DEUDORA') =>
    items.length === 0 ? (
      <tr>
        <td colSpan={7} className="text-xs text-slate-600 italic px-3 py-1.5">
          Sin movimientos acumulados en este rubro.
        </td>
      </tr>
    ) : (
      items.map((acc) => {
        const ytdVal = signedYtd(acc, expected);
        const mesVal = signedMes(acc, expected);
        const prevAcc = prevAccMap.get(acc.code);
        const prevMesVal = prevAcc ? signedMes(prevAcc, expected) : 0;
        return (
          <tr key={acc.id} className="hover:bg-blue-50/40 transition">
            <td className={`py-1.5 pr-3 text-xs ${acc.level === 2 ? 'pl-3 font-bold text-slate-900' : 'pl-7 text-slate-700'}`}>
              <button
                type="button"
                onClick={() => onSelectAccount(acc.id)}
                title={`Ver auxiliar de ${acc.code} — ${acc.name}`}
                className="text-left cursor-pointer hover:underline"
              >
                <span className="font-mono mr-2 text-blue-800 underline decoration-dotted whitespace-nowrap">{acc.code}</span>
                {acc.name}
              </button>
            </td>
            <td className={`${numCellClass} ${mesVal < 0 ? 'text-red-700' : 'text-slate-600'}`}>{formatCurrency(mesVal)}</td>
            <td className={`${numCellClass} text-slate-600`}>{fmtPct(mesVal, mesSales)}</td>
            <td className={`${numCellClass} text-slate-700`}>{isLoadingPrevMonth ? '—' : formatCurrency(prevMesVal)}</td>
            <td
              className={`${numCellClass} ${getVarColor(mesVal, prevMesVal, expected === 'DEUDORA')}`}
              title={effectivePeriod === 13 ? 'No aplica variación mensual en Periodo 13 (Cierre)' : 'Variación Mensual (%)'}
            >
              {fmtVarPct(mesVal, prevMesVal, effectivePeriod, isLoadingPrevMonth)}
            </td>
            <td className={`${numCellClass} ${ytdVal < 0 ? 'text-red-700' : 'text-slate-900'}`}>{formatCurrency(ytdVal)}</td>
            <td className={`${numCellClass} text-slate-600`}>{fmtPct(ytdVal, er.totalIngresos)}</td>
          </tr>
        );
      })
    );

  const renderSubtotal = (label: string, mesVal: number, prevMesVal: number, ytdVal: number, highlight = false, inverse = false) => (
    <tr className={`border-t border-slate-300 font-bold text-xs ${highlight ? 'bg-slate-50 text-slate-900' : 'text-slate-800'}`}>
      <th scope="row" className="py-2 px-3 text-left">{label}</th>
      <td className={`${numCellClass} ${mesVal < 0 ? 'text-red-700' : 'text-slate-700'}`}>{formatCurrency(mesVal)}</td>
      <td className={`${numCellClass} text-slate-600`}>{fmtPct(mesVal, mesSales)}</td>
      <td className={`${numCellClass} text-slate-600`}>{isLoadingPrevMonth ? '—' : formatCurrency(prevMesVal)}</td>
      <td
        className={`${numCellClass} ${getVarColor(mesVal, prevMesVal, inverse)}`}
        title={effectivePeriod === 13 ? 'No aplica variación mensual en Periodo 13 (Cierre)' : 'Variación Mensual (%)'}
      >
        {fmtVarPct(mesVal, prevMesVal, effectivePeriod, isLoadingPrevMonth)}
      </td>
      <td className={`${numCellClass} ${ytdVal < 0 ? 'text-red-700' : 'text-slate-900'}`}>{formatCurrency(ytdVal)}</td>
      <td className={`${numCellClass} ${ytdVal < 0 ? 'text-red-700' : 'text-emerald-800'}`}>{fmtPct(ytdVal, er.totalIngresos)}</td>
    </tr>
  );

  const activeSeg = segments.find((s) => s.id === selectedSegmentId);
  const activeSegmentLabel = activeSeg ? `${activeSeg.code} — ${activeSeg.name}` : null;

  useEffect(() => {
    onExportContextChange?.({
      data: selectedSegmentId ? (segmentReports ?? null) : null,
      prevMonthIncomeStatement: prevEr,
      segmentLabel: activeSegmentLabel,
      viewMode,
      selectedSegmentId
    });
  }, [onExportContextChange, selectedSegmentId, segmentReports, prevEr, activeSegmentLabel, viewMode]);

  return (
    <SectionCard as="div" className={`p-3.5! sm:p-6! ${viewMode === '12COL' ? 'max-w-full' : 'max-w-5xl'} mx-auto`} bodyClassName="space-y-5">
      <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-xl font-extrabold text-slate-900 uppercase tracking-tight break-words">{company.name}</h2>
          <div className="text-xs font-mono text-slate-600 mt-0.5 break-words">
            RFC: <span className="font-semibold">{company.rfc}</span> • Régimen Fiscal: {company.regimenFiscal || '601 - General de Ley Personas Morales'}
          </div>
          <div className="text-sm font-bold text-blue-900 mt-1 uppercase tracking-wide flex flex-wrap items-center gap-2">
            <span>Estado de Resultados Integral (NIF B-3)</span>
            {er.isPreCloseP13 && viewMode === '7COL' && <StatusBadge tone="amber">Vista Pre-Cierre Anual</StatusBadge>}
            {activeSeg && <StatusBadge tone="blue">Segmento: {activeSeg.code} — {activeSeg.name}</StatusBadge>}
          </div>
          <div className="text-xs text-slate-600">
            {viewMode === '12COL' ? `Ejercicio ${ejercicio} (Ene–Dic)` : periodLabel} • Cifras expresadas en Pesos Mexicanos (MXN)
          </div>
        </div>
        <div className="flex flex-col items-start sm:items-end gap-2 shrink-0 no-print w-full sm:w-auto">
          <div className="flex flex-wrap items-center gap-2">
            <TrendingUp className="w-6 h-6 text-blue-700 hidden sm:block" aria-hidden="true" />
            <SegmentedControl
              size="sm"
              ariaLabel="Formato de Estado de Resultados"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { id: '7COL', label: '7 Col (Mes vs Ant.)' },
                { id: '12COL', label: '12 Col (Ene–Dic)' }
              ]}
            />
          </div>
          {segments.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:justify-end">
              <div className="w-full sm:w-56">
                <Select size="sm" aria-label="Filtrar por segmento de negocio" value={selectedSegmentId} onChange={(e) => setSelectedSegmentId(e.target.value)}>
                  <option value="">Todos los segmentos (Consolidado)</option>
                  {segments.map((seg) => (
                    <option key={seg.id} value={seg.id}>{seg.code} — {seg.name}{!seg.isActive ? ' (Inactivo)' : ''}</option>
                  ))}
                </Select>
              </div>
              {viewMode === '7COL' && (
                <Button
                  variant="export"
                  size="sm"
                  disabled={isWaitingSegment || (Boolean(selectedSegmentId) && isSegmentError)}
                  title={isWaitingSegment ? 'Cargando Estado de Resultados del segmento...' : Boolean(selectedSegmentId) && isSegmentError ? 'Corrige o cambia el segmento con error antes de exportar' : undefined}
                  leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
                  onClick={() => {
                    const exportData = segmentReports ?? buildFallbackReportResponse(company, ejercicio, effectivePeriod, er);
                    const msg = exportActiveReportCsv({
                      activeTab: 'RESULTADOS', data: exportData, prevMonthIncomeStatement: prevEr,
                      segmentLabel: activeSeg ? `${activeSeg.code} — ${activeSeg.name}` : null
                    });
                    toast.success(msg);
                  }}
                >
                  CSV
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {viewMode === '12COL' ? (
        <EstadoResultados12ColView company={company} ejercicio={ejercicio} selectedSegmentId={selectedSegmentId} segmentLabel={activeSegmentLabel} branding={sig} onSelectAccount={onSelectAccount} />
      ) : selectedSegmentId && isSegmentError ? (
        <AlertBanner tone="danger" liveMode="alert">
          {toFriendlyErrorMessage(segmentError, 'No se pudo cargar el Estado de Resultados del segmento.')}
        </AlertBanner>
      ) : isWaitingSegment ? (
        <div role="status" aria-live="polite" aria-busy="true" className="p-8 rounded-xl border border-slate-200 bg-slate-50 text-slate-600 text-xs flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" aria-hidden="true" />
          <span>Cargando Estado de Resultados del segmento seleccionado...</span>
        </div>
      ) : (
      <div className="space-y-4">
        <TableShell
          caption={`Estado de Resultados Integral NIF B-3 de ${company.name} — ${periodLabel}`}
          tableClassName="min-w-[700px] border border-slate-200 rounded-xl overflow-hidden"
        >
          <thead>
            <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-700">
              <th scope="col" className="py-2 px-3 text-left">Rubro Contable / Concepto</th>
              <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">Del Mes</th>
              <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">% Mes</th>
              <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">Mes Ant.</th>
              <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap" title="Variación Mensual (%)">Var. %</th>
              <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">Acum. Ejerc.</th>
              <th scope="col" className="py-2 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">% Acum.</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {renderSectionHeader('(+) Ingresos Operativos (Ventas Netas)')}
            {renderRows(er.ingresos, 'ACREEDORA')}
            {renderSubtotal('Total de Ingresos Netos', p?.totalIngresos ?? 0, pm?.totalIngresos ?? 0, er.totalIngresos)}

            {renderSectionHeader('(-) Costo de Ventas y Servicios')}
            {renderRows(er.costos, 'DEUDORA')}
            {renderSubtotal(er.utilidadBruta < 0 ? '(=) Pérdida Bruta' : '(=) Utilidad Bruta', p?.utilidadBruta ?? 0, pm?.utilidadBruta ?? 0, er.utilidadBruta, true)}

            {renderSectionHeader('(-) Gastos Generales de Operación y Administración')}
            {renderRows(er.gastos, 'DEUDORA')}
            {renderSubtotal('Total de Gastos de Operación', p?.totalGastos ?? 0, pm?.totalGastos ?? 0, er.totalGastos, false, true)}
            {renderSubtotal(utilidadOperativa < 0 ? '(=) Pérdida de Operación' : '(=) Utilidad de Operación', pUtilidadOperativa, pmUtilOp, utilidadOperativa, true)}

            {(rifProductos.length > 0 || rifGastos.length > 0 || Math.abs(rifNeto) >= 0.01 || Math.abs(pRifNeto) >= 0.01) && (
              <>
                {renderSectionHeader('(+/-) Resultado Integral de Financiamiento (RIF: 702 − 701)')}
                {rifProductos.length > 0 && renderRows(rifProductos, 'ACREEDORA')}
                {rifGastos.length > 0 && renderRows(rifGastos, 'DEUDORA')}
                {renderSubtotal('(=) Resultado Integral de Financiamiento (RIF Neto)', pRifNeto, pmRifNeto, rifNeto)}
              </>
            )}

            {renderSubtotal(uai < 0 ? '(=) Pérdida antes de Impuestos (UAI)' : '(=) Utilidad antes de Impuestos (UAI)', pUai, pmUai, uai, true)}

            {((er.isrEjercicio && er.isrEjercicio.length > 0) || Math.abs(totalIsr) >= 0.01) && (
              <>
                {renderSectionHeader('(-) Provisión de Impuesto a la Utilidad (ISR Ejercicio - NIF D-4)')}
                {renderRows(er.isrEjercicio ?? [], 'DEUDORA')}
                {renderSubtotal('Total ISR del Ejercicio', pIsr, pmIsr, totalIsr, false, true)}
              </>
            )}
          </tbody>
        </TableShell>

        <div className="p-4 rounded-xl bg-[#0A1120] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold">{isLoss ? '(=) Pérdida Neta del Ejercicio' : '(=) Utilidad Neta del Ejercicio'}</div>
            <div className="text-xs text-slate-300">
              Del Mes: <strong className="font-mono tabular-nums text-cyan-300">{formatCurrency(p?.utilidadNeta ?? 0)}</strong> ({fmtPct(p?.utilidadNeta ?? 0, mesSales)}) • Mes Ant.: <strong className="font-mono tabular-nums text-slate-200">{isLoadingPrevMonth ? '—' : formatCurrency(pm?.utilidadNeta ?? 0)}</strong> (<span title="Variación Mensual %">{fmtVarPct(p?.utilidadNeta ?? 0, pm?.utilidadNeta ?? 0, effectivePeriod, isLoadingPrevMonth)}</span>) • Margen Acum.: <strong className={`${isLoss ? 'text-red-300' : 'text-emerald-300'} font-mono tabular-nums`}>{fmtPct(er.utilidadNeta, er.totalIngresos)}</strong>
            </div>
          </div>
          <div className={`text-xl font-bold font-mono tabular-nums whitespace-nowrap ${isLoss ? 'text-red-400' : 'text-emerald-400'}`}>{formatCurrency(er.utilidadNeta)}</div>
        </div>
      </div>
      )}

      <div className="pt-10 mt-6 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-8 text-center text-xs text-slate-600 print-signatures">
        {[
          { name: sig.preparerName, role: 'Elaboró' },
          { name: sig.auditorName, role: `Revisó (${sig.auditorCedula})` },
          { name: sig.legalRepName || company.name, role: `Autorizó (${sig.legalRepTitle})` }
        ].map((item) => (
          <div key={item.role} className="pt-8 border-t border-slate-400 max-w-xs mx-auto w-full">
            <div className="font-bold text-slate-900">{item.name}</div>
            <div className="text-[11px] text-slate-600 mt-0.5">{item.role}</div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

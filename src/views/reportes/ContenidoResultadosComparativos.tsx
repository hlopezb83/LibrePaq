import { Download, Loader2, TrendingUp } from 'lucide-react';
import { AlertBanner, Button, SectionCard, SegmentedControl, Select, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { EstadoResultados12ColView } from './EstadoResultados12ColView';
import { buildFallbackReportResponse, fmtPct, fmtVarPct } from './estadoResultadosHelpers';
import { exportActiveReportCsv } from './reportesCsvExport';
import type { useResultadosComparativos } from './EstadoResultadosTab';
import { TablaResultadosComparativos } from './TablaResultadosComparativos';

export function ContenidoResultadosComparativos(estado: ReturnType<typeof useResultadosComparativos>) {
  const {
    company, ejercicio, onSelectAccount, toast, effectivePeriod, sig, selectedSegmentId,
    setSelectedSegmentId, viewMode, setViewMode, periodLabel, segments, segmentReports,
    isSegmentError, segmentError, isLoadingPrevMonth, isWaitingSegment, er, prevEr, p, pm,
    mesSales, isLoss, activeSeg, activeSegmentLabel
  } = estado;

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
        <TablaResultadosComparativos estado={estado} />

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

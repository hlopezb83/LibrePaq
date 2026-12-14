import { Scale } from 'lucide-react';
import { AlertBanner, KpiCard, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { ReportSegmentFilterBar } from './ReportSegmentFilterBar';
import type { useBalanceGeneral } from './BalanceGeneralTab';
import { PasivoYCapital } from './PasivoYCapital';

export function ContenidoBalanceGeneral(estado: ReturnType<typeof useBalanceGeneral>) {
  const {
    company, selectedSegmentId, setSelectedSegmentId, segments, isLoadingSegment,
    isSegmentError, segmentError, sig, bs, activeSeg, cutoffLabel, totalCapital, isBalanced,
    nif, actCirc, actNoCirc, renderRows, renderSubtotal, fmtPct
  } = estado;

  return (
    <div className="space-y-4">
      <SectionCard as="div" className="p-3.5! sm:p-6! border-b-2! border-b-slate-900!">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-extrabold text-slate-900 uppercase tracking-tight break-words">{company.name}</h2>
            <div className="text-xs font-mono text-slate-600 mt-0.5 break-words">
              RFC: <span className="font-semibold">{company.rfc}</span> • Régimen Fiscal:{' '}
              {company.regimenFiscal || '601 - General de Ley Personas Morales'}
            </div>
            <div className="text-sm font-bold text-blue-900 mt-1 uppercase tracking-wide flex flex-wrap items-center gap-2">
              <span>Estado de Situación Financiera / Balance General (NIF B-6)</span>
              {activeSeg && <StatusBadge tone="blue">Segmento: {activeSeg.code} — {activeSeg.name}</StatusBadge>}
            </div>
            <div className="text-xs text-slate-600">{cutoffLabel} • Cifras expresadas en Pesos Mexicanos (MXN)</div>
          </div>
          <div className="text-right hidden sm:block shrink-0">
            <Scale className="w-8 h-8 text-blue-700 ml-auto" aria-hidden="true" />
          </div>
        </div>
        <ReportSegmentFilterBar
          id="balance-segment-filter"
          segments={segments}
          selectedSegmentId={selectedSegmentId}
          onSelectSegment={setSelectedSegmentId}
          isLoading={Boolean(selectedSegmentId) && isLoadingSegment}
          isError={Boolean(selectedSegmentId) && isSegmentError}
          errorMessage={
            isSegmentError
              ? toFriendlyErrorMessage(segmentError, 'No se pudo cargar el Balance General del segmento.')
              : null
          }
          className="mt-3 pt-3 border-t border-slate-200"
        />
      </SectionCard>

      <AlertBanner
        tone={isBalanced ? 'success' : 'warning'}
        icon={<Scale className="w-4 h-4" aria-hidden="true" />}
        action={
          <StatusBadge tone={isBalanced ? 'emerald' : 'amber'}>
            {isBalanced ? 'NIF B-6 Verificado ✔' : 'Diferencia en Ecuación ⚠'}
          </StatusBadge>
        }
      >
        <span className="font-semibold">
          {isBalanced ? 'Ecuación Contable Cuadrada' : 'Ecuación Contable con Diferencia'}: Total Activo (
          <strong className="font-mono tabular-nums">{formatCurrency(bs.totalActivo)}</strong>) {isBalanced ? '=' : '≠'}{' '}
          Pasivo + Capital Contable (
          <strong className="font-mono tabular-nums">{formatCurrency(bs.totalPasivoMasCapital)}</strong>)
        </span>
      </AlertBanner>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <KpiCard label="Total Activo" value={formatCurrency(bs.totalActivo)} valueClassName="text-blue-800" hint="100% Base Vertical" />
        <KpiCard label="Total Pasivo" value={formatCurrency(bs.totalPasivo)} hint={`${fmtPct(bs.totalPasivo, bs.totalActivo)} del Activo`} />
        <KpiCard label="Capital Contable" value={formatCurrency(totalCapital)} valueClassName={totalCapital < 0 ? 'text-red-700' : 'text-emerald-800'} hint={`${fmtPct(totalCapital, bs.totalActivo)} del Activo`} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
        <SectionCard as="div" bodyClassName="h-full flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-900 bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl">
              <span>100 — Activo (Recursos y Derechos)</span>
              <span className="font-mono text-[11px] text-slate-600">Saldo | % Activo</span>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Activo Circulante (Corto Plazo)</div>
              <div className="divide-y divide-slate-100">
                {actCirc.length === 0 ? <p className="text-xs text-slate-600 italic py-2 px-2">Sin movimientos en Activo Circulante.</p> : renderRows(actCirc, 'DEUDORA')}
              </div>
              {nif && renderSubtotal('Total Activo Circulante', nif.totalActivoCirculante)}
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Activo No Circulante (Fijo e Intangible)</div>
              <div className="divide-y divide-slate-100">
                {actNoCirc.length === 0 ? <p className="text-xs text-slate-600 italic py-2 px-2">Sin movimientos en Activo No Circulante.</p> : renderRows(actNoCirc, 'DEUDORA')}
              </div>
              {nif && renderSubtotal('Total Activo No Circulante', nif.totalActivoNoCirculante)}
            </div>
          </div>

          <div className="pt-3 border-t-2 border-slate-900 flex justify-between items-center text-sm font-bold text-slate-900">
            <span>TOTAL ACTIVO</span>
            <span className="flex items-center gap-3 font-mono tabular-nums text-base text-blue-800 shrink-0">
              <span>{formatCurrency(bs.totalActivo)}</span>
              <span className="w-12 text-right text-xs text-slate-600">{fmtPct(bs.totalActivo, bs.totalActivo)}</span>
            </span>
          </div>
        </SectionCard>

        <PasivoYCapital estado={estado} />
      </div>

      <SectionCard as="div" className="p-6! print-signatures" bodyClassName="grid grid-cols-1 sm:grid-cols-3 gap-8 text-center text-xs text-slate-600">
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
      </SectionCard>
    </div>
  );
}

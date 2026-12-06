import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Scale } from 'lucide-react';
import { AlertBanner, KpiCard, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { ronda11Client } from '../../lib/clients/templates-segments.client';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  loadDeliverableBranding,
  type DeliverableBrandingConfig
} from '../../lib/clients/deliverables-branding.client';
import { formatBalanceCutoffLabel } from '../../shared/date-utils';
import type { AccountWithBalance, Company, FinancialStatementsResponse } from '../../shared/types';
import { ReportSegmentFilterBar } from './ReportSegmentFilterBar';

interface BalanceGeneralTabProps {
  company: Company;
  ejercicio: number;
  periodo?: number;
  mesNombre: string;
  balanceSheet: FinancialStatementsResponse['balanceSheet'];
  onSelectAccount: (accountId: string) => void;
  onViewIncomeStatement?: () => void;
  branding?: Partial<DeliverableBrandingConfig> | null;
}

const fmtPct = (amount: number, base: number) =>
  !base || Math.abs(base) < 0.01 ? '0.0%' : `${((amount / base) * 100).toFixed(1)}%`;

export function BalanceGeneralTab({
  company, ejercicio, periodo, mesNombre, balanceSheet, onSelectAccount, onViewIncomeStatement, branding
}: BalanceGeneralTabProps) {
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  useEffect(() => {
    setSelectedSegmentId('');
  }, [company.id]);

  const effectivePeriod = periodo ?? company.currentPeriod ?? 10;

  const { data: loadedBranding } = useQuery({
    queryKey: ['deliverable-branding', company.id, company.organizationId ?? null, ejercicio, effectivePeriod],
    queryFn: () => loadDeliverableBranding(company.id, { organizationId: company.organizationId, year: ejercicio, period: effectivePeriod }),
    enabled: Boolean(company.id) && !branding
  });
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

  const sig = { ...DEFAULT_DELIVERABLE_CONFIG, ...(loadedBranding ?? {}), ...(branding ?? {}) };
  const bs = selectedSegmentId && segmentReports ? segmentReports.balanceSheet : balanceSheet;
  const activeSeg = segments.find((s) => s.id === selectedSegmentId);
  const cutoffLabel = formatBalanceCutoffLabel(ejercicio, effectivePeriod, mesNombre);
  const isLoss = bs.utilidadEjercicio < 0;
  const totalCapital = bs.totalPasivoMasCapital - bs.totalPasivo;
  const isBalanced = bs.isBalanced ?? Math.abs(bs.totalActivo - bs.totalPasivoMasCapital) < 0.05;

  const nif = bs.nifB6;
  const actCirc = nif?.activoCirculante ?? bs.activos;
  const actNoCirc = nif?.activoNoCirculante ?? [];
  const pasCp = nif?.pasivoCortoPlazo ?? bs.pasivos;
  const pasLp = nif?.pasivoLargoPlazo ?? [];
  const capContrib = nif?.capitalContribuido ?? bs.capital;
  const capGanado = nif?.capitalGanado ?? [];
  const hasPrior305InCapGanado = capGanado.some((a) => a.code.startsWith('305-'));

  const renderRows = (items: AccountWithBalance[], expectedNature: 'DEUDORA' | 'ACREEDORA', markPending305 = false) =>
    items.map((acc) => {
      const displayBal = acc.nature !== expectedNature ? -acc.finalBalance : acc.finalBalance;
      const displayName =
        markPending305 && acc.code.startsWith('305-')
          ? `${acc.name} (Pendiente traspaso de Asamblea — ejercicio anterior)`
          : acc.name;
      return (
        <button
          key={acc.id}
          type="button"
          onClick={() => onSelectAccount(acc.id)}
          title={`Ver auxiliar de ${acc.code} — ${displayName}`}
          className={`w-full py-1.5 flex justify-between gap-2 text-left text-xs hover:bg-blue-50/40 transition cursor-pointer ${
            acc.level === 2 ? 'font-bold text-slate-900 bg-slate-50/80 px-2 rounded' : 'pl-5 pr-2 text-slate-700'
          }`}
        >
          <span className="min-w-0 break-words">
            <span className="font-mono mr-2 text-blue-800 underline decoration-dotted whitespace-nowrap">{acc.code}</span>
            {displayName}
          </span>
          <span className={`flex items-center gap-3 font-mono tabular-nums shrink-0 ${displayBal < 0 ? 'text-red-700' : ''}`}>
            <span>{formatCurrency(displayBal)}</span>
            <span className="w-12 text-right text-[11px] text-slate-600">{fmtPct(displayBal, bs.totalActivo)}</span>
          </span>
        </button>
      );
    });

  const renderSubtotal = (label: string, amount: number) => (
    <div className="pt-1.5 pb-1 border-t border-slate-200 flex justify-between gap-2 text-xs font-bold text-slate-800 px-2 bg-slate-50/70 rounded min-w-0">
      <span className="min-w-0 break-words">{label}</span>
      <span className="flex items-center gap-3 font-mono tabular-nums shrink-0">
        <span className={amount < 0 ? 'text-red-700' : ''}>{formatCurrency(amount)}</span>
        <span className="w-12 text-right text-[11px] text-slate-600">{fmtPct(amount, bs.totalActivo)}</span>
      </span>
    </div>
  );

  const resultLabel = hasPrior305InCapGanado
    ? `Resultado (${isLoss ? 'Pérdida' : 'Utilidad'}) del Ejercicio en Curso (NIF B-3)`
    : `305-01-001 Resultado (${isLoss ? 'Pérdida' : 'Utilidad'}) del Ejercicio Actual`;
  const resultRowInner = (
    <>
      <span className={onViewIncomeStatement ? 'underline decoration-dotted underline-offset-2' : undefined}>{resultLabel}</span>
      <span className="flex items-center gap-3 font-mono tabular-nums shrink-0">
        <span>{formatCurrency(bs.utilidadEjercicio)}</span>
        <span className={`w-12 text-right text-[11px] ${isLoss ? 'text-red-700' : 'text-emerald-700'}`}>
          {fmtPct(bs.utilidadEjercicio, bs.totalActivo)}
        </span>
      </span>
    </>
  );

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

        <SectionCard as="div" bodyClassName="h-full flex flex-col justify-between space-y-5">
          <div className="space-y-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-900 bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl">
                <span>200 — Pasivo (Obligaciones)</span>
                <span className="font-mono text-[11px] text-slate-600">Saldo | % Activo</span>
              </div>
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Pasivo a Corto Plazo</div>
                <div className="divide-y divide-slate-100">
                  {pasCp.length === 0 ? <p className="text-xs text-slate-600 italic py-2 px-2">Sin cuentas de pasivo a corto plazo.</p> : renderRows(pasCp, 'ACREEDORA')}
                </div>
                {nif && renderSubtotal('Total Pasivo a Corto Plazo', nif.totalPasivoCortoPlazo)}
              </div>
              {(pasLp.length > 0 || (nif && Math.abs(nif.totalPasivoLargoPlazo) >= 0.01)) && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Pasivo a Largo Plazo</div>
                  <div className="divide-y divide-slate-100">{renderRows(pasLp, 'ACREEDORA')}</div>
                  {nif && renderSubtotal('Total Pasivo a Largo Plazo', nif.totalPasivoLargoPlazo)}
                </div>
              )}
              {renderSubtotal('Total Pasivo', bs.totalPasivo)}
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-900 bg-slate-100 border border-slate-200 px-3 py-2 rounded-xl">
                <span>300 — Capital Contable (Patrimonio)</span>
                <span className="font-mono text-[11px] text-slate-600">Saldo | % Activo</span>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Capital Contribuido</div>
                <div className="divide-y divide-slate-100">
                  {capContrib.length === 0 ? <p className="text-xs text-slate-600 italic py-2 px-2">Sin movimientos en Capital Contribuido.</p> : renderRows(capContrib, 'ACREEDORA')}
                </div>
                {nif && renderSubtotal('Total Capital Contribuido', nif.totalCapitalContribuido)}
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-blue-900 px-2">Capital Ganado</div>
                <div className="divide-y divide-slate-100">
                  {renderRows(capGanado, 'ACREEDORA', true)}
                  {onViewIncomeStatement ? (
                    <button
                      type="button"
                      onClick={onViewIncomeStatement}
                      title="Abrir Estado de Resultados (NIF B-3) para auditar el origen del resultado"
                      className={`w-full py-2 pl-5 pr-2 flex justify-between gap-2 text-left text-xs font-bold rounded transition cursor-pointer hover:ring-1 hover:ring-blue-400 ${
                        isLoss ? 'text-red-800 bg-red-50/70' : 'text-emerald-800 bg-emerald-50/60'
                      }`}
                    >
                      {resultRowInner}
                    </button>
                  ) : (
                    <div
                      className={`py-2 pl-5 pr-2 flex justify-between gap-2 text-xs font-bold rounded ${
                        isLoss ? 'text-red-800 bg-red-50/70' : 'text-emerald-800 bg-emerald-50/60'
                      }`}
                    >
                      {resultRowInner}
                    </div>
                  )}
                </div>
                {nif && renderSubtotal('Total Capital Ganado', nif.totalCapitalGanado)}
              </div>

              {renderSubtotal('Total Capital Contable', totalCapital)}
            </div>
          </div>

          <div className="pt-3 border-t-2 border-slate-900 flex justify-between items-center text-sm font-bold text-slate-900">
            <span>TOTAL PASIVO + CAPITAL</span>
            <span className="flex items-center gap-3 font-mono tabular-nums text-base text-blue-800 shrink-0">
              <span>{formatCurrency(bs.totalPasivoMasCapital)}</span>
              <span className="w-12 text-right text-xs text-slate-600">{fmtPct(bs.totalPasivoMasCapital, bs.totalActivo)}</span>
            </span>
          </div>
        </SectionCard>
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

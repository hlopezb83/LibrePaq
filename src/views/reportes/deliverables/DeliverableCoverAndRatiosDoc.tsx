import { sumCashAndBanks101To103 } from '../../../lib/excel-deliverable-sheets';
import { formatCurrency } from '../../../lib/formatters';
import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import { computeExecutiveFinancialRatios } from '../../../shared/engine/financial-ratios.engine';
import type { Company, FinancialStatementsResponse, FiscalWorkpaperResponse } from '../../../shared/types';
import { KpiCard, TableShell } from '../../../components/ui';
import { DeliverableSignaturesBlock } from './DeliverableSignaturesBlock';

interface DeliverableCoverAndRatiosDocProps {
  company: Company;
  year: number;
  period: number;
  mesNombre: string;
  firmName: string;
  preparerName?: string;
  logoDataUrl?: string;
  accountantNotes?: string;
  issuanceCity?: string;
  issuanceDate: string;
  reportsData: FinancialStatementsResponse;
  fiscalData?: FiscalWorkpaperResponse | null;
  auditorName: string;
  auditorCedula: string;
  legalRepName: string;
  legalRepTitle: string;
  selectedSegmentLabel?: string | null;
}

const fmtRatio = (val: number | null, suffix: string) =>
  val === null ? 'S/D' : `${val.toFixed(suffix === '%' ? 1 : 2)}${suffix}`;

export function DeliverableCoverAndRatiosDoc({
  company, year, period, mesNombre, firmName, preparerName, logoDataUrl,
  accountantNotes, issuanceCity, issuanceDate, reportsData, fiscalData,
  auditorName, auditorCedula, legalRepName, legalRepTitle, selectedSegmentLabel
}: DeliverableCoverAndRatiosDocProps) {
  const ratios = computeExecutiveFinancialRatios(reportsData);
  const cutoff = formatBalanceCutoffLabel(year, period, mesNombre);
  const er = reportsData.incomeStatement;
  const bs = reportsData.balanceSheet;
  const p = er.periodTotals;
  const saldoEfectivoBancos = sumCashAndBanks101To103(reportsData.trialBalance);
  const gastosMes = (p?.totalCostos ?? 0) + (p?.totalGastos ?? 0);
  const gastosAcum = er.totalCostos + er.totalGastos;

  const kpiCards = [
    { label: 'Ventas del Mes', val: formatCurrency(p?.totalIngresos ?? 0), tone: 'text-blue-900' },
    { label: 'Ingresos Netos (Acum. Ejerc.)', val: formatCurrency(er.totalIngresos), tone: 'text-slate-900' },
    { label: 'Costos y Gastos (Mes)', val: formatCurrency(gastosMes), tone: 'text-slate-800' },
    { label: 'Costos y Gastos (Acum.)', val: formatCurrency(gastosAcum), tone: 'text-slate-700' },
    { label: er.utilidadNeta < 0 ? 'Pérdida Neta (Acum. Ejerc.)' : 'Utilidad Neta (Acum. Ejerc.)', val: formatCurrency(er.utilidadNeta), tone: er.utilidadNeta < 0 ? 'text-red-700' : 'text-emerald-800' },
    { label: 'Efectivo y Bancos (101–103)', val: formatCurrency(saldoEfectivoBancos), tone: 'text-emerald-800' },
    { label: 'Total Activo (NIF B-6)', val: formatCurrency(bs.totalActivo), tone: 'text-blue-900' },
    { label: 'Obligación SAT Día 17', val: fiscalData ? formatCurrency(fiscalData.resumenLineaCapturaSat.totalEstimadoDia17) : 'No disponible', tone: 'text-amber-800' }
  ];

  const chartItems = [
    { label: 'Ingresos Acum.', value: Math.max(0, er.totalIngresos), color: '#1d4ed8' },
    { label: 'Costos + Gastos', value: Math.max(0, gastosAcum), color: '#64748b' },
    { label: er.utilidadNeta < 0 ? 'Pérdida Neta' : 'Utilidad Neta', value: er.utilidadNeta, color: er.utilidadNeta < 0 ? '#b91c1c' : '#047857' }
  ];
  const chartMax = Math.max(1, ...chartItems.map((i) => Math.abs(i.value)));
  const dia17 = fiscalData?.resumenLineaCapturaSat;

  const ratioRows = [
    { name: 'Razón de Liquidez (Circulante)', formula: 'Activo Circulante / Pasivo Corto Plazo', value: fmtRatio(ratios.razonCirculante, 'x'), note: 'Capacidad de pago inmediato' },
    { name: 'Prueba Ácida', formula: '(Activo Circulante − Inventarios) / Pasivo CP', value: fmtRatio(ratios.pruebaAcida, 'x'), note: 'Liquidez sin depender de inventario' },
    { name: 'Capital de Trabajo Neto', formula: 'Activo Circulante − Pasivo Corto Plazo', value: formatCurrency(ratios.capitalTrabajoNeto), note: 'Colchón operativo de corto plazo' },
    { name: 'Nivel de Endeudamiento', formula: 'Pasivo Total / Activo Total', value: fmtRatio(ratios.endeudamientoPct, '%'), note: 'Proporción financiada por terceros' },
    { name: 'Apalancamiento Financiero', formula: 'Pasivo Total / Capital Contable', value: fmtRatio(ratios.apalancamiento, 'x'), note: 'Relación deuda vs patrimonio' },
    { name: 'Margen Bruto (NIF B-3)', formula: 'Utilidad Bruta / Ventas Netas', value: fmtRatio(ratios.margenBrutoPct, '%'), note: 'Rentabilidad directa tras costo' },
    { name: 'Margen Operativo (NIF B-3)', formula: 'Utilidad de Operación / Ventas Netas', value: fmtRatio(ratios.margenOperativoPct, '%'), note: 'Eficiencia operativa antes de RIF/ISR' },
    { name: 'Margen Neto (NIF B-3)', formula: 'Utilidad Neta / Ventas Netas', value: fmtRatio(ratios.margenNetoPct, '%'), note: 'Rendimiento final para socios' },
    { name: 'Rendimiento s/Capital (ROE)', formula: 'Utilidad Neta / Capital Contable', value: fmtRatio(ratios.roePct, '%'), note: 'Retorno patrimonial acumulado' }
  ];

  return (
    <article className="max-w-5xl mx-auto bg-white rounded-xl shadow-xs border border-slate-300 p-3.5 sm:p-6 space-y-5 print-page-break mb-8">
      <div className="border-b-2 border-slate-900 pb-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          {logoDataUrl && (
            <img src={logoDataUrl} alt={`Logo ${firmName}`} width={180} height={56} className="max-h-14 w-auto object-contain rounded shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-widest text-slate-600 break-words">{firmName}</div>
            <h2 className="text-2xl font-extrabold text-slate-900 uppercase tracking-tight mt-0.5 break-words">{company.name}</h2>
            <div className="text-xs font-mono text-slate-600 mt-0.5 break-words">
              RFC: <span className="font-bold text-slate-900">{company.rfc}</span> • {company.regimenFiscal} • CP {company.codigoPostal}
            </div>
            <div className="text-xs font-bold text-slate-800 mt-1.5 uppercase">
              Informe Ejecutivo a Socios, Razones Financieras y Notas Contables
            </div>
            <div className="text-[11px] text-slate-600">
              {cutoff} • Cifras en Pesos Mexicanos (MXN)
              {selectedSegmentLabel && <> • <strong className="text-blue-900">Segmento: {selectedSegmentLabel}</strong></>}
            </div>
          </div>
        </div>
        <div className="text-right text-[11px] text-slate-600 font-mono tabular-nums shrink-0 whitespace-nowrap">
          <div>Folio: DOSSIER-{year}-{String(period).padStart(2, '0')}</div>
          <div>{issuanceCity ? `${issuanceCity}, ` : ''}{issuanceDate}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {kpiCards.map((c) => (
          <KpiCard
            key={c.label}
            label={c.label}
            value={c.val}
            valueClassName={`text-base ${c.tone}`}
            className="bg-slate-50/70! p-3! sm:p-3.5!"
          />
        ))}
      </div>

      {dia17 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 space-y-1.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
            <div><span className="font-sans text-slate-600 block">ISR Provisional</span><strong className="text-slate-900">{formatCurrency(dia17.isrProvisionalAPagar)}</strong></div>
            <div><span className="font-sans text-slate-600 block">IVA Definitivo</span><strong className="text-slate-900">{formatCurrency(dia17.ivaDefinitivoAPagar)}</strong></div>
            <div><span className="font-sans text-slate-600 block">Retenciones ISR</span><strong className="text-slate-900">{formatCurrency(dia17.retencionesIsrPorEnterar)}</strong></div>
            <div><span className="font-sans text-slate-600 block">Retenciones IVA</span><strong className="text-slate-900">{formatCurrency(dia17.retencionesIvaPorEnterar)}</strong></div>
          </div>
          {selectedSegmentLabel && (
            <p className="text-[11px] text-amber-900 font-medium">
              Nota Día 17: Cifras consolidadas a nivel RFC (no segmentables).
            </p>
          )}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-3 text-xs">
        <div className="text-[11px] font-bold uppercase text-slate-700 mb-2">Tendencia Acumulada del Ejercicio (NIF B-3)</div>
        <svg viewBox="0 0 620 96" role="img" aria-label="Gráfica comparativa de Ingresos, Costos y Utilidad Neta" className="w-full h-24">
          {chartItems.map((item, idx) => {
            const y = 8 + idx * 30;
            const w = Math.max(4, Math.round((Math.abs(item.value) / chartMax) * 320));
            return (
              <g key={item.label}>
                <text x="0" y={y + 15} fontSize="11" fill="#334155" fontWeight="600">{item.label}</text>
                <rect x="130" y={y + 3} width={w} height="16" rx="4" fill={item.color} />
                <text x="612" y={y + 15} fontSize="11" fill={item.value < 0 ? '#b91c1c' : '#0f172a'} fontFamily="monospace" textAnchor="end">{formatCurrency(item.value)}</text>
              </g>
            );
          })}
        </svg>
        <div className="visually-hidden">
          <table>
            <caption>Tendencia Acumulada del Ejercicio (NIF B-3)</caption>
            <thead>
              <tr>
                <th scope="col">Concepto</th>
                <th scope="col">Importe MXN</th>
              </tr>
            </thead>
            <tbody>
              {chartItems.map((item) => (
                <tr key={item.label}>
                  <th scope="row">{item.label}</th>
                  <td>{formatCurrency(item.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
        <div className="bg-slate-100 px-3.5 py-2 font-bold uppercase text-[11px] text-slate-900 border-b border-slate-200">
          Indicadores y Razones Financieras Clave (NIF A-3)
        </div>
        <TableShell caption="Indicadores y Razones Financieras Clave (NIF A-3)">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-600">
              <th scope="col" className="text-left py-1.5 px-3">Razón Financiera</th>
              <th scope="col" className="text-left py-1.5 px-3">Fórmula</th>
              <th scope="col" className="text-right py-1.5 px-3">Resultado</th>
              <th scope="col" className="text-left py-1.5 px-3 hidden sm:table-cell print:table-cell">Interpretación</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {ratioRows.map((r) => (
              <tr key={r.name}>
                <th scope="row" className="text-left py-1.5 px-3 font-semibold text-slate-900">{r.name}</th>
                <td className="py-1.5 px-3 text-slate-600 font-mono text-[11px]">{r.formula}</td>
                <td className="py-1.5 px-3 text-right font-mono font-bold text-blue-900 tabular-nums whitespace-nowrap">{r.value}</td>
                <td className="py-1.5 px-3 text-slate-600 hidden sm:table-cell print:table-cell">{r.note}</td>
              </tr>
            ))}
          </tbody>
        </TableShell>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-xs space-y-1.5 avoid-page-break">
        <div className="font-bold uppercase text-[11px] text-slate-900">
          Notas y Revelaciones del Contador Público
        </div>
        <p className="text-slate-700 whitespace-pre-line leading-relaxed">
          {accountantNotes?.trim()
            ? accountantNotes.trim()
            : `Los estados financieros adjuntos ${cutoff.toLowerCase()} fueron preparados conforme a las Normas de Información Financiera (NIF B-2, B-3, B-4 y B-6) y conciliados contra los CFDI 4.0 vigentes en la Bóveda ADD y la Cédula de Impuestos Federales Día 17.`}
        </p>
      </div>

      <DeliverableSignaturesBlock
        preparerName={preparerName}
        auditorName={auditorName}
        auditorCedula={auditorCedula}
        legalRepName={legalRepName}
        legalRepTitle={legalRepTitle}
      />
    </article>
  );
}

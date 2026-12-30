import { formatBalanceCutoffLabel } from '../../../shared/date-utils';
import { roundArt20Cff } from '../../../shared/engine/sat-dyp-formatter';
import type { FiscalWorkpaperResponse } from '../../../shared/types';
import { formatCurrency } from '../../../lib/formatters';
import { AlertBanner } from '../../../components/ui';
import { DeliverableHeader, DeliverableSignaturesBlock, type DeliverableInfo } from './DeliverableLayout';
import { ResumenIsr } from './ResumenIsr';
import { c10, c106, c144 } from '../../../components/ui/cls';

interface DeliverableDia17DocProps extends DeliverableInfo {
  fechaVencimientoDia17: string;
  fiscalData: FiscalWorkpaperResponse;
  isrSaldoNoAplicado: number;
}

export function DeliverableDia17Doc(props: DeliverableDia17DocProps) {
  const { company, year, period, mesNombre, selectedSegmentLabel, fechaVencimientoDia17, fiscalData, isrSaldoNoAplicado } = props;
  const ivaRetAcred = fiscalData.ivaDefinitivo.ivaRetenidoAcreditable ?? 0;
  const retDesglose = fiscalData.retencionesDesglose ?? [];
  const isrAPagarSat = roundArt20Cff(fiscalData.resumenLineaCapturaSat.isrProvisionalAPagar);
  const ivaAPagarSat = roundArt20Cff(fiscalData.resumenLineaCapturaSat.ivaDefinitivoAPagar);
  const totalRetenciones = retDesglose.length > 0
    ? retDesglose.reduce((sum, r) => sum + roundArt20Cff(r.amount), 0)
    : roundArt20Cff(fiscalData.resumenLineaCapturaSat.retencionesIsrPorEnterar) +
      roundArt20Cff(fiscalData.resumenLineaCapturaSat.retencionesIvaPorEnterar);
  const totalDia17Sat = isrAPagarSat + ivaAPagarSat + totalRetenciones;
  const periodLabel = period === 13 ? formatBalanceCutoffLabel(year, period, mesNombre) : `${mesNombre} ${year}`;

  return (
    <article className="max-w-5xl mx-auto bg-white rounded-xl shadow-xs border border-slate-300 p-3.5 sm:p-6 space-y-5">
      <DeliverableHeader
        info={props}
        code="FIS"
        title="Papel de Trabajo de Impuestos Federales (Cédula Día 17 SAT)"
        detail={<>Determinación Provisional de ISR y Definitiva de IVA • Periodo: <strong>{periodLabel}</strong></>}
      >
        <div className="text-amber-800 font-bold mt-1">Vencimiento: {fechaVencimientoDia17}</div>
      </DeliverableHeader>

      {selectedSegmentLabel && (
        <AlertBanner tone="warning" title={`Filtro activo (${selectedSegmentLabel}):`}>
          Cifras consolidadas a nivel RFC (no segmentables). Los pagos provisionales ante el SAT se determinan por contribuyente.
        </AlertBanner>
      )}

      {period === 13 && (
        <AlertBanner tone="info" title="Nota de Cierre Anual (Periodo 13):">
          Los pagos provisionales mensuales ante el SAT corresponden a los periodos P01–P12 (Diciembre). En Mes 13 se muestran las cifras base del cierre del ejercicio; los ajustes anuales definitivos se liquidan en la Declaración Anual.
        </AlertBanner>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs dia17-grid">
        <ResumenIsr company={company} period={period} fiscalData={fiscalData} isrSaldoNoAplicado={isrSaldoNoAplicado} />

        <div className="flex flex-col gap-4 dia17-col-right min-w-0">
          <div className="border border-slate-200 rounded-lg p-3.5 bg-white dia17-card min-w-0">
            <div className={c106}>
              2. IVA definitivo (Art. 5-D LIVA)
            </div>
            <div className="space-y-1 tabular-nums">
              <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                <span className="min-w-0">Actos gravados cobrados al 16%</span>
                <span className={c10}>{formatCurrency(fiscalData.ivaDefinitivo.actosGravadosCobrado16)}</span>
              </div>
              <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                <span className="min-w-0">IVA trasladado cobrado</span>
                <span className={c10}>{formatCurrency(fiscalData.ivaDefinitivo.ivaTrasladadoCobrado)}</span>
              </div>
              <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                <span className="min-w-0">(−) IVA acreditable pagado</span>
                <span className={c10}>-{formatCurrency(fiscalData.ivaDefinitivo.ivaAcreditablePagado)}</span>
              </div>
              {!!fiscalData.ivaDefinitivo.ivaBrutoPorRevisar?.length && (
                <p className="font-semibold text-amber-900">Cálculo provisional. Concilie las pólizas con IVA bruto en 118 y retención en 216.</p>
              )}
              {(fiscalData.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior ?? 0) > 0 && (
                <div className="flex justify-between gap-3 text-[11px] text-emerald-800 pl-3 dia17-row min-w-0">
                  <span className="min-w-0">Incluye IVA retenido con aplicación aprobada (Art. 5-IV LIVA)</span>
                  <span className={c10}>{formatCurrency(fiscalData.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior ?? 0)}</span>
                </div>
              )}
              <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                <span className="min-w-0">(−) IVA retenido acreditable (por clientes)</span>
                <span className={c10}>-{formatCurrency(ivaRetAcred)}</span>
              </div>
              <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                <span className="min-w-0">(−) Saldo a favor de periodos anteriores</span>
                <span className={c10}>-{formatCurrency(fiscalData.ivaDefinitivo.saldoFavorIvaAcreditable)}</span>
              </div>
            </div>
            <div className="mt-2 pt-1.5 border-t-2 border-slate-800 font-bold flex justify-between gap-3 text-slate-900 bg-slate-50 p-1.5 rounded min-w-0">
              <span className="min-w-0">(=) IVA a cargo</span>
              <span className={c144}>
                {formatCurrency(fiscalData.ivaDefinitivo.ivaNetoAPagar)}
              </span>
            </div>
            {fiscalData.ivaDefinitivo.saldoFavorIvaRemanente > 0 && (
              <p className="mt-1 text-[11px] leading-snug text-emerald-800">
                Saldo a favor remanente: {formatCurrency(fiscalData.ivaDefinitivo.saldoFavorIvaRemanente)}
              </p>
            )}
          </div>

          <div className="border border-slate-200 rounded-lg p-3.5 bg-white dia17-card min-w-0">
            <div className={c106}>
              3. Retenciones por enterar (Desglose SAT)
            </div>
            <div className="space-y-1 tabular-nums">
              {retDesglose.length > 0 ? (
                retDesglose.map((r) => (
                  <div key={`${r.code}-${r.tipo}`} className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                    <span className="min-w-0">
                      <span className="font-mono text-[11px] text-slate-600 mr-1 whitespace-nowrap">{r.code}</span>
                      {r.name}
                    </span>
                    <span className={c10}>{formatCurrency(r.amount)}</span>
                  </div>
                ))
              ) : (
                <>
                  <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                    <span className="min-w-0">ISR retenido por enterar</span>
                    <span className={c10}>{formatCurrency(fiscalData.resumenLineaCapturaSat.retencionesIsrPorEnterar)}</span>
                  </div>
                  <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                    <span className="min-w-0">IVA retenido (Art. 1-A LIVA)</span>
                    <span className={c10}>{formatCurrency(fiscalData.resumenLineaCapturaSat.retencionesIvaPorEnterar)}</span>
                  </div>
                </>
              )}
            </div>
            <div className="mt-2 pt-1.5 border-t-2 border-slate-800 font-bold flex justify-between gap-3 text-slate-900 bg-slate-50 p-1.5 rounded min-w-0">
              <span className="min-w-0">(=) Total retenciones</span>
              <span className={c144}>{formatCurrency(totalRetenciones)}</span>
            </div>
          </div>
        </div>
      </div>

      <div className="p-4 rounded-xl bg-slate-900 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm font-bold font-mono shadow-sm">
        <div>
          <div className="text-[11px] text-slate-300 font-normal uppercase tracking-wider">Línea de Captura Portal SAT (DyP)</div>
          <div className="uppercase tracking-wide text-xs sm:text-sm text-slate-100">TOTAL ESTIMADO A PAGAR DÍA 17:</div>
        </div>
        <div className="text-right tabular-nums">
          <div className="text-amber-300 text-lg sm:text-xl font-extrabold font-mono whitespace-nowrap">
            {formatCurrency(totalDia17Sat)}
          </div>
          <div className="text-[11px] text-slate-300 font-normal">
            (ISR: {formatCurrency(isrAPagarSat)} + IVA: {formatCurrency(ivaAPagarSat)} + Retenciones: {formatCurrency(totalRetenciones)})
          </div>
        </div>
      </div>

      <DeliverableSignaturesBlock {...props} />
    </article>
  );
}

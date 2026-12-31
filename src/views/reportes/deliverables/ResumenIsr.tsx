import { formatCurrency } from '../../../lib/formatters';
import type { Company, FiscalWorkpaperResponse } from '../../../shared/types';
import { c0, c10, c106, c144 } from '../../../components/ui/cls';

interface Props {
  company: Company;
  period: number;
  fiscalData: FiscalWorkpaperResponse;
  isrSaldoNoAplicado: number;
}

export function ResumenIsr({ company, period, fiscalData, isrSaldoNoAplicado }: Props) {
  const isPersonaFisica = company.rfc.trim().length === 13;
  const isResico = fiscalData.isrProvisional.esResico;
  const isResicoPf = isResico && isPersonaFisica;
  const isResicoPm = isResico && !isPersonaFisica;
  const isPfGeneral = isPersonaFisica && !isResico;

  const isrSectionTitle = isResicoPf
    ? '1. ISR Mensual (PF RESICO Art. 113-E)'
    : isResicoPm
      ? '1. ISR Provisional (PM RESICO Flujo)'
      : isPfGeneral
        ? '1. ISR Provisional (PF Art. 106 LISR)'
        : '1. ISR Provisional (PM Art. 14 LISR)';

  const dedAcum =
    fiscalData.isrProvisional.deduccionesAcumuladasEjercicio ??
    fiscalData.isrProvisional.deduccionesAutorizadasPeriodo;
  const pCode = `P${String(Math.min(period, 12)).padStart(2, '0')}`;

  return (
    <div className="border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between bg-white dia17-card min-w-0">
      <div>
        <div className={c106}>
          {isrSectionTitle}
        </div>
        <div className="space-y-1 tabular-nums">
          <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
            <span className="min-w-0">Ingresos cobrados / nominales del mes</span>
            <span className={c10}>{formatCurrency(fiscalData.isrProvisional.ingresosPeriodo)}</span>
          </div>
          {!isResicoPf && (
            <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
              <span className="min-w-0">Ingresos acumulados (P01–{pCode})</span>
              <span className={c10}>{formatCurrency(fiscalData.isrProvisional.ingresosAcumuladosEjercicio)}</span>
            </div>
          )}
          {(isResicoPm || isPfGeneral) ? (
            <>
              <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                <span className="min-w-0">(−) Deducciones del mes</span>
                <span className={c10}>-{formatCurrency(fiscalData.isrProvisional.deduccionesAutorizadasPeriodo)}</span>
              </div>
              <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                <span className="min-w-0">(−) Deducciones acumuladas (P01–{pCode})</span>
                <span className={c10}>-{formatCurrency(dedAcum)}</span>
              </div>
            </>
          ) : !isResicoPf ? (
            <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
              <span className="min-w-0">(×) Coeficiente de utilidad (Art. 14)</span>
              <span className={c10}>{fiscalData.isrProvisional.coeficienteUtilidadAplicado.toFixed(4)}</span>
            </div>
          ) : null}

          {!isResicoPf && (
            <>
              {(fiscalData.isrProvisional.ptuPagadaAplicada ?? 0) > 0 && (
                <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                  <span className="min-w-0">(−) PTU pagada deducible</span>
                  <span className={c10}>-{formatCurrency(fiscalData.isrProvisional.ptuPagadaAplicada ?? 0)}</span>
                </div>
              )}
              <div className="flex justify-between gap-3 text-slate-900 font-semibold dia17-row min-w-0">
                <span className="min-w-0">(=) Utilidad fiscal estimada</span>
                <span className={c10}>{formatCurrency(fiscalData.isrProvisional.utilidadFiscalEstimada)}</span>
              </div>
              <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                <span className="min-w-0">(−) Pérdidas fiscales aplicadas</span>
                <span className={c10}>-{formatCurrency(fiscalData.isrProvisional.perdidasFiscalesAplicadas)}</span>
              </div>
            </>
          )}

          <div className="flex justify-between gap-3 text-slate-900 font-semibold dia17-row min-w-0">
            <span className="min-w-0">(=) Base gravable ISR</span>
            <span className={c10}>{formatCurrency(fiscalData.isrProvisional.baseGravableIsr)}</span>
          </div>
          <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
            <span className="min-w-0">{isPfGeneral ? 'Tasa efectiva Tarifa Art. 106' : '(×) Tasa de ISR'}</span>
            <span className={c10}>{fiscalData.isrProvisional.tasaIsrPct.toFixed(2)}%</span>
          </div>
          <div className="flex justify-between gap-3 text-slate-900 font-semibold dia17-row min-w-0">
            <span className="min-w-0">(=) ISR causado</span>
            <span className={c10}>{formatCurrency(fiscalData.isrProvisional.isrCausado)}</span>
          </div>
          {!isResicoPf && (
            <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
              <span className="min-w-0">(−) Pagos provisionales anteriores</span>
              <span className={c10}>-{formatCurrency(fiscalData.isrProvisional.pagosProvisionalesPrevios)}</span>
            </div>
          )}
          {(() => {
            const isrRetBancos = fiscalData.isrProvisional.isrRetenidoBancos ?? 0;
            if (isrRetBancos <= 0) {
              return (
                <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                  <span className="min-w-0">(−) ISR retenido acreditable</span>
                  <span className={c10}>-{formatCurrency(fiscalData.isrProvisional.isrRetenidoPeriodo)}</span>
                </div>
              );
            }
            const isrRetTerceros = Math.max(0, fiscalData.isrProvisional.isrRetenidoPeriodo - isrRetBancos);
            return (
              <>
                <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                  <span className="min-w-0">(−) ISR retenido por terceros</span>
                  <span className={c10}>-{formatCurrency(isrRetTerceros)}</span>
                </div>
                <div className="flex justify-between gap-3 text-slate-700 dia17-row min-w-0">
                  <span className="min-w-0">(−) ISR retenido por bancos (Art. 54 LISR)</span>
                  <span className={c10}>-{formatCurrency(isrRetBancos)}</span>
                </div>
              </>
            );
          })()}
        </div>
      </div>
      <div className="mt-2">
        <div className="pt-1.5 border-t-2 border-slate-800 font-bold flex justify-between gap-3 text-slate-900 bg-slate-50 p-1.5 rounded min-w-0">
          <span className="min-w-0">(=) ISR a cargo</span>
          <span className={c144}>
            {formatCurrency(fiscalData.isrProvisional.isrNetoAPagar)}
          </span>
        </div>
        {isrSaldoNoAplicado > 0 && (
          <p className="mt-1 text-[11px] leading-snug text-slate-600">
            Los acreditamientos exceden el ISR causado por <span className={c0}>{formatCurrency(isrSaldoNoAplicado)}</span>; no hay pago a cargo en el periodo.
          </p>
        )}
      </div>
    </div>
  );
}

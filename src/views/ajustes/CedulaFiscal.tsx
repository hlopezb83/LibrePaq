import { Link } from '@tanstack/react-router';
import { ArrowRight, Coins, Loader2, RotateCcw, Save } from 'lucide-react';
import { AlertBanner, Button, FormField, Input, SectionCard, StatusBadge } from '../../components/ui';
import { sanitizeFiscalDecimalInput } from './useAjustesFiscalParams';
import type { useCedulaFiscal } from './AjustesFiscalTab';
import { ResumenCedula } from './ResumenCedula';
import { normalizeDecimalDraft } from './decimalFiscal';

export function CedulaFiscal(estado: ReturnType<typeof useCedulaFiscal>) {
  const {
    coefUtilidad, setCoefUtilidad, tcDof, setTcDof, perdidasAnt, setPerdidasAnt, pagosAnt,
    setPagosAnt, saldoIvaAnt, setSaldoIvaAnt, isFiscalDirty, onResetFiscal,
    saveFiscalParamsMutation, isLoadingFiscalWp, isReadOnly, canSave, ptuPagada, setPtuPagada,
    ivaRetEnteradoAnt, setIvaRetEnteradoAnt, isResicoPf, showCoefUtilidad, isCoefInvalid,
    coefError, renderMxnField
  } = estado;

  return (
    <section className="space-y-5">
      {isReadOnly && (
        <AlertBanner tone="info">
          Modo solo consulta: los parámetros fiscales están bloqueados para edición.
        </AlertBanner>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <SectionCard as="div" className="lg:col-span-2" bodyClassName="mt-0!">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isReadOnly && !isCoefInvalid) saveFiscalParamsMutation.mutate();
            }}
            className="space-y-4"
          >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 border-b border-slate-200 pb-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Coins className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                <span>Cálculo de Pagos Provisionales (LISR Art. 14 / RESICO)</span>
              </h2>
              <p className="text-xs text-slate-600">
                Parámetros base utilizados para la Cédula Fiscal y determinación de impuestos a pagar el Día 17.
              </p>
            </div>

            <Link
              to="/fiscal-bancos"
              search={{ tab: 'DIA17' } as unknown as Record<string, string>}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 transition shrink-0"
            >
              Ver Cédula Día 17
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          {isLoadingFiscalWp ? (
            <div role="status" aria-live="polite" aria-busy="true" className="p-6 text-center text-xs text-slate-600 space-y-2">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600 mx-auto" aria-hidden="true" />
              <p>Cargando parámetros fiscales del periodo...</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {showCoefUtilidad && (
                <FormField
                  htmlFor="p-cu"
                  label="Coeficiente de Utilidad (C.U. Art. 14 LISR)"
                  required
                  error={coefError}
                  hint={
                    <>
                      Margen fiscal equivalente:{' '}
                      <strong className="font-mono text-slate-800">{((Number(coefUtilidad) || 0) * 100).toFixed(2)}%</strong>
                    </>
                  }
                >
                  <Input
                    id="p-cu" type="text" inputMode="decimal" required disabled={isReadOnly} value={coefUtilidad}
                    aria-invalid={isCoefInvalid || undefined}
                    onChange={(e) => setCoefUtilidad(sanitizeFiscalDecimalInput(e.target.value))}
                    onBlur={() => setCoefUtilidad(normalizeDecimalDraft(coefUtilidad))}
                    rightAddon={<span className="font-mono font-bold">C.U.</span>}
                    className={`pr-12 font-mono font-bold tabular-nums text-right ${isCoefInvalid ? 'border-red-500' : ''}`}
                  />
                </FormField>
              )}

              <FormField
                htmlFor="p-tc"
                label="Tipo de Cambio DOF al Cierre del Mes (USD/MXN)"
                required
                hint="Para valuación de fluctuación cambiaria oficial (0 para empresas solo MXN)."
              >
                <Input
                  id="p-tc" type="text" inputMode="decimal" required disabled={isReadOnly} value={tcDof}
                  onChange={(e) => setTcDof(sanitizeFiscalDecimalInput(e.target.value))}
                  onBlur={() => setTcDof(normalizeDecimalDraft(tcDof))}
                  rightAddon={<span className="font-mono font-bold">MXN/USD</span>}
                  className="pr-20 font-mono font-bold tabular-nums text-right"
                />
              </FormField>

              {!isResicoPf && (
                <>
                  {renderMxnField('p-perdidas', 'Pérdidas Fiscales de Ejercicios Anteriores Pendientes', 'Amortizables contra la utilidad fiscal estimada.', perdidasAnt, setPerdidasAnt)}
                  {renderMxnField('p-pagos-ant', 'Pagos Provisionales de ISR Efectuados con Anterioridad', 'Suma de pagos de ISR realizados de enero al mes previo.', pagosAnt, setPagosAnt)}
                  {renderMxnField('p-ptu', 'PTU Pagada en el Ejercicio (Art. 14 / 106 LISR)', 'Disminuible en pagos provisionales (mayo-diciembre en PM 601).', ptuPagada, setPtuPagada)}
                </>
              )}
              {renderMxnField('p-iva-ant', 'Saldo a Favor de IVA de Meses Anteriores por Acreditar', 'Acreditamiento directo contra el IVA a cargo del periodo.', saldoIvaAnt, setSaldoIvaAnt)}
              {renderMxnField('p-iva-ret-enterado', 'IVA Retenido Enterado M-1 (Art. 5-IV LIVA)', 'Acreditable en el mes (sujeto a prorrateo Art. 5 LIVA si aplica).', ivaRetEnteradoAnt, setIvaRetEnteradoAnt)}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-200">
            <div className="flex items-center gap-2 flex-wrap" role="status" aria-live="polite">
              {isFiscalDirty && <StatusBadge tone="amber">Cambios sin guardar</StatusBadge>}
              {isCoefInvalid ? (
                <span className="text-xs font-medium text-red-700">
                  Corrige el Coeficiente de Utilidad antes de guardar
                </span>
              ) : isFiscalDirty ? (
                <span className="text-[11px] text-slate-600 font-medium">
                  Pendientes de aplicar en la cédula
                </span>
              ) : (
                <span className="text-[11px] text-slate-600 font-medium">
                  Parámetros fiscales al día
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              {isFiscalDirty && !isReadOnly && (
                <Button
                  variant="secondary"
                  title="Descartar cambios y restaurar valores guardados"
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                  onClick={onResetFiscal}
                >
                  Restablecer
                </Button>
              )}
              <Button
                type="submit"
                variant="export"
                disabled={isReadOnly || saveFiscalParamsMutation.isPending || !canSave || isCoefInvalid}
                loading={saveFiscalParamsMutation.isPending}
                title={
                  isReadOnly
                    ? 'Solo un Contador o Socio puede modificar parámetros fiscales'
                    : isCoefInvalid
                      ? 'Corrige el Coeficiente de Utilidad antes de guardar'
                      : !canSave
                        ? 'No hay cambios pendientes por guardar'
                        : 'Guardar parámetros fiscales del periodo'
                }
                leftIcon={<Save className="w-4 h-4" aria-hidden="true" />}
              >
                {saveFiscalParamsMutation.isPending ? 'Guardando...' : 'Guardar Parámetros Fiscales'}
              </Button>
            </div>
          </div>
          </form>
        </SectionCard>

        {/* Tarjeta Informativa de la Cédula Actual */}
        <ResumenCedula estado={estado} />
      </div>
    </section>
  );
}

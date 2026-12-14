import { FlaskConical, Radio } from 'lucide-react';
import { AlertBanner, FormField, Input, RadioCard, SectionCard, SegmentedControl } from '../../../components/ui';
import { SatDatePresetBar } from './SatDatePresetBar';
import { getSatTipoSolicitudOptions } from './satTipoLabels';
import type { useFormularioDescargaSat } from './SatSoapDownloadCard';
import { AccionesDescargaSat } from './AccionesDescargaSat';

export function FormularioDescargaSatContenido(estado: ReturnType<typeof useFormularioDescargaSat>) {
  const {
    tipoSolicitud, setTipoSolicitud, fechaInicial, setFechaInicial, fechaFinal, setFechaFinal,
    modoEjecucion, setModoEjecucion, isDemoCompany, currentYear, currentPeriod, todayStr,
    isDateRangeInvalid, isRegimen605
  } = estado;

  return (
    <SectionCard
      as="div"
      bodyClassName="mt-0! space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-800">
            Descarga de Facturas del Periodo desde el SAT
          </h4>
          <p className="text-xs text-slate-600 mt-0.5">
            Elige los comprobantes a sincronizar con tu e.firma directamente a la Bóveda ADD.
          </p>
        </div>

        {isDemoCompany && (
          <SegmentedControl
            ariaLabel="Modo de ejecución SAT"
            value={modoEjecucion}
            onChange={setModoEjecucion}
            options={[
              {
                id: 'SAT_LIVE',
                label: 'SAT Real',
                icon: <Radio className="w-3 h-3" aria-hidden="true" />
              },
              {
                id: 'SANDBOX_CRYPTO',
                label: 'Simulador Demo',
                icon: <FlaskConical className="w-3 h-3" aria-hidden="true" />
              }
            ]}
            className="shrink-0"
          />
        )}
      </div>

      {/* Selector Contable de Tipo de Comprobantes */}
      <div className="space-y-1.5">
        <p id="sat-tipo-solicitud-label" className="block text-xs font-bold text-slate-800">
          1. ¿Qué tipo de comprobantes deseas descargar?
        </p>
        <div
          className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
          role="radiogroup"
          aria-labelledby="sat-tipo-solicitud-label"
        >
          {getSatTipoSolicitudOptions(isRegimen605).map((opt) => {
            const Icon = opt.icon;
            return (
              <RadioCard
                key={opt.id}
                name="sat-tipo-solicitud"
                value={opt.id}
                checked={tipoSolicitud === opt.id}
                onChange={(val) => setTipoSolicitud(val as 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS')}
                label={
                  <span className="inline-flex items-center gap-1.5">
                    <Icon className={`w-4 h-4 shrink-0 ${opt.iconColor}`} aria-hidden="true" />
                    <span>{opt.label}</span>
                  </span>
                }
                description={opt.desc}
              />
            );
          })}
        </div>
      </div>

      {/* Selector de Rango de Fechas con Atajos Rápidos */}
      <div className="space-y-3" role="group" aria-labelledby="sat-rango-fechas-label">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <p id="sat-rango-fechas-label" className="block text-xs font-bold text-slate-800">
            2. Rango de Fechas a Consultar en el SAT
          </p>
        </div>

        <SatDatePresetBar
          fechaInicial={fechaInicial}
          fechaFinal={fechaFinal}
          currentYear={currentYear}
          currentPeriod={currentPeriod}
          onSelectRange={(start, end) => {
            setFechaInicial(start);
            setFechaFinal(end);
          }}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <FormField label="Fecha Inicial (Desde)" htmlFor="soap-inicio">
            <Input
              id="soap-inicio"
              type="date"
              max={todayStr}
              value={fechaInicial}
              onChange={(e) => setFechaInicial(e.target.value > todayStr ? todayStr : e.target.value)}
              className="font-mono"
            />
          </FormField>
          <FormField label="Fecha Final (Hasta)" htmlFor="soap-fin">
            <Input
              id="soap-fin"
              type="date"
              max={todayStr}
              value={fechaFinal}
              onChange={(e) => setFechaFinal(e.target.value > todayStr ? todayStr : e.target.value)}
              className="font-mono"
            />
          </FormField>
        </div>
        {isDateRangeInvalid && (
          <AlertBanner tone="danger">
            {!fechaInicial || !fechaFinal
              ? 'Selecciona tanto la fecha inicial como la fecha final.'
              : `La fecha inicial (${fechaInicial}) no puede ser posterior a la fecha final (${fechaFinal}).`}
          </AlertBanner>
        )}
      </div>

      {/* Botón Principal de Descarga y Prevención 5002 */}
      <AccionesDescargaSat estado={estado} />
    </SectionCard>
  );
}

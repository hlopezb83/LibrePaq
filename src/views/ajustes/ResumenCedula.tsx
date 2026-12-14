import { Link } from '@tanstack/react-router';
import { ArrowRight, Coins } from 'lucide-react';
import { SectionCard, StatusBadge, getButtonClasses } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { useCedulaFiscal } from './AjustesFiscalTab';

type Estado = ReturnType<typeof useCedulaFiscal>;

type Props = {
  estado: Estado;
};

export function ResumenCedula({
  estado
}: Props) {
  const {
    currentYear, currentPeriod, fiscalWp, isLoadingFiscalWp, isErrorFiscalWp
  } = estado;
  return (
    <>
      <div className="space-y-4">
        <SectionCard as="div" bodyClassName="space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Coins className="w-4 h-4 text-blue-700" aria-hidden="true" />
              Cédula Fiscal del Periodo
            </h3>
            <StatusBadge tone="blue" shape="tag">
              P{String(currentPeriod).padStart(2, '0')}/{currentYear}
            </StatusBadge>
          </div>
          <div className="space-y-2 text-xs">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Ingresos Acumulados:</span>
              <span className="font-mono tabular-nums font-bold text-slate-900">
                {fiscalWp && !isLoadingFiscalWp && !isErrorFiscalWp ? formatCurrency(fiscalWp.isrProvisional.ingresosAcumuladosEjercicio) : '—'}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">Utilidad Estimada:</span>
              <span className="font-mono tabular-nums font-bold text-slate-900">
                {fiscalWp && !isLoadingFiscalWp && !isErrorFiscalWp ? formatCurrency(fiscalWp.isrProvisional.utilidadFiscalEstimada) : '—'}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">ISR Provisional a Pagar:</span>
              <span className="font-mono tabular-nums font-bold text-emerald-700">
                {fiscalWp && !isLoadingFiscalWp && !isErrorFiscalWp ? formatCurrency(fiscalWp.isrProvisional.isrNetoAPagar) : '—'}
              </span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-600">IVA Definitivo a Pagar:</span>
              <span className="font-mono tabular-nums font-bold text-blue-700">
                {fiscalWp && !isLoadingFiscalWp && !isErrorFiscalWp ? formatCurrency(fiscalWp.ivaDefinitivo.ivaNetoAPagar) : '—'}
              </span>
            </div>
          </div>

          {isErrorFiscalWp && (
            <p role="status" className="text-[11px] text-red-700 font-medium">
              No disponible: ocurrió un error al consultar la cédula del periodo.
            </p>
          )}

          <div className="pt-2">
            <Link
              to="/fiscal-bancos"
              search={{ tab: 'DIA17' } as unknown as Record<string, string>}
              className={getButtonClasses('primary', 'md', 'w-full')}
            >
              Generar Póliza de Provisión
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>
        </SectionCard>
      </div>
    </>
  );
}

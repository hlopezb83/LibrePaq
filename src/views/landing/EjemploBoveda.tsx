import { StatusBadge } from '../../components/ui';

export function EjemploBoveda() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5 p-3.5 sm:p-4 rounded-xl bg-blue-50/60 border border-blue-200">
        <div>
          <StatusBadge tone="blue" shape="tag" className="px-2 py-0.5 text-[11px]">
            BÓVEDA CFDI 4.0 & XML (ADD NUBE)
          </StatusBadge>
          <p className="text-xs text-slate-600 mt-1">20 Comprobantes fiscales validados ante el SAT con Anexo 20</p>
        </div>
        <StatusBadge tone="emerald" shape="tag" className="px-2.5 py-1 text-xs">
          Auto-Contabilización: 100%
        </StatusBadge>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex items-center justify-between">
            <StatusBadge tone="emerald" shape="tag">CFDI I (Emitido)</StatusBadge>
            <span className="text-xs font-mono font-bold text-slate-900">$48,250.00</span>
          </div>
          <p className="text-xs font-semibold text-slate-900 mt-2 truncate">Soluciones Tecnológicas del Bajío</p>
          <p className="text-[11px] font-mono text-slate-600">UUID: 8F2A1C... • PPD / 99</p>
          <div className="mt-3 w-full py-1 text-center text-[11px] font-semibold rounded bg-blue-100 text-blue-800 border border-blue-200">
            Póliza Generada (I-014)
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex items-center justify-between">
            <StatusBadge tone="blue" shape="tag">CFDI I (Recibido · Gasto)</StatusBadge>
            <span className="text-xs font-mono font-bold text-slate-900">$14,500.00</span>
          </div>
          <p className="text-xs font-semibold text-slate-900 mt-2 truncate">Arrendadora Inmobiliaria del Centro</p>
          <p className="text-[11px] font-mono text-slate-600">Ret. ISR 10% + Ret. IVA 10.6667%</p>
          <div className="mt-3 w-full py-1 text-center text-[11px] font-semibold rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
            Retenciones Desglosadas
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
          <div className="flex items-center justify-between">
            <StatusBadge tone="purple" shape="tag">CFDI P (REP 2.0)</StatusBadge>
            <span className="text-xs font-mono font-bold text-slate-900">$29,000.00</span>
          </div>
          <p className="text-xs font-semibold text-slate-900 mt-2 truncate">Complemento de Pago SPEI</p>
          <p className="text-[11px] font-mono text-slate-600">Reclasificación automática IVA</p>
          <div className="mt-3 w-full py-1 text-center text-[11px] font-semibold rounded bg-purple-100 text-purple-800 border border-purple-200">
            Póliza M10 Vinculada
          </div>
        </div>
      </div>
    </div>
  );
}

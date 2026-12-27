import { StatusBadge } from '../../components/ui';
import { c102, c241, c78, c84, c87 } from '../../components/ui/cls';

export function EjemploBoveda() {
  return (
    <div className="space-y-4">
      <div className={c102}>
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
        <div className={c84}>
          <div className={c87}>
            <StatusBadge tone="emerald" shape="tag">CFDI I (Emitido)</StatusBadge>
            <span className="text-xs font-mono font-bold text-slate-900">$48,250.00</span>
          </div>
          <p className={c241}>Soluciones Tecnológicas del Bajío</p>
          <p className={c78}>UUID: 8F2A1C... • PPD / 99</p>
          <div className="mt-3 w-full py-1 text-center text-[11px] font-semibold rounded bg-blue-100 text-blue-800 border border-blue-200">
            Póliza Generada (I-014)
          </div>
        </div>

        <div className={c84}>
          <div className={c87}>
            <StatusBadge tone="blue" shape="tag">CFDI I (Recibido · Gasto)</StatusBadge>
            <span className="text-xs font-mono font-bold text-slate-900">$14,500.00</span>
          </div>
          <p className={c241}>Arrendadora Inmobiliaria del Centro</p>
          <p className={c78}>Ret. ISR 10% + Ret. IVA 10.6667%</p>
          <div className="mt-3 w-full py-1 text-center text-[11px] font-semibold rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
            Retenciones Desglosadas
          </div>
        </div>

        <div className={c84}>
          <div className={c87}>
            <StatusBadge tone="purple" shape="tag">CFDI P (REP 2.0)</StatusBadge>
            <span className="text-xs font-mono font-bold text-slate-900">$29,000.00</span>
          </div>
          <p className={c241}>Complemento de Pago SPEI</p>
          <p className={c78}>Reclasificación automática IVA</p>
          <div className="mt-3 w-full py-1 text-center text-[11px] font-semibold rounded bg-purple-100 text-purple-800 border border-purple-200">
            Póliza M10 Vinculada
          </div>
        </div>
      </div>
    </div>
  );
}

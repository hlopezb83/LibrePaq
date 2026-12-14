import { Check, Zap } from 'lucide-react';
import { Button } from '../../components/ui';
import type { LandingPricingSectionProps } from './LandingPricingSection';

export function PlanPro({ onOpenAuth }: Pick<LandingPricingSectionProps, 'onOpenAuth'>) {
  return (
    <div className="mt-3 md:mt-0 p-5 sm:p-8 pt-7 sm:pt-8 rounded-2xl bg-gradient-to-b from-blue-50/70 via-white to-white border-2 border-blue-600 flex flex-col justify-between relative shadow-xl shadow-blue-500/10">
      <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-blue-700 text-white font-extrabold text-[10px] sm:text-xs uppercase tracking-wider font-mono shadow-md flex items-center gap-1 whitespace-nowrap">
        <Zap className="w-3.5 h-3.5 fill-current text-yellow-300 shrink-0" aria-hidden="true" />
        <span>100% Gratis por Lanzamiento</span>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-mono font-bold text-blue-700 uppercase tracking-widest">
            Despacho Profesional
          </span>
          <span className="line-through text-xs font-mono text-slate-600">
            Antes $499/mes
          </span>
        </div>
        <h3 className="text-2xl font-bold text-slate-900 mt-2">LibrePaq Pro</h3>
        <p className="text-sm text-slate-600 mt-2">Para despachos con cartera activa de clientes.</p>

        <div className="mt-6 mb-6">
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-extrabold text-emerald-700 font-mono">$0</span>
            <span className="text-slate-600 text-sm">MXN / mes</span>
          </div>
          <p className="text-xs text-blue-700 mt-1 font-mono font-bold">
            Tiempo Limitado • Nube Gestionada Incluida
          </p>
        </div>

        <ul className="space-y-3 text-sm text-slate-700 border-t border-slate-200 pt-6">
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span className="font-semibold text-slate-900">Empresas / RFCs Ilimitados</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span className="text-emerald-700 font-medium">Almacenamiento Seguro en la Nube LibrePaq Incluido</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span className="text-blue-700 font-medium">Descarga y Respaldo a Local cuando gustes</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Bóveda CFDI 4.0 con auto-contabilización</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Generador de archivo oficial DIOT y Bancos</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Depreciación fiscal de Activos Fijos con INPC</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Extra incluido: Declaración Anual Personas Físicas (605)</span>
          </li>
        </ul>
      </div>

      <Button
        variant="primary"
        size="lg"
        onClick={onOpenAuth}
        className="mt-8 w-full py-3.5 font-extrabold text-sm shadow-lg shadow-blue-600/25"
      >
        Activar Plan Pro Gratis
      </Button>
    </div>
  );
}

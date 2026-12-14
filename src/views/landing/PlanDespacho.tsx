import { Check } from 'lucide-react';
import { Button } from '../../components/ui';
import type { LandingPricingSectionProps } from './LandingPricingSection';

export function PlanDespacho({ onOpenAuth }: Pick<LandingPricingSectionProps, 'onOpenAuth'>) {
  return (
    <div className="p-5 sm:p-8 rounded-2xl bg-white border border-slate-200 flex flex-col justify-between shadow-xs">
      <div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-mono font-bold text-slate-600 uppercase tracking-widest">
            Firmas y Corporativos
          </span>
          <span className="line-through text-xs font-mono text-slate-600">
            Antes $1,299/mes
          </span>
        </div>
        <h3 className="text-2xl font-bold text-slate-900 mt-2">Corporativo</h3>
        <p className="text-sm text-slate-600 mt-2">Para firmas con múltiples equipos y auditoría.</p>

        <div className="mt-6 mb-6">
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-extrabold text-slate-900 font-mono">$0</span>
            <span className="text-slate-600 text-sm">MXN / mes</span>
          </div>
          <p className="text-xs text-blue-700 mt-1 font-mono font-medium">Acceso total sin costo en fase de lanzamiento</p>
        </div>

        <ul className="space-y-3 text-sm text-slate-700 border-t border-slate-200 pt-6">
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Todo lo incluido en el Plan Pro</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Contadores concurrentes ilimitados</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Bitácora de auditoría y candados fiscales P01-P13</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Nube Segura y Soporte Prioritario para Equipos</span>
          </li>
          <li className="flex items-center gap-2">
            <Check className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span className="text-blue-700 font-medium">Exportación masiva y respaldo local total</span>
          </li>
        </ul>
      </div>

      <Button
        variant="secondary"
        size="lg"
        onClick={onOpenAuth}
        className="mt-8 w-full py-3 font-bold text-sm"
      >
        Comenzar en Corporativo
      </Button>
    </div>
  );
}

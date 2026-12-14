import { X } from 'lucide-react';
import type { ClearFiltersButtonProps } from './FormControls';

/** Botón uniforme para limpiar filtros activos en barras de búsqueda y tablas. */
export function ClearFiltersButton({
  onClick,
  count,
  label = 'Limpiar filtros',
  className = ''
}: ClearFiltersButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`erp-touch-target inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-semibold transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] touch-manipulation cursor-pointer whitespace-nowrap shrink-0 ${className}`.trim()}
    >
      <X className="w-3.5 h-3.5" aria-hidden="true" />
      <span>{count !== undefined && count > 0 ? `${label} (${count})` : label}</span>
    </button>
  );
}

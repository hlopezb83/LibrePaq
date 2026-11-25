import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Loader2 } from 'lucide-react';
import { Button } from '../../components/ui';

export interface AdminPaginationBarProps {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  itemLabel: string;
  onPageChange: (nextPage: number) => void;
  isFetching?: boolean;
}

export function AdminPaginationBar({
  page,
  totalPages,
  total,
  pageSize,
  itemLabel,
  onPageChange,
  isFetching = false
}: AdminPaginationBarProps) {
  if (total === 0) return null;

  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotalPages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(safePage * pageSize, total);
  const prevDisabled = safePage <= 1 || isFetching;
  const nextDisabled = safePage >= safeTotalPages || isFetching;
  const prevDisabledReason = isFetching ? 'Cargando página...' : 'Ya estás en la primera página';
  const nextDisabledReason = isFetching ? 'Cargando página...' : 'Ya estás en la última página';

  return (
    <nav
      aria-label={`Paginación de ${itemLabel}`}
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-300/80 rounded-xl px-4 py-2.5 text-xs text-slate-700"
    >
      <p aria-live="polite" className="tabular-nums flex items-center gap-1.5">
        <span>
          Mostrando <span className="font-bold text-slate-900">{start.toLocaleString('es-MX')}</span>–
          <span className="font-bold text-slate-900">{end.toLocaleString('es-MX')}</span> de{' '}
          <span className="font-bold text-slate-900">{total.toLocaleString('es-MX')}</span> {itemLabel}
        </span>
        {isFetching && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-600 shrink-0" aria-hidden="true" />}
      </p>

      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {safeTotalPages > 2 && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onPageChange(1)}
            disabled={prevDisabled}
            title={prevDisabled ? prevDisabledReason : undefined}
            aria-label="Primera página"
            leftIcon={<ChevronsLeft className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Primera
          </Button>
        )}

        <Button
          variant="secondary"
          size="sm"
          onClick={() => onPageChange(safePage - 1)}
          disabled={prevDisabled}
          title={prevDisabled ? prevDisabledReason : undefined}
          aria-label="Página anterior"
          leftIcon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          Anterior
        </Button>

        <span className="px-2 font-semibold text-slate-800 tabular-nums">
          Página {safePage} de {safeTotalPages}
        </span>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => onPageChange(safePage + 1)}
          disabled={nextDisabled}
          title={nextDisabled ? nextDisabledReason : undefined}
          aria-label="Página siguiente"
          rightIcon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          Siguiente
        </Button>

        {safeTotalPages > 2 && (
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onPageChange(safeTotalPages)}
            disabled={nextDisabled}
            title={nextDisabled ? nextDisabledReason : undefined}
            aria-label="Última página"
            rightIcon={<ChevronsRight className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Última
          </Button>
        )}
      </div>
    </nav>
  );
}

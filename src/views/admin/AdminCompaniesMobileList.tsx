import { Calendar, Check, Copy, Eye, KeyRound } from 'lucide-react';
import { Button, EmptyState, IconButton, LoadingState, StatusBadge } from '../../components/ui';
import { CompanyUserOwnerCell } from './CompanyUserOwnerCell';
import { formatAdminDate } from './adminFormatters';
import type { EnrichedAdminCompany } from './adminCompaniesHelpers';

interface AdminCompaniesMobileListProps {
  companies: EnrichedAdminCompany[];
  isLoading: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  copiedRfc: string | null;
  onCopyRfc: (rfc: string, id: string) => void;
  onOpenDrawer: (companyId: string, triggerEl: HTMLButtonElement | null) => void;
}

/** Lista compacta en tarjetas para empresas en pantallas móviles (< md). */
export function AdminCompaniesMobileList({
  companies,
  isLoading,
  hasActiveFilters,
  onResetFilters,
  copiedRfc,
  onCopyRfc,
  onOpenDrawer
}: AdminCompaniesMobileListProps) {
  if (isLoading) {
    return <div className="md:hidden"><LoadingState title="Cargando empresas..." /></div>;
  }

  if (companies.length === 0) {
    return (
      <div className="md:hidden">
        <EmptyState
          variant="dashed"
          tone="slate"
          title="No se encontraron empresas con estos filtros."
          actions={
            hasActiveFilters ? (
              <Button size="sm" variant="secondary" onClick={onResetFilters}>Limpiar filtros</Button>
            ) : undefined
          }
        />
      </div>
    );
  }

  return (
    <ul className="md:hidden space-y-3" aria-label="Lista móvil de empresas">
      {companies.map((c) => (
        <li key={c.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 text-xs shadow-2xs">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="inline-flex items-center gap-1">
                <StatusBadge tone="blue" shape="tag" className="font-mono font-bold">{c.rfc}</StatusBadge>
                <IconButton
                  size="sm"
                  variant="ghost"
                  onClick={() => onCopyRfc(c.rfc, c.id)}
                  ariaLabel={`Copiar RFC ${c.rfc}`}
                  icon={copiedRfc === c.id ? <Check className="w-3 h-3 text-emerald-700" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                />
              </div>
              <p className="font-bold text-slate-900 mt-1 break-words">{c.name}</p>
            </div>
            <StatusBadge tone={c.hasFiel ? 'emerald' : 'slate'} icon={<KeyRound className="w-2.5 h-2.5" aria-hidden="true" />}>
              {c.hasFiel ? 'e.firma activa' : 'Sin e.firma'}
            </StatusBadge>
          </div>

          <div className="text-[11px] text-slate-700 space-y-1">
            <CompanyUserOwnerCell company={c} />
            <p className="truncate text-slate-600">{c.regimenFiscal} · C.P. {c.codigoPostal}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge tone="slate" shape="tag" icon={<Calendar className="w-3 h-3" aria-hidden="true" />} className="font-mono">
                P{String(c.currentPeriod).padStart(2, '0')} / {c.currentYear}
              </StatusBadge>
              <span className="text-[11px] font-mono tabular-nums text-slate-700">
                {(c.polizasCount ?? 0).toLocaleString('es-MX')} pól. · {(c.cfdisCount ?? 0).toLocaleString('es-MX')} CFDI
              </span>
            </div>
            <span className="text-[11px] text-slate-600">{formatAdminDate(c.createdAt)}</span>
          </div>

          <div className="pt-1">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<Eye className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />}
              onClick={(e) => onOpenDrawer(c.id, e.currentTarget)}
              className="w-full text-blue-700 border-blue-200 bg-blue-50 hover:bg-blue-100"
            >
              Inspeccionar {c.name}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

import { Calendar, Check, Copy, Eye } from 'lucide-react';
import { Button, EmptyState, IconButton, LoadingState, StatusBadge } from '../../components/ui';
import { CompanyFielBadge } from './CompanyFielBadge';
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

/** Tarjetas en una o dos columnas según el espacio disponible en el directorio. */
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
    return <div className="@min-[56rem]/directory:hidden"><LoadingState title="Cargando empresas..." /></div>;
  }

  if (companies.length === 0) {
    return (
      <div className="@min-[56rem]/directory:hidden">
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
    <ul className="@min-[56rem]/directory:hidden grid grid-cols-1 gap-3 @min-[38rem]/directory:grid-cols-2" aria-label="Directorio de empresas">
      {companies.map((c) => (
        <li key={c.id} className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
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
            <CompanyFielBadge company={c} />
            <p className="w-full font-bold text-slate-900 break-words @min-[38rem]/directory:min-h-8">{c.name}</p>
          </div>

          <div className="text-[11px] text-slate-700 space-y-1">
            <CompanyUserOwnerCell company={c} />
            <p className="truncate text-slate-600">{c.regimenFiscal} · C.P. {c.codigoPostal}</p>
          </div>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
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
              className="relative min-h-9 w-full text-blue-700 border-blue-200 bg-blue-50 hover:bg-blue-100"
            >
              Inspeccionar<span className="visually-hidden"> {c.name}</span>
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

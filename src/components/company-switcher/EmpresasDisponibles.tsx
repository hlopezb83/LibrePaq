import { ArrowRight, Building2, ShieldCheck } from 'lucide-react';
import { MESES_SAT } from '../../shared/sat-constants';
import { getCompanyInitials, getCompanyTheme } from './companyThemes';
import { Button, ClearFiltersButton, EmptyState, SearchInput, SectionCard, StatusBadge } from '../ui';
import type { useCambioEmpresa } from './CompanySwitcherModal';

export function EmpresasDisponibles(estado: ReturnType<typeof useCambioEmpresa>) {
  const {
    companies, activeCompanyId, isReadOnlyClient, search, setSearch, pendingTargetCompany,
    highlightedIdx, setHighlightedIdx, optionRefs, filteredCompanies, highlightedCompany,
    activeOptionId, handleStartSwitch
  } = estado;
  return (
    <>
      <div className="space-y-4">
        <SearchInput
          autoFocus
          role="combobox"
          aria-expanded={!pendingTargetCompany && filteredCompanies.length > 0}
          aria-controls="company-switcher-listbox"
          aria-activedescendant={activeOptionId}
          value={search}
          onChange={(next) => {
            setSearch(next);
            setHighlightedIdx(-1);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              if (filteredCompanies.length === 0) return;
              e.preventDefault();
              setHighlightedIdx((prev) => (prev + 1) % filteredCompanies.length);
            } else if (e.key === 'ArrowUp') {
              if (filteredCompanies.length === 0) return;
              e.preventDefault();
              setHighlightedIdx((prev) => (prev <= 0 ? filteredCompanies.length - 1 : prev - 1));
            } else if (e.key === 'Enter') {
              if (highlightedCompany && highlightedCompany.id === activeCompanyId) return;
              const target = highlightedCompany ?? filteredCompanies.find((c) => c.id !== activeCompanyId);
              if (target) {
                e.preventDefault();
                handleStartSwitch(target);
              }
            }
          }}
          aria-label="Buscar empresa por Razón Social o RFC"
          placeholder="Buscar empresa por Razón Social o RFC (↑↓ para elegir)..."
        />

        <div id="company-switcher-listbox" role="listbox" aria-label="Empresas registradas" className="space-y-2.5">
          <div
            aria-live="polite"
            className="text-[11px] font-bold uppercase tracking-wider text-slate-600 px-1"
          >
            {isReadOnlyClient
              ? `Empresas Autorizadas (${filteredCompanies.length})`
              : `Empresas Registradas en tu Despacho (${filteredCompanies.length})`}
          </div>

          {filteredCompanies.length === 0 && (
            <EmptyState
              variant="dashed"
              tone="slate"
              icon={<Building2 className="w-5 h-5" aria-hidden="true" />}
              title={
                companies.length === 0
                  ? isReadOnlyClient
                    ? 'Aún no tienes empresas asignadas.'
                    : 'Tu Despacho aún no tiene empresas fiscales registradas.'
                  : 'No se encontraron empresas con ese criterio de búsqueda.'
              }
              description={
                companies.length === 0
                  ? isReadOnlyClient
                    ? 'Solicita a tu despacho contable que habilite acceso a tu RFC.'
                    : 'Usa el botón «Nueva Empresa» abajo para registrar tu primera razón social o RFC.'
                  : undefined
              }
              actions={
                companies.length > 0 ? (
                  <ClearFiltersButton onClick={() => setSearch('')} label="Limpiar búsqueda" />
                ) : undefined
              }
            />
          )}

          {filteredCompanies.map((comp, idx) => {
            const isActive = comp.id === activeCompanyId;
            const isHighlighted = idx === highlightedIdx;
            const theme = getCompanyTheme(comp.rfc);
            const mesNombre =
              MESES_SAT.find((m) => m.periodo === comp.currentPeriod)?.nombre ||
              `P${comp.currentPeriod}`;

            return (
              <div
                key={comp.id}
                id={`company-option-${comp.id}`}
                ref={(el) => {
                  optionRefs.current[idx] = el;
                }}
                role="option"
                aria-selected={isHighlighted}
                onMouseEnter={() => setHighlightedIdx(idx)}
              >
                <SectionCard
                  as="div"
                  className={`p-3.5! sm:p-4! transition ${
                    isActive
                      ? `bg-emerald-50/40! border-emerald-300! ${isHighlighted ? 'ring-2 ring-emerald-500' : ''}`
                      : isHighlighted
                        ? 'border-blue-500! bg-blue-50/40! ring-2 ring-blue-500/70 shadow-xs'
                        : 'border-slate-200! hover:border-blue-300! hover:shadow-xs'
                  }`}
                  bodyClassName="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    aria-hidden="true"
                    className={`w-9 h-9 rounded-xl ${theme.bg} ${theme.text} font-mono font-bold text-xs flex items-center justify-center shrink-0 border ${theme.border} shadow-2xs mt-0.5`}
                  >
                    {getCompanyInitials(comp.name)}
                  </div>

                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-xs sm:text-sm text-slate-900 truncate" title={comp.name}>
                        {comp.name}
                      </span>
                      <StatusBadge tone="slate" shape="tag">
                        {comp.rfc}
                      </StatusBadge>
                      {isActive && (
                        <StatusBadge tone="emerald" dot>
                          SESIÓN EN CURSO
                        </StatusBadge>
                      )}
                    </div>

                    <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                      <span className="truncate min-w-0 max-w-full" title={comp.regimenFiscal}>{comp.regimenFiscal}</span>
                      <span className="text-slate-300" aria-hidden="true">•</span>
                      <StatusBadge tone="blue" shape="tag">
                        P{String(comp.currentPeriod).padStart(2, '0')} ({mesNombre}) / {comp.currentYear}
                      </StatusBadge>
                    </div>
                  </div>
                </div>

                <div className="shrink-0 self-end sm:self-center">
                  {isActive ? (
                    <StatusBadge
                      tone="emerald"
                      icon={<ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />}
                      className="px-3 py-1.5"
                    >
                      Empresa Activa
                    </StatusBadge>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      rightIcon={<ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />}
                      onClick={() => handleStartSwitch(comp)}
                    >
                      Cambiar a esta Empresa
                    </Button>
                  )}
                </div>
                </SectionCard>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}

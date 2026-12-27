import { Activity, Building2, LayoutGrid, Plus, Search, Users } from 'lucide-react';
import { Button, ClearFiltersButton, EmptyState, SearchInput, SectionCard, SegmentedControl, StatusBadge } from '../../components/ui';
import { AjustesDirectorioCompanyCard } from './AjustesDirectorioCompanyCard';
import { AjustesWhatsAppCard } from './AjustesWhatsAppCard';
import { ConfirmDeleteCompanyModal } from './ConfirmDeleteCompanyModal';
import { DespachoMonitorPanel } from './DespachoMonitorPanel';
import type { useDirectorioEmpresas } from './AjustesDirectorioTab';
import { c1, c51 } from '../../components/ui/cls';

export function DirectorioEmpresas(estado: ReturnType<typeof useDirectorioEmpresas>) {
  const {
    companies, activeCompany, deleteCompanyMutation, confirmDeleteCompany,
    setConfirmDeleteCompany, onConfigureFicha, onOpenEfirma, canDeleteCompany,
    canCreateCompany, canViewDespachoMonitor, openCompanyWizard, companySearch,
    setCompanySearch, viewMode, setViewMode, setCompanyPendingDelete, targetDeleteCompany,
    filteredCompanies, handleSelectCompany
  } = estado;

  return (
    <section className="space-y-5">
      <SectionCard as="div" bodyClassName="mt-0!">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className={c51}>
              <Users className="w-5 h-5 text-blue-700 shrink-0" aria-hidden="true" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Directorio de Empresas Registradas (Multi-RFC)
              </h2>
              <StatusBadge tone="blue" shape="pill" className="px-2.5 py-0.5 text-xs">
                {companies.length} {companies.length === 1 ? 'empresa' : 'empresas'}
              </StatusBadge>
            </div>
            <p className={c1}>
              {canViewDespachoMonitor || canCreateCompany
                ? 'Conmuta al instante entre razones sociales o supervisa el semáforo fiscal y contable de todo tu despacho.'
                : 'Consulta las empresas autorizadas para tu usuario en modo solo lectura.'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 min-w-0">
            {canViewDespachoMonitor && companies.length > 0 && (
              <SegmentedControl
                ariaLabel="Modo de vista del directorio"
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { id: 'tarjetas', label: 'Tarjetas', icon: <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" /> },
                  { id: 'semaforo', label: 'Tablero Semáforo', icon: <Activity className="w-3.5 h-3.5" aria-hidden="true" /> }
                ]}
              />
            )}

            <label htmlFor="directorio-company-search" className="visually-hidden">
              Buscar empresa por razón social, RFC o régimen fiscal
            </label>
            <SearchInput
              id="directorio-company-search"
              name="companySearch"
              hintKey="/"
              aria-keyshortcuts="/"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              aria-label="Buscar empresa por razón social, RFC o régimen fiscal"
              value={companySearch}
              onChange={setCompanySearch}
              placeholder="Buscar nombre o RFC..."
              clearLabel="Limpiar búsqueda de empresas"
              containerClassName="flex-1 min-w-0 sm:min-w-[220px] sm:max-w-xs"
            />

            {canCreateCompany && (
              <Button
                variant="primary"
                title="Registrar una nueva empresa en el despacho"
                leftIcon={<Plus className="w-4 h-4 shrink-0" aria-hidden="true" />}
                onClick={openCompanyWizard}
              >
                Dar de Alta Empresa
              </Button>
            )}
          </div>
        </div>
        {companySearch.trim() && (
          <p className="mt-2.5 text-[11px] text-slate-600 font-medium" aria-live="polite">
            Mostrando {filteredCompanies.length} de {companies.length}{' '}
            {companies.length === 1 ? 'empresa' : 'empresas'} para &ldquo;{companySearch.trim()}&rdquo;
          </p>
        )}
      </SectionCard>

      {companies.length === 0 ? (
        <EmptyState
          variant="card"
          tone="blue"
          icon={<Building2 className="w-5 h-5" aria-hidden="true" />}
          title="Aún no hay empresas registradas"
          description={
            canCreateCompany
              ? 'Da de alta tu primera empresa o cliente del despacho para comenzar a importar CFDIs, generar pólizas y emitir reportes NIF.'
              : 'Aún no tienes empresas asignadas para consultar.'
          }
          actions={
            canCreateCompany ? (
              <Button
                variant="primary"
                leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
                onClick={openCompanyWizard}
              >
                Dar de Alta Primera Empresa
              </Button>
            ) : undefined
          }
        />
      ) : filteredCompanies.length === 0 ? (
        <EmptyState
          variant="card"
          tone="slate"
          icon={<Search className="w-5 h-5" aria-hidden="true" />}
          title={`No se encontraron empresas para “${companySearch.trim()}”`}
          description="Verifica el RFC (12 o 13 caracteres) o la razón social, o limpia el filtro para ver todo tu directorio."
          actions={<ClearFiltersButton label="Limpiar búsqueda" onClick={() => setCompanySearch('')} />}
        />
      ) : canViewDespachoMonitor && viewMode === 'semaforo' ? (
        <DespachoMonitorPanel
          companies={filteredCompanies}
          activeCompanyId={activeCompany?.id ?? ''}
          onSelectCompany={handleSelectCompany}
          onOpenEfirma={onOpenEfirma}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredCompanies.map((c) => (
            <AjustesDirectorioCompanyCard
              key={c.id}
              company={c}
              isCurrent={c.id === activeCompany?.id}
              companiesCount={companies.length}
              canDeleteCompany={canDeleteCompany}
              isReadOnly={!canCreateCompany}
              confirmDeleteCompany={confirmDeleteCompany}
              setConfirmDeleteCompany={setConfirmDeleteCompany}
              onSelectCompany={(comp) => handleSelectCompany(comp.id, comp.name, comp.rfc)}
              onConfigureFicha={onConfigureFicha}
              onRequestDeleteCompany={setCompanyPendingDelete}
            />
          ))}
        </div>
      )}

      <AjustesWhatsAppCard />

      <ConfirmDeleteCompanyModal
        targetCompany={targetDeleteCompany}
        isDeleting={deleteCompanyMutation.isPending}
        onClose={() => {
          setConfirmDeleteCompany(false);
          setCompanyPendingDelete(null);
        }}
        onConfirmDelete={(companyId) => {
          deleteCompanyMutation.mutate(companyId, {
            onSuccess: () => {
              setConfirmDeleteCompany(false);
              setCompanyPendingDelete(null);
            }
          });
        }}
      />
    </section>
  );
}

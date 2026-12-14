import { ClipboardList, RefreshCw } from 'lucide-react';
import { AdminErrorBanner, AdminPaginationBar, AdminSearchInput, Button, SectionCard, Select } from '../../components/ui';
import { AdminAuditMobileList } from './AdminAuditMobileList';
import type { useHistorialAdmin } from './SuperAdminAuditTab';
import { TablaAuditoria } from './TablaAuditoria';

export function HistorialAdmin(estado: ReturnType<typeof useHistorialAdmin>) {
  const {
    logs, total, page, pageSize, totalPages, query, onQueryChange, isLoading, isFetching,
    isError, onRetry, expandedId, setExpandedId, copiedTargetId, copyTargetId,
    handleSearchChange
  } = estado;

  return (
    <SectionCard as="div" bodyClassName="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-blue-600" aria-hidden="true" />
            Bitácora de Auditoría Administrativa
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">Registro inmutable de cambios de acceso, cuotas, soporte y bajas de empresas</p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <span role="status" aria-live="polite" className="text-[11px] font-mono tabular-nums text-slate-700">{total.toLocaleString('es-MX')} eventos</span>

          <label htmlFor="admin-audit-target-filter" className="visually-hidden">Filtrar por tipo de objetivo</label>
          <Select
            size="sm"
            id="admin-audit-target-filter"
            value={query.targetType || ''}
            onChange={(e) => onQueryChange({ ...query, page: 1, targetType: e.target.value })}
            className="font-semibold text-slate-700"
          >
            <option value="">Todos los objetivos</option>
            <option value="company">Empresas</option>
            <option value="user">Usuarios</option>
            <option value="workspace">Despachos</option>
            <option value="broadcast">Comunicados</option>
            <option value="platform_alert">Alertas</option>
            <option value="platform">Plataforma</option>
          </Select>

          <AdminSearchInput
            id="admin-audit-search"
            label="Buscar en bitácora por actor, acción u objetivo"
            value={query.search || ''}
            onDebouncedChange={handleSearchChange}
            placeholder="Filtrar por actor, acción u objetivo... (/)"
            clearAriaLabel="Limpiar búsqueda de bitácora"
            isFetching={isFetching}
          />

          {onRetry && (
            <Button
              variant="secondary"
              size="sm"
              onClick={onRetry}
              disabled={isLoading || isFetching}
              loading={isLoading || isFetching}
              title={isLoading || isFetching ? 'Actualizando bitácora...' : 'Actualizar bitácora de auditoría'}
              aria-label="Actualizar bitácora de auditoría"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Actualizar
            </Button>
          )}
        </div>
      </div>

      {isError && (
        <AdminErrorBanner message="No se pudo cargar la bitácora de auditoría desde Supabase." onRetry={onRetry} />
      )}

      <AdminAuditMobileList
        logs={logs}
        isLoading={isLoading}
        hasActiveFilters={Boolean(query.search || query.targetType)}
        onResetFilters={() => onQueryChange({ ...query, page: 1, search: '', targetType: '' })}
        expandedId={expandedId}
        onToggleExpand={(id) => setExpandedId(expandedId === id ? null : id)}
        copiedTargetId={copiedTargetId}
        onCopyTargetId={(targetId, entryId) => void copyTargetId(targetId, entryId)}
      />

      <TablaAuditoria {...estado} />

      <AdminPaginationBar page={page} totalPages={totalPages} total={total} pageSize={pageSize} itemLabel="eventos" isFetching={isFetching} onPageChange={(nextPage) => onQueryChange({ ...query, page: nextPage })} />
      <span className="visually-hidden" aria-live="polite">
        {copiedTargetId ? 'ID objetivo copiado al portapapeles' : ''}
      </span>
    </SectionCard>
  );
}

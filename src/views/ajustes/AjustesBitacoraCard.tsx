import { useState } from 'react';
import { History, RefreshCw, Search } from 'lucide-react';
import { AlertBanner, Button, ClearFiltersButton, EmptyState, IconButton, SearchInput, SectionCard, TableShell } from '../../components/ui';
import type { Company } from '../../shared/types';
import type { CompanyAuditLogRecord } from '../../shared/types/despacho-rbac.types';
import { getActionLabel, getEntityLabel, formatMetadataSummary, formatAuditDate } from './formatoBitacora';

export interface AjustesBitacoraCardProps {
  activeCompany: Company | null;
  auditLogs: CompanyAuditLogRecord[];
  isLoading: boolean;
  isError?: boolean;
  error?: unknown;
  onRefresh: () => void;
}

export function AjustesBitacoraCard({
  activeCompany,
  auditLogs,
  isLoading,
  isError = false,
  error,
  onRefresh
}: AjustesBitacoraCardProps) {
  const [auditSearch, setAuditSearch] = useState('');

  const filteredLogs = auditLogs.filter((log) => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return true;
    const actionLabel = getActionLabel(log.action).toLowerCase();
    const entityLabel = getEntityLabel(log.entityType).toLowerCase();
    const metaSummary = formatMetadataSummary(log.metadata).toLowerCase();
    return (
      log.actorEmail.toLowerCase().includes(q) ||
      log.action.toLowerCase().includes(q) ||
      actionLabel.includes(q) ||
      log.entityType.toLowerCase().includes(q) ||
      entityLabel.includes(q) ||
      (log.entityId ?? '').toLowerCase().includes(q) ||
      metaSummary.includes(q)
    );
  });

  return (
    <SectionCard
      as="div"
      headingLevel="h3"
      title={`Bitácora Contable ${activeCompany ? `— ${activeCompany.name}` : ''}`}
      icon={<History className="w-4 h-4" aria-hidden="true" />}
      bodyClassName="mt-3 space-y-3"
      actions={
        <div className="flex items-center gap-2 w-full sm:w-auto sm:min-w-[280px]">
          <SearchInput
            id="audit-search"
            size="sm"
            aria-label="Filtrar bitácora contable"
            value={auditSearch}
            onChange={setAuditSearch}
            placeholder="Filtrar por usuario, acción o folio..."
            clearLabel="Limpiar filtro de bitácora"
            containerClassName="flex-1 min-w-0"
          />
          <IconButton
            variant="secondary"
            size="sm"
            disabled={isLoading || !activeCompany}
            onClick={onRefresh}
            ariaLabel="Actualizar bitácora contable"
            title={
              !activeCompany
                ? 'Selecciona una empresa activa'
                : isLoading
                ? 'Actualizando bitácora...'
                : 'Actualizar bitácora contable'
            }
            icon={<RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />}
          />
        </div>
      }
    >

      {!activeCompany ? (
        <p className="text-xs text-slate-600">Selecciona una empresa activa para consultar su bitácora.</p>
      ) : isError ? (
        <AlertBanner
          tone="danger"
          action={
            <Button
              variant="danger"
              size="sm"
              leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={onRefresh}
            >
              Reintentar
            </Button>
          }
        >
          {error instanceof Error ? error.message : 'Error al cargar la bitácora contable.'}
        </AlertBanner>
      ) : isLoading ? (
        <p role="status" aria-live="polite" aria-busy="true" className="text-xs text-slate-600 py-2">
          Cargando bitácora contable...
        </p>
      ) : auditLogs.length === 0 ? (
        <EmptyState
          variant="dashed"
          tone="slate"
          icon={<History className="w-5 h-5" aria-hidden="true" />}
          title="Sin movimientos en bitácora"
          description="No se han registrado movimientos contables o administrativos para esta empresa."
        />
      ) : filteredLogs.length === 0 ? (
        <EmptyState
          variant="dashed"
          tone="slate"
          icon={<Search className="w-5 h-5" aria-hidden="true" />}
          title={`Sin resultados para “${auditSearch}”`}
          description="Prueba con otro usuario, acción o folio."
          actions={<ClearFiltersButton label="Limpiar filtro" onClick={() => setAuditSearch('')} />}
        />
      ) : (
        <>
          <ul className="sm:hidden space-y-2.5">
            {filteredLogs.map((log) => {
              const metaSummary = formatMetadataSummary(log.metadata);
              return (
                <li key={log.id} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-blue-900">{getActionLabel(log.action)}</span>
                    <span className="text-[11px] text-slate-600 whitespace-nowrap">{formatAuditDate(log.createdAt)}</span>
                  </div>
                  <p className="text-[11px] text-slate-800 font-medium break-all">{log.actorEmail}</p>
                  <p className="text-[11px] text-slate-600">{getEntityLabel(log.entityType)}</p>
                  {metaSummary && <p className="text-[11px] text-slate-600 break-words">{metaSummary}</p>}
                </li>
              );
            })}
          </ul>

          <TableShell
            caption="Registro de movimientos contables y administrativos de la empresa"
            stickyHeader
            className="hidden sm:block rounded-xl border border-slate-200"
            tableClassName="text-xs"
          >
            <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                  <th scope="col" className="py-2 px-3 font-semibold">Fecha (CDMX)</th>
                  <th scope="col" className="py-2 px-3 font-semibold">Usuario</th>
                  <th scope="col" className="py-2 px-3 font-semibold">Acción</th>
                  <th scope="col" className="py-2 px-3 font-semibold">Elemento y Detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.map((log) => {
                  const metaSummary = formatMetadataSummary(log.metadata);
                  return (
                    <tr key={log.id} className="align-top erp-virtual-row">
                      <td className="py-2 px-3 whitespace-nowrap text-slate-600">
                        {formatAuditDate(log.createdAt)}
                      </td>
                      <td className="py-2 px-3 font-medium text-slate-800">{log.actorEmail}</td>
                      <td className="py-2 px-3">
                        <span className="font-semibold text-blue-900 block">
                          {getActionLabel(log.action)}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-700">
                        <div className="font-medium">{getEntityLabel(log.entityType)}</div>
                        {metaSummary && (
                          <p className="text-[11px] text-slate-600 mt-0.5 break-words">{metaSummary}</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
          </TableShell>
        </>
      )}
    </SectionCard>
  );
}

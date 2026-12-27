import { Activity, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  AlertBanner,
  Button,
  ClearFiltersButton,
  EmptyState,
  LoadingState,
  PageHeader,
  SectionCard,
  StatusBadge
} from '../../components/ui';
import { DespachoMonitorMobileList } from './DespachoMonitorMobileList';
import { DespachoMonitorTable } from './DespachoMonitorTable';
import type { useMonitorDespacho } from './DespachoMonitorPanel';
import { renderFielBadge, renderOverallPill } from './IndicadoresDespacho';
import { c59 } from '../../components/ui/cls';

export function MonitorDespacho(estado: ReturnType<typeof useMonitorDespacho>) {
  const {
    companies, activeCompanyId, onSelectCompany, isStandalonePage, statusFilter,
    setStatusFilter, rows, isLoading, isFetching, isError, refetch, filteredRows, verdeCount,
    amarilloCount, rojoCount, totalEfosAlerts, toggleFilter, handleDrillDown
  } = estado;

  const filterBar = (
    <div className="flex flex-wrap items-center gap-2 tabular-nums">
      {totalEfosAlerts > 0 && (
        <StatusBadge tone="red" icon={<ShieldAlert className="w-3 h-3" aria-hidden="true" />}>
          {totalEfosAlerts} EFOS 69-B
        </StatusBadge>
      )}
      <Button
        size="sm"
        variant="secondary"
        aria-pressed={statusFilter === 'VERDE'}
        onClick={() => toggleFilter('VERDE')}
        className={
          statusFilter === 'VERDE'
            ? 'bg-emerald-700 hover:bg-emerald-800 text-white border-emerald-800'
            : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
        }
      >
        {verdeCount} Al día
      </Button>
      <Button
        size="sm"
        variant="secondary"
        aria-pressed={statusFilter === 'AMARILLO'}
        onClick={() => toggleFilter('AMARILLO')}
        className={
          statusFilter === 'AMARILLO'
            ? 'bg-amber-700 hover:bg-amber-800 text-white border-amber-800'
            : 'bg-amber-50 text-amber-900 border-amber-200 hover:bg-amber-100'
        }
      >
        {amarilloCount} Pendientes
      </Button>
      <Button
        size="sm"
        variant="secondary"
        aria-pressed={statusFilter === 'ROJO'}
        onClick={() => toggleFilter('ROJO')}
        className={
          statusFilter === 'ROJO'
            ? 'bg-red-700 hover:bg-red-800 text-white border-red-800'
            : 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100'
        }
      >
        {rojoCount} Críticas
      </Button>
      <Button
        size="sm"
        variant="secondary"
        disabled={isFetching}
        onClick={() => void refetch()}
        leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />}
      >
        Actualizar
      </Button>
    </div>
  );

  const body = isLoading ? (
    <LoadingState
      className="border-0! shadow-none! rounded-none!"
      title={`Consolidando semáforo operativo de ${companies.length} empresa(s)...`}
    />
  ) : isError ? (
    <div className="p-5">
      <AlertBanner
        tone="danger"
        liveMode="alert"
        action={
          <Button
            size="sm"
            variant="danger"
            onClick={() => void refetch()}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Reintentar
          </Button>
        }
      >
        No se pudo consolidar el tablero semáforo. Intenta actualizar nuevamente.
      </AlertBanner>
    </div>
  ) : filteredRows.length === 0 ? (
    <EmptyState
      tone="slate"
      icon={<Activity className="w-5 h-5" aria-hidden="true" />}
      title={
        statusFilter === 'ALL'
          ? 'No hay empresas visibles para consolidar en el semáforo'
          : 'No hay empresas con este nivel de alerta en el semáforo'
      }
      actions={
        statusFilter !== 'ALL' ? (
          <ClearFiltersButton
            onClick={() => setStatusFilter('ALL')}
            label={`Mostrar todas (${rows.length})`}
          />
        ) : undefined
      }
    />
  ) : (
    <>
      <DespachoMonitorMobileList
        rows={filteredRows}
        activeCompanyId={activeCompanyId}
        onSelectCompany={onSelectCompany}
        onDrillDown={handleDrillDown}
        renderOverallPill={renderOverallPill}
        renderFielBadge={renderFielBadge}
      />
      <DespachoMonitorTable
        rows={filteredRows}
        activeCompanyId={activeCompanyId}
        onSelectCompany={onSelectCompany}
        onDrillDown={handleDrillDown}
        renderOverallPill={renderOverallPill}
        renderFielBadge={renderFielBadge}
      />
    </>
  );

  if (isStandalonePage) {
    return (
      <div className="space-y-4">
        <PageHeader
          icon={<Activity className="w-5 h-5" aria-hidden="true" />}
          title="Tablero Semáforo Multi-Cliente del Despacho"
          subtitle="Cierre mensual, CFDIs del mes y por contabilizar, alertas EFOS 69-B, bancos, Día 17 (ISR, IVA y Retenciones) y vigencia e.firma por RFC."
          actions={filterBar}
        />
        <SectionCard as="div" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
          {body}
        </SectionCard>
      </div>
    );
  }

  return (
    <SectionCard as="div" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
      <div className="p-4 sm:p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            Tablero Semáforo Multi-Cliente del Despacho
          </h3>
          <p className={c59}>
            Cierre mensual, CFDIs del mes y por contabilizar, alertas EFOS 69-B, bancos, Día 17 (ISR, IVA y Retenciones) y vigencia e.firma por RFC.
          </p>
        </div>
        {filterBar}
      </div>
      {body}
    </SectionCard>
  );
}

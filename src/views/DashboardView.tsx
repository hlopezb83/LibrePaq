import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button, EmptyState } from '../components/ui';
import { useCompany } from '../context/CompanyContext';
import { usePersonal605Mode } from '../lib/regime-605-mode';
import { Dashboard605View } from './dashboard/Dashboard605View';
import { useDashboardManager } from './dashboard/useDashboardManager';
import { TableroFinanciero } from './TableroFinanciero';

export function DashboardView() {
  const { activeCompany } = useCompany();
  return usePersonal605Mode(activeCompany).isPersonal605Active ? <Dashboard605View /> : <DashboardFullView />;
}

function DashboardFullView() {
  const manager = useDashboardManager();
  const { isError, isFetching, refetch, isLoading, derived } = manager;

  if (isError) {
    return (
      <div role="alert" className="max-w-lg mx-auto my-12">
        <EmptyState
          variant="card"
          tone="red"
          icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
          title="Error al cargar el Tablero Financiero"
          description="No pudimos consultar la información contable del periodo. Verifica tu conexión e intenta nuevamente."
          actions={
            <Button
              variant="primary"
              loading={isFetching}
              onClick={() => void refetch()}
              leftIcon={
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              }
            >
              {isFetching ? 'Consultando...' : 'Reintentar consulta'}
            </Button>
          }
        />
      </div>
    );
  }

  if (isLoading || !derived) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="space-y-4 animate-pulse"
      >
        <span className="visually-hidden">Cargando tablero financiero del periodo...</span>
        <div className="h-24 bg-slate-200/70 rounded-2xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 bg-slate-200/70 rounded-2xl" />
          ))}
        </div>
        <div className="h-20 bg-slate-200/60 rounded-2xl" />
        <div className="h-44 bg-slate-200/60 rounded-2xl" />
        <div className="h-36 bg-slate-200/60 rounded-2xl" />
      </div>
    );
  }

  return <TableroFinanciero manager={manager} derived={derived} />;
}

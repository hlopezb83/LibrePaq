import { Bell, RefreshCw } from 'lucide-react';
import { Button, SectionCard, SegmentedControl } from '../../components/ui';
import type { PlatformAlertStatus } from '../../shared/admin-types';
import type { useAlertasVisibles } from './SuperAdminAlertsPanel';
import { ListaAlertas } from './ListaAlertas';
import { c108, c195, c59 } from '../../components/ui/cls';

const FILTER_PILLS: ReadonlyArray<{ id: 'ALL' | PlatformAlertStatus; label: string }> = [
  { id: 'open', label: 'Abiertas' },
  { id: 'acknowledged', label: 'Reconocidas' },
  { id: 'resolved', label: 'Resueltas' },
  { id: 'ALL', label: 'Todas' }
];

export function AlertasPlataforma(estado: ReturnType<typeof useAlertasVisibles>) {
  const {
    statusFilter, onStatusFilterChange, isScanning, canManage, onScan
  } = estado;

  return (
    <SectionCard as="div" bodyClassName="space-y-4">
      <div className={c195}>
        <div>
          <h2 className={c108}>
            <Bell className="w-4 h-4 text-amber-600" aria-hidden="true" />
            Alertas Proactivas de Plataforma
          </h2>
          <p className={c59}>
            Detección temprana de certificados e.firma por vencer, picos de rechazo SAT y saturación de cuotas
          </p>
        </div>

        {canManage && (
          <Button
            variant="primary"
            size="sm"
            onClick={onScan}
            disabled={isScanning}
            loading={isScanning}
            title={isScanning ? 'Escaneando salud de plataforma...' : 'Ejecutar escaneo proactivo de alertas SAT y cuotas'}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            {isScanning ? 'Escaneando...' : 'Escanear Ahora'}
          </Button>
        )}
      </div>

      <SegmentedControl
        size="sm"
        ariaLabel="Filtrar alertas por estado"
        options={FILTER_PILLS}
        value={statusFilter}
        onChange={onStatusFilterChange}
      />

      <ListaAlertas {...estado} />
    </SectionCard>
  );
}

import { useState } from 'react';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import type { DespachoClientHealthRow } from '../../lib/despacho-monitor.types';
import type { Company } from '../../shared/types';
import { MonitorDespacho } from './MonitorDespacho';

interface DespachoMonitorPanelProps {
  companies: Company[];
  activeCompanyId: string;
  onSelectCompany: (companyId: string, companyName: string, rfc: string) => void;
  onOpenEfirma?: () => void;
}

type TrafficFilter = 'ALL' | DespachoClientHealthRow['overallTrafficLight'];

const TRAFFIC_PRIORITY: Record<DespachoClientHealthRow['overallTrafficLight'], number> = {
  ROJO: 0,
  AMARILLO: 1,
  VERDE: 2
};

export function useMonitorDespacho({
  companies,
  activeCompanyId,
  onSelectCompany,
  onOpenEfirma
}: DespachoMonitorPanelProps) {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isStandalonePage = pathname === '/despacho';
  const [statusFilter, setStatusFilter] = useState<TrafficFilter>('ALL');
  const companyIdsKey = companies.map((c) => `${c.id}:${c.currentYear}:${c.currentPeriod}`).join('|');

  const { data: rows = [], isLoading, isFetching, isError, refetch } = useQuery({
    queryKey: ['despacho-monitor', companyIdsKey],
    queryFn: () => apiClient.fetchDespachoMonitorRows(companies),
    enabled: companies.length > 0,
    staleTime: 30_000
  });

  const sortedRows = [...rows].sort(
    (a, b) =>
      TRAFFIC_PRIORITY[a.overallTrafficLight] - TRAFFIC_PRIORITY[b.overallTrafficLight] ||
      a.companyName.localeCompare(b.companyName, 'es')
  );
  const filteredRows =
    statusFilter === 'ALL'
      ? sortedRows
      : sortedRows.filter((r) => r.overallTrafficLight === statusFilter);

  const verdeCount = rows.filter((r) => r.overallTrafficLight === 'VERDE').length;
  const amarilloCount = rows.filter((r) => r.overallTrafficLight === 'AMARILLO').length;
  const rojoCount = rows.filter((r) => r.overallTrafficLight === 'ROJO').length;
  const totalEfosAlerts = rows.reduce((sum, r) => sum + (r.efosAlertsCount ?? 0), 0);

  const toggleFilter = (next: DespachoClientHealthRow['overallTrafficLight']) =>
    setStatusFilter((prev) => (prev === next ? 'ALL' : next));

  const handleDrillDown = (row: DespachoClientHealthRow, target: 'ADD' | 'DIA17' | 'EFIRMA') => {
    onSelectCompany(row.companyId, row.companyName, row.rfc);
    if (target === 'ADD') {
      void navigate({ to: '/add' });
    } else if (target === 'DIA17') {
      void navigate({ to: '/fiscal-bancos', search: { tab: 'DIA17' } });
    } else {
      onOpenEfirma?.();
    }
  };

  return {
    companies, activeCompanyId, onSelectCompany, isStandalonePage, statusFilter,
    setStatusFilter, rows, isLoading, isFetching, isError, refetch, filteredRows, verdeCount,
    amarilloCount, rojoCount, totalEfosAlerts, toggleFilter, handleDrillDown
  };
}

export function DespachoMonitorPanel(props: DespachoMonitorPanelProps) {
  const estado = useMonitorDespacho(props);
  return <MonitorDespacho {...estado} />;
}

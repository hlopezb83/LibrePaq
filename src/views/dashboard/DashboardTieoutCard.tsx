import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  RefreshCw,
  Scale,
  ShieldAlert
} from 'lucide-react';
import { AlertBanner, Button, SectionCard, StatusBadge } from '../../components/ui';
import { apiClient } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { computeThreeWayTieout } from '../../shared/engine/three-way-tieout.engine';
import type { Company } from '../../shared/types';
import { DashboardTieoutDetail } from './DashboardTieoutDetail';

interface DashboardTieoutCardProps {
  company: Company;
  mesActualNombre: string;
}

export function DashboardTieoutCard({ company, mesActualNombre }: DashboardTieoutCardProps) {
  const [expanded, setExpanded] = useState(false);
  const ejercicio = company.currentYear;
  const periodo = company.currentPeriod;

  const {
    data: accounts = [],
    isLoading: loadingAcc,
    isError: errorAcc,
    isFetching: fetchingAcc,
    refetch: refetchAcc
  } = useQuery({
    queryKey: ['accounts', company.id, ejercicio, periodo],
    queryFn: () => apiClient.getAccounts(company.id, ejercicio, periodo),
    enabled: Boolean(company.id)
  });

  const {
    data: cfdis = [],
    isLoading: loadingCfdi,
    isError: errorCfdi,
    isFetching: fetchingCfdi,
    refetch: refetchCfdi
  } = useQuery({
    queryKey: ['cfdis', company.id],
    queryFn: () => apiClient.getCfdis(company.id),
    enabled: Boolean(company.id)
  });

  const {
    data: polizas = [],
    isLoading: loadingPol,
    isError: errorPol,
    isFetching: fetchingPol,
    refetch: refetchPol
  } = useQuery({
    // Año completo ('ALL'): el motor filtra por periodo y necesita 1..periodo para alertar cancelados/desfases.
    queryKey: ['polizas', company.id, ejercicio, 'ALL'],
    queryFn: () => apiClient.getPolizas(company.id, ejercicio, 'ALL'),
    enabled: Boolean(company.id)
  });

  const {
    data: diotReport,
    isLoading: loadingDiot,
    isError: errorDiot,
    isFetching: fetchingDiot,
    refetch: refetchDiot
  } = useQuery({
    queryKey: ['diot', company.id, ejercicio, periodo],
    queryFn: () => apiClient.getDiotReport(company.id, ejercicio, periodo),
    enabled: Boolean(company.id)
  });

  const isLoading = loadingAcc || loadingCfdi || loadingPol || loadingDiot;
  const isError = errorAcc || errorCfdi || errorPol || errorDiot;
  const isFetching = fetchingAcc || fetchingCfdi || fetchingPol || fetchingDiot;

  const handleRetry = () => {
    void Promise.all([refetchAcc(), refetchCfdi(), refetchPol(), refetchDiot()]);
  };

  const tieout = useMemo(
    () =>
      computeThreeWayTieout({
        company,
        ejercicio,
        periodo,
        cfdis,
        polizas,
        trialBalance: accounts,
        diotReport
      }),
    [company, ejercicio, periodo, cfdis, polizas, accounts, diotReport]
  );

  const hasTieoutActivity =
    polizas.some((p) => p.ejercicio === ejercicio && p.periodo === periodo) ||
    tieout.satAdd.pendingCfdisCount > 0 ||
    tieout.diot.suppliersCount > 0 ||
    tieout.causes.length > 0 ||
    [
      tieout.satAdd.ingresosNetos,
      tieout.satAdd.gastosNetos,
      tieout.satAdd.ivaTrasladado,
      tieout.satAdd.ivaAcreditable,
      tieout.contabilidad.ingresos401_402,
      tieout.contabilidad.gastos501_601,
      tieout.contabilidad.ivaCobrado208,
      tieout.contabilidad.ivaPagado118,
      tieout.contabilidad.bancos102Cargos,
      tieout.contabilidad.bancos102Abonos,
      tieout.diot.actosPagadosTotal
    ].some((v) => Math.abs(v) >= 0.01);

  const badgeTone = isLoading
    ? 'slate'
    : isError
      ? 'red'
      : !hasTieoutActivity
        ? 'slate'
        : tieout.status === 'VERDE'
          ? 'emerald'
          : tieout.status === 'AMARILLO'
            ? 'amber'
            : 'red';

  const statusLabel = isLoading
    ? 'Calculando amarre...'
    : isError
      ? 'Error al consultar amarre'
      : !hasTieoutActivity
        ? 'Sin movimientos en el periodo'
        : tieout.status === 'VERDE'
          ? 'Amarre 3-Vías Cuadrado ($0.00)'
          : tieout.status === 'AMARILLO'
            ? 'Amarre con Observaciones'
            : 'Discrepancia ADD ↔ Libros ↔ DIOT';

  const statusIcon = isLoading ? (
    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
  ) : isError ? (
    <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
  ) : !hasTieoutActivity ? (
    <Scale className="w-3.5 h-3.5" aria-hidden="true" />
  ) : tieout.status === 'VERDE' ? (
    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
  ) : tieout.status === 'AMARILLO' ? (
    <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
  ) : (
    <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
  );

  const deltaPills = [
    { label: 'Dif. Ing', value: tieout.deltas.deltaIngresos },
    { label: 'Dif. Gas', value: tieout.deltas.deltaGastos },
    { label: 'Dif. IVA Acred', value: tieout.deltas.deltaIvaAcreditable },
    { label: 'Dif. IVA Tras', value: tieout.deltas.deltaIvaTrasladado }
  ];

  return (
    <SectionCard
      className="overflow-hidden"
      icon={<Scale className="w-4 h-4" aria-hidden="true" />}
      iconTone="blue"
      title={`Amarre Integral 3-Vías (${mesActualNombre} ${ejercicio})`}
      badge={
        <span role="status" aria-live="polite" className="inline-flex">
          <StatusBadge tone={badgeTone} icon={statusIcon}>
            {statusLabel}
          </StatusBadge>
        </span>
      }
      subtitle={
        <>
          Cruce automático en pesos ($):{' '}
          <strong>
            SAT ADD (
            {(company.regimenFiscal || '601').slice(0, 3) !== '626' && (company.rfc || '').trim().length !== 13
              ? 'Devengado I/E · Flujo IVA'
              : 'Flujo PUE+REP neto NC'}
            )
          </strong>{' '}
          vs <strong>Contabilidad</strong> (401/501/601/208/118/102) vs <strong>DIOT</strong>.
        </>
      }
      actions={
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {!isLoading && !isError && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono tabular-nums min-w-0">
              {deltaPills.map((pill) => {
                const hasDiff = Math.abs(pill.value) >= 0.01;
                const isHigh = hasDiff && tieout.status === 'ROJO';
                const tone = !hasDiff ? 'slate' : isHigh ? 'red' : 'amber';
                return (
                  <StatusBadge
                    key={pill.label}
                    tone={tone}
                    shape="tag"
                    icon={
                      hasDiff ? (
                        <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      ) : undefined
                    }
                    className="tabular-nums"
                  >
                    {pill.label}: <strong>{formatCurrency(pill.value)}</strong>
                  </StatusBadge>
                );
              })}
            </div>
          )}

          <Button
            variant="secondary"
            size="sm"
            aria-expanded={expanded}
            aria-controls={expanded ? 'dashboard-tieout-detail' : undefined}
            onClick={() => setExpanded((prev) => !prev)}
            rightIcon={
              expanded ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )
            }
          >
            {expanded ? 'Ocultar detalle' : 'Ver detalle 3-Vías'}
          </Button>
        </div>
      }
      bodyClassName={!isError && !expanded ? 'hidden' : 'mt-4 space-y-4'}
    >
      {isError && (
        <AlertBanner
          tone="danger"
          action={
            <Button
              variant="danger-outline"
              size="sm"
              loading={isFetching}
              onClick={handleRetry}
              leftIcon={
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              }
            >
              {isFetching ? 'Reintentando...' : 'Reintentar'}
            </Button>
          }
        >
          No fue posible consultar todas las fuentes del amarre 3-Vías (Balanza, ADD, Pólizas o
          DIOT).
        </AlertBanner>
      )}

      {expanded && <DashboardTieoutDetail tieout={tieout} hasTieoutActivity={hasTieoutActivity} company={company} />}
    </SectionCard>
  );
}

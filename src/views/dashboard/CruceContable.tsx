import { AlertTriangle, ChevronDown, ChevronUp, RefreshCw, Scale } from 'lucide-react';
import { AlertBanner, Button, SectionCard, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { DashboardTieoutDetail } from './DashboardTieoutDetail';
import type { useCruceContable } from './DashboardTieoutCard';
import { c94 } from '../../components/ui/cls';

export function CruceContable(estado: ReturnType<typeof useCruceContable>) {
  const {
    company, mesActualNombre, expanded, setExpanded, ejercicio, isLoading, isError,
    isFetching, handleRetry, tieout, hasTieoutActivity, badgeTone, statusLabel, statusIcon,
    deltaPills
  } = estado;

  return (
    <SectionCard
      className="overflow-x-clip"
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
        <div className={c94}>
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

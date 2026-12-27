import { Link } from '@tanstack/react-router';
import { ArrowRight, FileCode2, ShieldAlert, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { Button, Kbd, SectionCard, StatusBadge, getButtonClasses } from '../../components/ui';
import { DashboardAuditCard } from './DashboardAuditCard';
import type { useControlesDeCierre } from './DashboardAuditBar';
import { ControlesDeSaldos } from './ControlesDeSaldos';

export function EstadoDeCierre(estado: ReturnType<typeof useControlesDeCierre>) {
  const {
    mesActualNombre, companyYear, kpis, pendingCfdis, isBatchAutoPolizaPending,
    isSingleAutoPolizaPending, onBatchAutoPoliza, isPeriodLocked, isReadOnly,
    isTruncatedPending, efosCount, addTone
  } = estado;

  return (
    <SectionCard
      icon={<Zap className="w-4 h-4" aria-hidden="true" />}
      iconTone="blue"
      title={`Auditoría y Tareas Prioritarias del Periodo (${mesActualNombre} ${companyYear})`}
      subtitle="Acceso directo en 1 clic a los módulos con comprobantes o partidas pendientes"
      actions={
        <Link
          to="/fiscal-bancos"
          search={{ tab: 'PADRON_RFC' }}
          title={
            efosCount > 0
              ? `Se detectaron ${efosCount} RFC(s) señalados en lista negra SAT Art. 69-B. Haz clic para auditar en Padrón RFC.`
              : 'Consultar Padrón RFC y verificación preventiva Lista 69-B del SAT'
          }
          className="inline-flex rounded-full shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
        >
          <StatusBadge
            tone={efosCount > 0 ? 'red' : 'slate'}
            icon={
              efosCount > 0 ? (
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
              )
            }
          >
            {efosCount > 0 ? `Alerta Art. 69-B: ${efosCount} EFOS` : 'Padrón Art. 69-B: 0 EFOS'}
          </StatusBadge>
        </Link>
      }
    >
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <DashboardAuditCard
          icon={FileCode2}
          title="CFDIs en Bóveda ADD"
          tone={addTone}
          badgeText={
            kpis.cfdisPendientesContabilizar > 0
              ? `${kpis.cfdisPendientesContabilizar} pendientes`
              : kpis.cfdisTotalesPeriodo === 0
              ? 'Sin CFDIs'
              : '100% Contabilizado'
          }
          description={
            kpis.cfdisPendientesContabilizar > 0 ? (
              <>
                Existen{' '}
                <strong className="font-mono tabular-nums text-slate-900">
                  {kpis.cfdisPendientesContabilizar}
                </strong>{' '}
                archivos XML esperando ser contabilizados en póliza.
                {isTruncatedPending && (
                  <span className="block mt-1 text-[11px] font-medium text-amber-900">
                    Mostrando {pendingCfdis.length} de {kpis.cfdisPendientesContabilizar} pendientes.
                  </span>
                )}
              </>
            ) : kpis.cfdisTotalesPeriodo === 0 ? (
              'Aún no hay archivos XML CFDI 4.0 registrados en este periodo contable.'
            ) : (
              'Todos los archivos XML CFDI 4.0 del periodo han sido transformados en pólizas cuadradas.'
            )
          }
          footerLeft={
            kpis.cfdisPendientesContabilizar >= 1 && pendingCfdis.length > 0 ? (
              <Button
                variant="primary"
                size="sm"
                loading={isBatchAutoPolizaPending}
                disabled={isBatchAutoPolizaPending || isSingleAutoPolizaPending || isPeriodLocked || isReadOnly}
                onClick={() => onBatchAutoPoliza(pendingCfdis.map((c) => c.id))}
                title={
                  isReadOnly
                    ? 'Modo solo lectura: no tienes permisos para generar pólizas'
                    : isPeriodLocked
                    ? 'Periodo cerrado con candado fiscal'
                    : isSingleAutoPolizaPending || isBatchAutoPolizaPending
                    ? 'Procesando generación de pólizas contables...'
                    : isTruncatedPending
                    ? `Generar pólizas del lote mostrado (${pendingCfdis.length} de ${kpis.cfdisPendientesContabilizar} pendientes)`
                    : `Generar pólizas de los ${pendingCfdis.length} archivos XML pendientes en 1 clic`
                }
                leftIcon={<Sparkles className="w-3 h-3" aria-hidden="true" />}
              >
                {isBatchAutoPolizaPending
                  ? 'Contabilizando...'
                  : `Contabilizar lote (${pendingCfdis.length})`}
              </Button>
            ) : (
              <span className="text-[11px] font-mono text-slate-600">
                Atajo: <Kbd>Alt+2</Kbd>
              </span>
            )
          }
          footerRight={
            <Link to="/add" className={getButtonClasses('secondary', 'sm')}>
              <span>Ir al ADD (Alt+2)</span>
              <ArrowRight className="w-3 h-3" aria-hidden="true" />
            </Link>
          }
        />

        <ControlesDeSaldos {...estado} />
      </div>
    </SectionCard>
  );
}

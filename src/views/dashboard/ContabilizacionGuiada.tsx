import { Link } from '@tanstack/react-router';
import { ArrowRight, Sparkles } from 'lucide-react';
import { Button, SectionCard, StatusBadge } from '../../components/ui';
import type { useComprobantesPendientes } from './DashboardAddAutomationSection';
import { PendientesDePoliza } from './PendientesDePoliza';
import { c0, c25 } from '../../components/ui/cls';

export function ContabilizacionGuiada(estado: ReturnType<typeof useComprobantesPendientes>) {
  const {
    pendingCfdis, isBatchPending, onBatchAutoPoliza, totalPending, isTruncated,
    isWriteSuppressed, isAnyPending
  } = estado;

  return (
    <SectionCard
      className="lg:col-span-7 flex flex-col min-w-0"
      headerClassName="pb-4 border-b border-slate-200"
      bodyClassName="flex-1"
      title="Contabilizador Automático ADD (CFDI 4.0)"
      badge={
        totalPending > 0 ? (
          <StatusBadge tone="amber" className={c0}>
            {totalPending} {totalPending === 1 ? 'pendiente' : 'pendientes'}
          </StatusBadge>
        ) : undefined
      }
      subtitle={
        <>
          Convierte tus archivos XML del SAT en pólizas cuadradas automáticamente sin captura manual
          {isTruncated && (
            <span className="ml-1.5 font-semibold text-amber-800">
              (Mostrando {pendingCfdis.length} de {totalPending} pendientes)
            </span>
          )}
        </>
      }
      actions={
        <>
          {pendingCfdis.length > 1 && !isWriteSuppressed && (
            <Button
              variant="secondary"
              size="sm"
              loading={isBatchPending}
              disabled={isAnyPending}
              title={
                isAnyPending
                  ? 'Procesando generación de pólizas contables...'
                  : isTruncated
                  ? `Contabilizar lote visible (${pendingCfdis.length} de ${totalPending} pendientes)`
                  : `Contabilizar lote de ${pendingCfdis.length} CFDIs pendientes`
              }
              onClick={() => onBatchAutoPoliza(pendingCfdis.map((c) => c.id))}
              leftIcon={<Sparkles className={c25} aria-hidden="true" />}
            >
              {isBatchPending ? 'Contabilizando...' : `Contabilizar lote (${pendingCfdis.length})`}
            </Button>
          )}
          <Link
            to="/add"
            className="text-xs font-semibold text-blue-700 hover:text-blue-900 inline-flex items-center gap-1"
          >
            Abrir ADD <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
        </>
      }
    >
      <PendientesDePoliza {...estado} />
    </SectionCard>
  );
}

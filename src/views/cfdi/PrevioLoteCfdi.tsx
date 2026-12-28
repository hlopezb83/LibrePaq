import { AlertTriangle, CheckCircle2, Layers, ShieldAlert, Sparkles } from 'lucide-react';
import { AlertBanner, Button, Checkbox, ModalShell, StatusBadge } from '../../components/ui';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { usePrevioLote } from './CfdiBatchPreviewModal';
import { c0, c137, c162, c193, c22, c25, c46, c8 } from '../../components/ui/cls';

const GROUPING_MODE_LABELS: Record<BatchPolizaGroupingMode, string> = {
  PER_CFDI: '1 póliza por CFDI',
  BY_DAY: 'Concentrada por día',
  BY_RFC: 'Concentrada por RFC',
  BY_NOMINA: 'Concentrada nómina'
};

export function PrevioLoteCfdi(estado: ReturnType<typeof usePrevioLote>) {
  const {
    isOpen, onClose, groupingMode, isPending, onConfirm, dialogRef, allowEfos69B,
    setAllowEfos69B, stats, segmentLabel, isWriteBlocked
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={onClose}
      titleId="cfdi-batch-preview-title"
      icon={<Sparkles className={c193} aria-hidden="true" />}
      title="Resumen de Contabilización en Lote"
      subtitle="Verifica las reglas aplicadas, alertas fiscales y agrupación antes de generar las pólizas."
      footer={
        <div className="flex items-center justify-end gap-2 w-full">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isPending}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={isPending}
            disabled={isPending || isWriteBlocked || stats.pendingCount === 0}
            leftIcon={<Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
            onClick={() => onConfirm({ ...(allowEfos69B ? { allowEfos69B: true } : {}) })}
          >
            {isPending ? 'Generando pólizas...' : 'Confirmar y Generar Pólizas'}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className={c162}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">CFDIs seleccionados</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {stats.totalSelected}
            </p>
            <p className={c8}>
              {stats.pendingCount} elegible(s) · {stats.alreadyPostedCount} contabilizado(s)
              {stats.excludedOtherCount > 0 ? ` · ${stats.excludedOtherCount} omitido(s)` : ''}
            </p>
          </div>
          <div className={c162}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Mapeo de cuentas</p>
            <div className="flex items-center gap-2 mt-1">
              <StatusBadge tone="emerald" className={c0}>
                {stats.matchedRuleCount} con regla
              </StatusBadge>
              <StatusBadge tone="slate" className={c0}>
                {stats.defaultMappingCount} por defecto
              </StatusBadge>
            </div>
            <p className={c137}>Reglas contables vs. catálogo base SAT</p>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 space-y-1.5 text-xs">
          <div className={c46}>
            <span className="text-slate-700 font-medium">Modo de agrupación:</span>
            <span className={c22}>{GROUPING_MODE_LABELS[groupingMode]}</span>
          </div>
          <div className={c46}>
            <span className="text-slate-700 font-medium flex items-center gap-1">
              <Layers className={c25} aria-hidden="true" />
              Segmento de negocio:
            </span>
            <span className={c22}>{segmentLabel}</span>
          </div>
        </div>

        {(stats.efosDefinitivoCount > 0 || stats.efosPresuntoCount > 0 || stats.cancelledCount > 0) && (
          <AlertBanner
            tone={stats.efosDefinitivoCount > 0 || stats.efosPresuntoCount > 0 ? 'danger' : 'warning'}
            icon={
              stats.efosDefinitivoCount > 0 || stats.efosPresuntoCount > 0 ? (
                <ShieldAlert className="w-4 h-4" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
              )
            }
          >
            <div className="space-y-1.5">
              <p className="font-semibold">
                Alertas: {stats.efosDefinitivoCount} EFOS DEFINITIVO (siempre bloqueados) · {stats.efosPresuntoCount} EFOS PRESUNTO · {stats.cancelledCount} cancelado(s) SAT (omitidos).
              </p>
              {stats.efosPresuntoCount > 0 && (
                <Checkbox
                  checked={allowEfos69B}
                  onChange={(checked) => setAllowEfos69B(checked)}
                  label="Autorizar contabilización de comprobantes EFOS 69-B PRESUNTO bajo mi responsabilidad"
                />
              )}
            </div>
          </AlertBanner>
        )}

        {stats.replacedCount > 0 && (
          <AlertBanner tone="info">
            {stats.replacedCount === 1 ? 'Se omite 1 REP con sustituto' : `Se omiten ${stats.replacedCount} REP con sustituto`} para evitar duplicar el cobro.
          </AlertBanner>
        )}
        {stats.pendingCount === 0 && (
          <AlertBanner tone="info" icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}>
            No hay comprobantes elegibles para contabilizar en la selección actual.
          </AlertBanner>
        )}
      </div>
    </ModalShell>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Layers, ShieldAlert, Sparkles } from 'lucide-react';
import { AlertBanner, Button, Checkbox, ModalShell, StatusBadge } from '../../components/ui';
import { accountingRulesClient } from '../../lib/accounting-rules-client';
import { resolveMatchingAccountingRule } from '../../shared/engine/auto-poliza.engine';
import { isZeroNetCfdi } from '../../shared/engine/auto-poliza-helpers';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import type { BusinessSegment, CfdiDocument } from '../../shared/types';

export interface CfdiBatchPreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  selectedCfdis: readonly CfdiDocument[];
  groupingMode: BatchPolizaGroupingMode;
  businessSegmentId: string;
  businessSegments: readonly BusinessSegment[];
  isPending: boolean;
  isPeriodLocked: boolean;
  isReadOnlyClient?: boolean;
  onConfirm: (opts: { allowEfos69B?: boolean }) => void;
}

const GROUPING_MODE_LABELS: Record<BatchPolizaGroupingMode, string> = {
  PER_CFDI: '1 póliza por CFDI',
  BY_DAY: 'Concentrada por día',
  BY_RFC: 'Concentrada por RFC',
  BY_NOMINA: 'Concentrada nómina'
};

export function CfdiBatchPreviewModal({
  isOpen,
  onClose,
  companyId,
  selectedCfdis,
  groupingMode,
  businessSegmentId,
  businessSegments,
  isPending,
  isPeriodLocked,
  isReadOnlyClient = false,
  onConfirm
}: CfdiBatchPreviewModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [allowEfos69B, setAllowEfos69B] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (isOpen && !dlg.open) {
      setAllowEfos69B(false);
      dlg.showModal();
    } else if (!isOpen && dlg.open) {
      dlg.close();
    }
  }, [isOpen]);

  const { data: rules = [] } = useQuery<AccountingRuleRecord[]>({
    queryKey: ['accounting-rules', companyId],
    queryFn: () => accountingRulesClient.listAccountingRules(companyId),
    enabled: isOpen && Boolean(companyId)
  });

  const stats = useMemo(() => {
    const eligiblePending = selectedCfdis.filter(
      (c) => !c.polizaId && c.statusSat !== 'CANCELADO' && c.tipoComprobante !== 'T' && !isZeroNetCfdi(c)
    );
    const alreadyPostedCount = selectedCfdis.filter((c) => Boolean(c.polizaId)).length;
    const cancelledCount = selectedCfdis.filter((c) => !c.polizaId && c.statusSat === 'CANCELADO').length;
    const excludedOtherCount =
      selectedCfdis.length - eligiblePending.length - alreadyPostedCount - cancelledCount;
    let matchedRuleCount = 0;
    for (const cfdi of eligiblePending) {
      if (resolveMatchingAccountingRule(cfdi, rules)) {
        matchedRuleCount += 1;
      }
    }
    const defaultMappingCount = eligiblePending.length - matchedRuleCount;
    const efosPresuntoCount = eligiblePending.filter(
      (c) => c.direction !== 'EMITIDO' && c.validacionEfos === 'PRESUNTO'
    ).length;
    const efosDefinitivoCount = eligiblePending.filter(
      (c) => c.direction !== 'EMITIDO' && c.validacionEfos === 'DEFINITIVO'
    ).length;
    return {
      totalSelected: selectedCfdis.length,
      pendingCount: eligiblePending.length,
      alreadyPostedCount,
      cancelledCount,
      excludedOtherCount,
      matchedRuleCount,
      defaultMappingCount,
      efosPresuntoCount,
      efosDefinitivoCount
    };
  }, [selectedCfdis, rules]);

  const segmentLabel = useMemo(() => {
    if (!businessSegmentId) return 'Sin segmento (General)';
    const seg = businessSegments.find((s) => s.id === businessSegmentId);
    return seg ? `${seg.code} — ${seg.name}` : 'Segmento seleccionado';
  }, [businessSegmentId, businessSegments]);

  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={onClose}
      titleId="cfdi-batch-preview-title"
      icon={<Sparkles className="w-5 h-5 text-blue-700" aria-hidden="true" />}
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
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">CFDIs seleccionados</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
              {stats.totalSelected}
            </p>
            <p className="text-[11px] text-slate-600">
              {stats.pendingCount} elegible(s) · {stats.alreadyPostedCount} contabilizado(s)
              {stats.excludedOtherCount > 0 ? ` · ${stats.excludedOtherCount} omitido(s)` : ''}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Mapeo de cuentas</p>
            <div className="flex items-center gap-2 mt-1">
              <StatusBadge tone="emerald" className="font-mono tabular-nums">
                {stats.matchedRuleCount} con regla
              </StatusBadge>
              <StatusBadge tone="slate" className="font-mono tabular-nums">
                {stats.defaultMappingCount} por defecto
              </StatusBadge>
            </div>
            <p className="text-[11px] text-slate-600 mt-1">Reglas contables vs. catálogo base SAT</p>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-700 font-medium">Modo de agrupación:</span>
            <span className="font-semibold text-slate-900">{GROUPING_MODE_LABELS[groupingMode]}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-700 font-medium flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
              Segmento de negocio:
            </span>
            <span className="font-semibold text-slate-900">{segmentLabel}</span>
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

        {stats.pendingCount === 0 && (
          <AlertBanner tone="info" icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}>
            No hay comprobantes elegibles para contabilizar en la selección actual.
          </AlertBanner>
        )}
      </div>
    </ModalShell>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { accountingRulesClient } from '../../lib/accounting-rules-client';
import { resolveMatchingAccountingRule } from '../../shared/engine/auto-poliza.engine';
import { isCfdiPendingForPoliza } from '../../lib/services/cfdi-filter';
import type { BatchPolizaGroupingMode } from '../../shared/engine/auto-poliza-types';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import type { BusinessSegment, CfdiDocument } from '../../shared/types';
import { PrevioLoteCfdi } from './PrevioLoteCfdi';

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

export function usePrevioLote({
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
    const eligiblePending = selectedCfdis.filter(isCfdiPendingForPoliza);
    const replacedCount = selectedCfdis.filter(c => c.repSustituto && !c.polizaId && c.statusSat !== 'CANCELADO').length;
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
      replacedCount,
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

  return {
    isOpen, onClose, groupingMode, isPending, onConfirm, dialogRef, allowEfos69B,
    setAllowEfos69B, stats, segmentLabel, isWriteBlocked
  };
}

export function CfdiBatchPreviewModal(props: CfdiBatchPreviewModalProps) {
  const estado = usePrevioLote(props);
  return <PrevioLoteCfdi {...estado} />;
}

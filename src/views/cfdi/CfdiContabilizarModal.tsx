import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { apiClient } from '../../lib/api-client';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';
import { registeredCounters } from './cfdiCuentasSugeridas';
import type { Account, BusinessSegment, CfdiDocument } from '../../shared/types';
import { formatSerieFolio } from '../../lib/services/cfdi-display.helpers';
import { detectCreditNoteOverApplied, filterCounterAccounts, resolveContabilizarLabels } from './cfdiContabilizarOptions';
import { useCfdiContabilizarRules, type PreviewMovementRow } from './useCfdiContabilizarRules';
import { ContabilizarCfdiContenido } from './ContabilizarCfdiContenido';

export type CfdiPreviewMovement = PreviewMovementRow;

export interface CfdiContabilizarModalProps {
  pilot?: boolean;
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  selectedCfdi: CfdiDocument | null;
  allCfdis?: readonly CfdiDocument[];
  onClose: () => void;
  operationAccountCode: string;
  setOperationAccountCode: (code: string) => void;
  counterAccountCode: string;
  setCounterAccountCode: (code: string) => void;
  affectableAccounts: Account[];
  businessSegments?: BusinessSegment[];
  previewMovements: CfdiPreviewMovement[];
  isPending: boolean;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onConfirm: (opts?: { deductiblePct?: number; allowEfos69B?: boolean; allowOverAppliedCredit?: boolean; dropCounterAccount?: boolean; businessSegmentId?: string }) => void;
}

export function useContabilizarCfdi({
  dialogRef, selectedCfdi, pilot = true, allCfdis, onClose, operationAccountCode, setOperationAccountCode,
  counterAccountCode, setCounterAccountCode, affectableAccounts, businessSegments,
  previewMovements, isPending, isPeriodLocked = false, isReadOnlyClient = false, onConfirm
}: CfdiContabilizarModalProps) {
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const submitLock = useSubmitLock();
  const [businessSegmentId, setBusinessSegmentId] = useState('');
  const [cancelWarningConfirmed, setCancelWarningConfirmed] = useState(false);
  const [allowOverAppliedCredit, setAllowOverAppliedCredit] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const initialOpCodeRef = useRef(operationAccountCode);
  const initialCounterCodeRef = useRef(counterAccountCode);
  const userEditedOpRef = useRef(false);
  const userEditedCounterRef = useRef(false);

  useEffect(() => {
    setBusinessSegmentId('');
    setCancelWarningConfirmed(false);
    setAllowOverAppliedCredit(false);
    setConfirmDiscard(false);
    userEditedOpRef.current = false;
    userEditedCounterRef.current = false;
    initialOpCodeRef.current = operationAccountCode;
    initialCounterCodeRef.current = counterAccountCode;
  }, [selectedCfdi?.id]);

  const handleRuleApplied = useCallback(
    (applied: { operationAccountCode?: string; counterAccountCode?: string }) => {
      if (!userEditedOpRef.current && applied.operationAccountCode !== undefined) {
        initialOpCodeRef.current = applied.operationAccountCode;
      }
      if (!userEditedCounterRef.current && applied.counterAccountCode !== undefined) {
        initialCounterCodeRef.current = applied.counterAccountCode;
      }
    },
    []
  );

  useEffect(() => {
    if (!isPending) submitLock.release();
  }, [isPending, selectedCfdi?.id, submitLock]);

  const isRelDoc = selectedCfdi?.tipoComprobante === 'E' || selectedCfdi?.tipoComprobante === 'P';
  const { data: fetchedSegments = [] } = useQuery({
    queryKey: ['business-segments', selectedCfdi?.companyId],
    queryFn: () => apiClient.listBusinessSegments(selectedCfdi!.companyId),
    enabled: Boolean(selectedCfdi?.companyId) && businessSegments === undefined
  });
  const activeSegments = useMemo(() => (businessSegments ?? fetchedSegments).filter((s) => s.isActive !== false), [businessSegments, fetchedSegments]);
  const {
    matchedRule, companyCfdis, isEfosWarning, isEfosBlocked, efosLevel, canOverrideEfos,
    efosConfirmed, setEfosConfirmed, allowEfos69B, dropBankCounter, relatedIsPpd,
    efosSituacionLabel, deductiblePct, hasExplicitDeductibleEdit, setDeductiblePct,
    rememberRule, setRememberRule, isSavingRule, effectivePreviewMovements, previewError, saveLearnedRuleIfEnabled
  } = useCfdiContabilizarRules({
    selectedCfdi, affectableAccounts, operationAccountCode, setOperationAccountCode,
    counterAccountCode, setCounterAccountCode, fallbackPreviewMovements: previewMovements,
    pilot, onRuleApplied: handleRuleApplied
  });
  const effectiveCfdis = allCfdis ?? companyCfdis;

  const selectedOpAccountId = useMemo(() => affectableAccounts.find((a) => a.code === operationAccountCode)?.id ?? '', [affectableAccounts, operationAccountCode]);
  const choices = useMemo(() => selectedCfdi && bankChoiceRequired(affectableAccounts)
    ? registeredCounters(selectedCfdi, affectableAccounts, relatedIsPpd)
    : null, [selectedCfdi, relatedIsPpd, affectableAccounts]);
  const counterAccounts = choices?.accounts ?? filterCounterAccounts(selectedCfdi, relatedIsPpd, affectableAccounts);
  const selectedCounterAccountId = (choices?.accounts ?? affectableAccounts).find(a => a.code === counterAccountCode)?.id ?? '';

  const totalCargos = effectivePreviewMovements.reduce((acc, m) => acc + (m.cargo || 0), 0);
  const totalAbonos = effectivePreviewMovements.reduce((acc, m) => acc + (m.abono || 0), 0);
  const diffCents = Math.abs(Math.round(totalCargos * 100) - Math.round(totalAbonos * 100));
  const isBalanced = effectivePreviewMovements.length > 0 && diffCents === 0;
  const isCancelled = selectedCfdi?.statusSat === 'CANCELADO';
  const isCancelEnProceso = Boolean(selectedCfdi && !isCancelled && /en proceso/i.test(selectedCfdi.estatusCancelacion ?? ''));
  const relatedCancelledPpd = useMemo(() => {
    if (!selectedCfdi || !isRelDoc) return [];
    const uuids = new Set([...(selectedCfdi.relatedDocs?.map((d) => d.idDocumento) ?? []), ...(selectedCfdi.uuidRelacionado ? [selectedCfdi.uuidRelacionado] : [])].map((u) => u.trim().toUpperCase()).filter(Boolean));
    return uuids.size === 0 ? [] : effectiveCfdis.filter((c) => uuids.has(c.uuid.trim().toUpperCase()) && c.statusSat === 'CANCELADO' && c.metodoPago === 'PPD');
  }, [selectedCfdi, isRelDoc, effectiveCfdis]);
  const overApplied = useMemo(() => detectCreditNoteOverApplied(selectedCfdi, effectiveCfdis), [selectedCfdi, effectiveCfdis]);
  const needsCancelConfirm = isCancelEnProceso || relatedCancelledPpd.length > 0;
  const isCancelConfirmBlocked = needsCancelConfirm && !cancelWarningConfirmed;
  const isOverAppliedBlocked = overApplied.exceeds && !allowOverAppliedCredit;
  const counterpartyRfc = selectedCfdi ? (selectedCfdi.direction === 'EMITIDO' ? selectedCfdi.receptorRfc : selectedCfdi.emisorRfc) : '';
  const folioDisplay = selectedCfdi ? formatSerieFolio(selectedCfdi.serie, selectedCfdi.folio) : 'S/F';

  const labels = resolveContabilizarLabels(selectedCfdi);
  const opLabel = choices && selectedCfdi?.tipoComprobante === 'N' ? 'Cuenta de nómina' : labels.opLabel;
  const counterLabel = choices?.label ?? labels.counterLabel;
  const isBusy = isPending || isSavingRule;
  const isDirty = Boolean(
    selectedCfdi &&
      (businessSegmentId !== '' || cancelWarningConfirmed || allowOverAppliedCredit || efosConfirmed ||
        hasExplicitDeductibleEdit || rememberRule ||
        (userEditedOpRef.current && operationAccountCode !== initialOpCodeRef.current) ||
        (userEditedCounterRef.current && counterAccountCode !== initialCounterCodeRef.current))
  );

  const forceClose = () => {
    setConfirmDiscard(false);
    onClose();
  };

  const handleRequestClose = () => {
    if (isBusy) return;
    if (isDirty) {
      setConfirmDiscard((prev) => !prev);
      return;
    }
    forceClose();
  };

  return {
    dialogRef, selectedCfdi, setOperationAccountCode, setCounterAccountCode,
    affectableAccounts, isPending, onConfirm, isWriteBlocked, submitLock, businessSegmentId,
    setBusinessSegmentId, cancelWarningConfirmed, setCancelWarningConfirmed,
    allowOverAppliedCredit, setAllowOverAppliedCredit, confirmDiscard, setConfirmDiscard,
    userEditedOpRef, userEditedCounterRef, activeSegments, matchedRule, isEfosWarning,
    isEfosBlocked, efosLevel, canOverrideEfos, efosConfirmed, setEfosConfirmed, allowEfos69B,
    dropBankCounter, efosSituacionLabel, deductiblePct, hasExplicitDeductibleEdit,
    setDeductiblePct, rememberRule, setRememberRule, isSavingRule, effectivePreviewMovements, previewError,
    saveLearnedRuleIfEnabled, selectedOpAccountId, counterAccounts, selectedCounterAccountId,
    totalCargos, totalAbonos, diffCents, isBalanced, isCancelled, isCancelEnProceso,
    relatedCancelledPpd, overApplied, needsCancelConfirm, isCancelConfirmBlocked,
    isOverAppliedBlocked, counterpartyRfc, folioDisplay, opLabel, counterLabel, isBusy,
    isDirty, forceClose, handleRequestClose
  };
}

export function CfdiContabilizarModal(props: CfdiContabilizarModalProps) {
  const estado = useContabilizarCfdi(props);
  return <ContabilizarCfdiContenido {...estado} />;
}

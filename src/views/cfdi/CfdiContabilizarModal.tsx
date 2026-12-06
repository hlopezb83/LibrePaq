import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldAlert, Sparkles } from 'lucide-react';
import { AccountPickerCombobox } from '../../components/account-picker/AccountPickerCombobox';
import { AlertBanner, Button, Checkbox, FormField, ModalShell, Select } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { ronda11Client } from '../../lib/clients/templates-segments.client';
import type { Account, BusinessSegment, CfdiDocument } from '../../shared/types';
import { formatSerieFolio } from './cfdiDisplayHelpers';
import { detectCreditNoteOverApplied, filterCounterAccounts, resolveContabilizarLabels } from './cfdiContabilizarOptions';
import { CfdiContabilizarSummaryStrip } from './CfdiContabilizarSummaryStrip';
import { CfdiEfosBanner } from './CfdiEfosBanner';
import { CfdiPolizaPreviewTable } from './CfdiPolizaPreviewTable';
import { CfdiRuleLearningBar } from './CfdiRuleLearningBar';
import { useCfdiContabilizarRules, type PreviewMovementRow } from './useCfdiContabilizarRules';

export type CfdiPreviewMovement = PreviewMovementRow;

export interface CfdiContabilizarModalProps {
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

export function CfdiContabilizarModal({
  dialogRef, selectedCfdi, allCfdis, onClose, operationAccountCode, setOperationAccountCode,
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
    queryFn: () => ronda11Client.listBusinessSegments(selectedCfdi!.companyId),
    enabled: Boolean(selectedCfdi?.companyId) && businessSegments === undefined
  });
  const activeSegments = useMemo(() => (businessSegments ?? fetchedSegments).filter((s) => s.isActive !== false), [businessSegments, fetchedSegments]);
  const {
    matchedRule, companyCfdis, isEfosWarning, isEfosBlocked, efosLevel, canOverrideEfos,
    efosConfirmed, setEfosConfirmed, allowEfos69B, dropBankCounter, relatedIsPpd,
    efosSituacionLabel, deductiblePct, hasExplicitDeductibleEdit, setDeductiblePct,
    rememberRule, setRememberRule, isSavingRule, effectivePreviewMovements, saveLearnedRuleIfEnabled
  } = useCfdiContabilizarRules({
    selectedCfdi, affectableAccounts, operationAccountCode, setOperationAccountCode,
    counterAccountCode, setCounterAccountCode, fallbackPreviewMovements: previewMovements,
    onRuleApplied: handleRuleApplied
  });
  const effectiveCfdis = allCfdis ?? companyCfdis;

  const selectedOpAccountId = useMemo(() => affectableAccounts.find((a) => a.code === operationAccountCode)?.id ?? '', [affectableAccounts, operationAccountCode]);
  const counterAccounts = useMemo(() => filterCounterAccounts(selectedCfdi, relatedIsPpd, affectableAccounts), [selectedCfdi, relatedIsPpd, affectableAccounts]);
  const selectedCounterAccountId = useMemo(() => affectableAccounts.find((a) => a.code === counterAccountCode)?.id ?? '', [affectableAccounts, counterAccountCode]);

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

  const { opLabel, counterLabel } = resolveContabilizarLabels(selectedCfdi);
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

  return (
    <ModalShell
      dialogRef={dialogRef} isOpen={Boolean(selectedCfdi)} onClose={handleRequestClose} deferClose={isDirty}
      maxWidth="3xl" titleId="modal-contabilizar-title" iconTone="blue"
      icon={<Sparkles className="w-5 h-5" aria-hidden="true" />}
      title="Contabilizador Automático CFDI 4.0 → Póliza"
      subtitle={
        selectedCfdi ? (
          <span className="inline-flex items-center gap-1.5 flex-wrap font-mono">
            <span>{folioDisplay} (Tipo {selectedCfdi.tipoComprobante}) • UUID:</span>
            <CopyableChip
              value={selectedCfdi.uuid}
              copyKey={`contabilizar-uuid-${selectedCfdi.id}`}
              ariaLabel={`Copiar UUID ${selectedCfdi.uuid}`}
            />
          </span>
        ) : undefined
      }
      busy={isBusy} closeLabel="Cerrar asistente" bodyClassName="space-y-3.5 scrollable-panel"
      footer={
        selectedCfdi ? (
          <>
            <Button variant="secondary" size="md" disabled={isBusy} onClick={handleRequestClose}>Cancelar</Button>
            <Button
              type="submit" form="cfdi-contabilizar-form" variant="primary" size="md" loading={isBusy}
              disabled={isWriteBlocked || isCancelled || isEfosBlocked || isCancelConfirmBlocked || isOverAppliedBlocked || isBusy || !isBalanced}
              title={
                isWriteBlocked ? 'Edición deshabilitada en periodo bloqueado o solo lectura'
                  : isCancelled ? 'Este CFDI está CANCELADO ante el SAT y no debe contabilizarse.'
                  : isEfosBlocked ? 'Contabilización bloqueada: contraparte en Lista 69-B SAT (EFOS). Un Presunto recibido requiere confirmación explícita.'
                  : isCancelConfirmBlocked ? 'Confirma la advertencia de cancelación para continuar.'
                  : isOverAppliedBlocked ? 'Confirma que deseas aplicar la Nota de Crédito por encima del saldo relacionado.'
                  : !isBalanced ? 'El asiento proyectado no tiene movimientos válidos o está descuadrado'
                  : undefined
              }
              leftIcon={<Sparkles className="w-4 h-4" aria-hidden="true" />}
            >
              {isBusy ? 'Generando Póliza...' : 'Confirmar y Generar Póliza'}
            </Button>
          </>
        ) : undefined
      }
    >
      {selectedCfdi && (
        <form
          id="cfdi-contabilizar-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (isWriteBlocked || isCancelled || isEfosBlocked || isCancelConfirmBlocked || isOverAppliedBlocked || isPending || isSavingRule || !isBalanced || !submitLock.tryAcquire()) return;
            try {
              await saveLearnedRuleIfEnabled();
              const isRep = selectedCfdi.tipoComprobante === 'P';
              const opts = {
                ...(isRep && !hasExplicitDeductibleEdit ? {} : { deductiblePct }),
                ...(allowEfos69B ? { allowEfos69B: true } : {}),
                ...(allowOverAppliedCredit ? { allowOverAppliedCredit: true } : {}),
                ...(dropBankCounter ? { dropCounterAccount: true } : {}),
                ...(businessSegmentId ? { businessSegmentId } : {})
              };
              onConfirm(Object.keys(opts).length > 0 ? opts : undefined);
            } catch (err) {
              submitLock.release();
              throw err;
            }
          }}
          className="space-y-3.5"
        >
          {confirmDiscard && (
            <AlertBanner
              tone="warning"
              action={
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => setConfirmDiscard(false)}>Seguir editando</Button>
                  <Button variant="danger" size="sm" onClick={forceClose}>Descartar y cerrar</Button>
                </div>
              }
            >
              <span className="font-semibold">Tienes cambios en la configuración de contabilización. ¿Deseas descartarlos y cerrar?</span>
            </AlertBanner>
          )}
          {isCancelled && (
            <AlertBanner tone="danger" icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />} title="Comprobante Cancelado ante el SAT">
              Este CFDI está CANCELADO ante el SAT y no debe contabilizarse.
            </AlertBanner>
          )}

          {needsCancelConfirm && (
            <AlertBanner tone="warning" icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />} title="Advertencia de Cancelación SAT">
              <div className="space-y-2">
                {isCancelEnProceso && <p>Este CFDI tiene estatus de cancelación &quot;{selectedCfdi.estatusCancelacion}&quot; ante el SAT.</p>}
                {relatedCancelledPpd.length > 0 && (
                  <p>Este {selectedCfdi.tipoComprobante === 'P' ? 'REP 2.0' : 'CFDI de Egreso'} referencia factura(s) PPD con estatus CANCELADO ({relatedCancelledPpd.map((c) => c.uuid.slice(0, 8)).join(', ')}).</p>
                )}
                <Checkbox id="cfdi-cancel-warn-confirm" checked={cancelWarningConfirmed} onChange={setCancelWarningConfirmed} disabled={isWriteBlocked} label="Confirmo que revisé la advertencia y deseo contabilizar este comprobante" />
              </div>
            </AlertBanner>
          )}
          {overApplied.exceeds && (
            <AlertBanner tone="warning" icon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />} title="Nota de Crédito excede saldo relacionado">
              <div className="space-y-2">
                <p>Esta Nota de Crédito (${overApplied.ncTotalMxn.toFixed(2)} MXN) supera el saldo relacionado{overApplied.saldoRefMxn ? ` ($${overApplied.saldoRefMxn.toFixed(2)} MXN)` : ''}.</p>
                <Checkbox id="cfdi-over-applied-confirm" checked={allowOverAppliedCredit} onChange={setAllowOverAppliedCredit} disabled={isWriteBlocked} label="Confirmo aplicar la Nota de Crédito aunque supere el saldo relacionado" />
              </div>
            </AlertBanner>
          )}

          {isEfosWarning && (
            <CfdiEfosBanner
              direction={selectedCfdi.direction} rfc={counterpartyRfc} situacionLabel={efosSituacionLabel}
              level={efosLevel} canOverride={canOverrideEfos} confirmed={efosConfirmed}
              onConfirmedChange={setEfosConfirmed} disabled={isWriteBlocked}
            />
          )}

          {selectedCfdi.tipoComprobante === 'P' && (
            <AlertBanner tone="blue" title="REP 2.0 (Complemento de Pago):">
              este asiento liquida el saldo pendiente PPD y reclasifica el IVA efectivamente
              pagado/cobrado del periodo.
            </AlertBanner>
          )}

          <CfdiContabilizarSummaryStrip selectedCfdi={selectedCfdi} />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label={opLabel} htmlFor="auto-op-account">
              <AccountPickerCombobox
                id="auto-op-account"
                disabled={isWriteBlocked}
                accounts={affectableAccounts}
                value={selectedOpAccountId}
                ariaLabel={opLabel}
                onChange={(accountId) => {
                  if (isWriteBlocked) return;
                  const found = affectableAccounts.find((a) => a.id === accountId);
                  if (found) {
                    userEditedOpRef.current = true;
                    setOperationAccountCode(found.code);
                  }
                }}
              />
            </FormField>

            <FormField label={counterLabel} htmlFor="auto-counter-account">
              <AccountPickerCombobox
                id="auto-counter-account"
                disabled={isWriteBlocked}
                accounts={counterAccounts}
                value={selectedCounterAccountId}
                ariaLabel={counterLabel}
                onChange={(accountId) => {
                  if (isWriteBlocked) return;
                  const found = affectableAccounts.find((a) => a.id === accountId);
                  if (found) {
                    userEditedCounterRef.current = true;
                    setCounterAccountCode(found.code);
                  }
                }}
              />
            </FormField>
          </div>

          {activeSegments.length > 0 && (
            <FormField label="Segmento de negocio (opcional)" htmlFor="auto-business-segment">
              <Select
                id="auto-business-segment"
                size="sm"
                disabled={isWriteBlocked}
                value={businessSegmentId}
                onChange={(e) => setBusinessSegmentId(e.target.value)}
              >
                <option value="">-- Sin segmento --</option>
                {activeSegments.map((s) => (
                  <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
                ))}
              </Select>
            </FormField>
          )}

          {selectedCfdi.tipoComprobante !== 'P' && (
            <CfdiRuleLearningBar
              direction={selectedCfdi.direction} counterpartyRfc={counterpartyRfc} matchedRule={matchedRule}
              deductiblePct={deductiblePct} setDeductiblePct={setDeductiblePct}
              rememberRule={rememberRule} setRememberRule={setRememberRule} disabled={isWriteBlocked}
            />
          )}

          <CfdiPolizaPreviewTable
            effectivePreviewMovements={effectivePreviewMovements} totalCargos={totalCargos}
            totalAbonos={totalAbonos} diffCents={diffCents} isBalanced={isBalanced}
          />
        </form>
      )}
    </ModalShell>
  );
}

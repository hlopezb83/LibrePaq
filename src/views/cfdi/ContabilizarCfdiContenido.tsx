import { ShieldAlert, Sparkles } from 'lucide-react';
import { AlertBanner, Button, Checkbox, FormField, ModalShell, Select } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { CfdiContabilizarSummaryStrip } from './CfdiContabilizarSummaryStrip';
import { CfdiEfosBanner } from './CfdiEfosBanner';
import { CfdiPolizaPreviewTable } from './CfdiPolizaPreviewTable';
import { CfdiRuleLearningBar } from './CfdiRuleLearningBar';
import type { useContabilizarCfdi } from './CfdiContabilizarModal';
import { CuentasCfdi } from './CuentasCfdi';
import { RepSustituto } from './RepSustituto';
import { c6 } from '../../components/ui/cls';

export function ContabilizarCfdiContenido(estado: ReturnType<typeof useContabilizarCfdi>) {
  const {
    dialogRef, selectedCfdi, isPending, onConfirm, isWriteBlocked, submitLock,
    businessSegmentId, setBusinessSegmentId, cancelWarningConfirmed,
    setCancelWarningConfirmed, allowOverAppliedCredit, setAllowOverAppliedCredit,
    confirmDiscard, setConfirmDiscard, activeSegments, matchedRule, isEfosWarning,
    isEfosBlocked, efosLevel, canOverrideEfos, efosConfirmed, setEfosConfirmed, allowEfos69B,
    dropBankCounter, efosSituacionLabel, deductiblePct, hasExplicitDeductibleEdit,
    setDeductiblePct, rememberRule, setRememberRule, isSavingRule, effectivePreviewMovements,
    saveLearnedRuleIfEnabled, totalCargos, totalAbonos, diffCents, isBalanced, isCancelled,
    isCancelEnProceso, relatedCancelledPpd, overApplied, needsCancelConfirm,
    isCancelConfirmBlocked, isOverAppliedBlocked, counterpartyRfc, folioDisplay, isBusy,
    isDirty, forceClose, handleRequestClose
  } = estado;

  if (selectedCfdi?.repSustituto) return (
    <ModalShell dialogRef={dialogRef} isOpen onClose={forceClose}
      titleId="modal-contabilizar-title" title="Revisión de sustitución de REP">
      <RepSustituto row={selectedCfdi} detail onOpen={forceClose} />
    </ModalShell>
  );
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
                <div className={c6}>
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

          <CuentasCfdi estado={estado} />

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

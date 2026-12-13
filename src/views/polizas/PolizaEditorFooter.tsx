import React, { useEffect, useState } from 'react';
import { AlertCircle, BookmarkPlus, CheckCircle2, Info, Lock, Scale, X } from 'lucide-react';
import { Button, IconButton, InlineConfirm, Input, Kbd, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';

interface PolizaEditorFooterProps {
  isBalanced: boolean;
  totalCargos: number;
  totalAbonos: number;
  difference: number;
  missingAccountCount?: number;
  isPendingSave: boolean;
  isPeriodLocked: boolean;
  editingPolizaId: string | null;
  submitButtonRef: React.RefObject<HTMLButtonElement | null>;
  autoBalanceDifference: () => void;
  onSaveAsTemplate?: (name: string) => Promise<void>;
  isSavingTemplate?: boolean;
  confirmDiscard?: boolean;
  onConfirmDiscard?: () => void;
  onCancelDiscard?: () => void;
  onCancel: () => void;
}

export function PolizaEditorFooter({
  isBalanced,
  totalCargos,
  totalAbonos,
  difference,
  missingAccountCount = 0,
  isPendingSave,
  isPeriodLocked,
  editingPolizaId,
  submitButtonRef,
  autoBalanceDifference,
  onSaveAsTemplate,
  isSavingTemplate = false,
  confirmDiscard,
  onConfirmDiscard,
  onCancelDiscard,
  onCancel
}: PolizaEditorFooterProps) {
  const [namingTemplate, setNamingTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');
  useEffect(() => {
    setNamingTemplate(false);
    setTemplateName('');
  }, [editingPolizaId]);
  const isEmpty = totalCargos === 0 && totalAbonos === 0;
  const isRealDiscrepancy = !isBalanced && !isEmpty;

  const handleSaveTemplate = async () => {
    if (!onSaveAsTemplate || isPendingSave || isSavingTemplate || !templateName.trim()) return;
    try {
      await onSaveAsTemplate(templateName.trim());
      setTemplateName('');
      setNamingTemplate(false);
    } catch {
      // Error already notified by mutation/caller; keep inline input open
    }
  };

  return (
    <div className="w-full flex flex-wrap items-center justify-between gap-2.5 text-xs">
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="flex-1 flex flex-wrap items-center gap-2 min-w-[min(260px,100%)]"
      >
        {isBalanced ? (
          <>
            <StatusBadge
              tone="emerald"
              icon={<CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Póliza Cuadrada
            </StatusBadge>
            <span className="flex min-w-0 flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-slate-600 font-mono tabular-nums">
              <span className="whitespace-nowrap">Cargos: {formatCurrency(totalCargos)}</span>
              <span className="whitespace-nowrap">Abonos: {formatCurrency(totalAbonos)}</span>
              <span className="whitespace-nowrap">Dif: {formatCurrency(difference)}</span>
            </span>
          </>
        ) : isEmpty ? (
          <>
            <StatusBadge
              tone="blue"
              icon={<Info className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              En Captura
            </StatusBadge>
            <span className="text-[11px] text-slate-600 font-mono tabular-nums truncate">
              Sumas Iguales: Cargos $0.00 • Abonos $0.00
            </span>
          </>
        ) : (
          <>
            <StatusBadge
              tone="amber"
              icon={<AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />}
              className="font-mono tabular-nums"
            >
              Descuadre {formatCurrency(Math.abs(difference))} ({difference > 0 ? 'Falta Haber' : 'Falta Debe'})
            </StatusBadge>
            <span className="text-[11px] text-slate-600 font-mono tabular-nums truncate">
              Pulsa <Kbd className="bg-white!">=</Kbd> para cuadrar
            </span>
          </>
        )}
        {missingAccountCount > 0 && (
          <StatusBadge
            tone="amber"
            icon={<AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />}
            className="font-mono tabular-nums"
          >
            {missingAccountCount}{' '}
            {missingAccountCount === 1 ? 'renglón con importe sin cuenta' : 'renglones con importe sin cuenta'}
          </StatusBadge>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 shrink-0 w-full sm:w-auto min-w-0">
        {confirmDiscard ? (
          <InlineConfirm
            tone="danger"
            message={editingPolizaId ? '¿Descartar cambios?' : '¿Descartar borrador?'}
            confirmLabel="Sí, descartar"
            cancelLabel="Seguir editando"
            ariaLabel="Confirmar descarte de cambios"
            onConfirm={() => onConfirmDiscard?.()}
            onCancel={() => onCancelDiscard?.()}
          />
        ) : (
          <>
            {onSaveAsTemplate && !isPeriodLocked && !isEmpty && (
              namingTemplate ? (
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && !isPendingSave && !isSavingTemplate) {
                      e.preventDefault();
                      e.stopPropagation();
                      setNamingTemplate(false);
                    }
                  }}
                >
                  <Input
                    size="sm"
                    type="text"
                    autoFocus
                    disabled={isPendingSave || isSavingTemplate}
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        await handleSaveTemplate();
                      }
                    }}
                    placeholder="Nombre plantilla..."
                    aria-label="Nombre de la pre-póliza"
                    className="w-full sm:w-40!"
                  />
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isPendingSave || isSavingTemplate || !templateName.trim()}
                    loading={isSavingTemplate}
                    title={!templateName.trim() ? 'Captura un nombre para la plantilla' : undefined}
                    onClick={() => void handleSaveTemplate()}
                  >
                    Guardar
                  </Button>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    disabled={isPendingSave || isSavingTemplate}
                    ariaLabel="Cancelar guardado como plantilla"
                    onClick={() => setNamingTemplate(false)}
                    icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
                  />
                </div>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={isPendingSave}
                  title="Guardar las partidas actuales como pre-póliza reutilizable"
                  onClick={() => setNamingTemplate(true)}
                  leftIcon={<BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Guardar como plantilla
                </Button>
              )
            )}
            {isRealDiscrepancy && (
              <Button
                variant="secondary"
                size="sm"
                disabled={isPendingSave}
                title="Igualar Cargos y Abonos automáticamente (Atajo: =)"
                onClick={autoBalanceDifference}
                className="bg-amber-50! border-amber-300! text-amber-900! hover:bg-amber-100!"
                leftIcon={<Scale className="w-3.5 h-3.5" aria-hidden="true" />}
              >
                Cuadrar
              </Button>
            )}

            <Button
              variant="secondary"
              size="md"
              disabled={isPendingSave}
              title="Cerrar editor sin guardar cambios (Esc)"
              onClick={onCancel}
            >
              Cancelar
            </Button>

            <Button
              ref={submitButtonRef}
              type="submit"
              form="poliza-form"
              variant="primary"
              size="md"
              loading={isPendingSave}
              disabled={!isBalanced || missingAccountCount > 0 || isPendingSave || isPeriodLocked}
              title={
                isPeriodLocked
                  ? 'Periodo fiscal bloqueado ante el SAT'
                  : missingAccountCount > 0
                  ? `${missingAccountCount} ${missingAccountCount === 1 ? 'renglón con importe sin cuenta contable' : 'renglones con importe sin cuenta contable'}`
                  : isEmpty
                  ? 'Captura al menos dos partidas mayores a $0.00'
                  : !isBalanced
                  ? `Póliza descuadrada (Diferencia de ${formatCurrency(Math.abs(difference))})`
                  : editingPolizaId
                  ? 'Guardar cambios de la póliza (Ctrl+Enter)'
                  : 'Guardar y aplicar póliza (Ctrl+Enter)'
              }
              aria-label={
                isPendingSave
                  ? 'Guardando póliza contable'
                  : isPeriodLocked
                  ? 'Periodo bloqueado ante el SAT'
                  : missingAccountCount > 0
                  ? `${missingAccountCount} ${missingAccountCount === 1 ? 'renglón con importe sin cuenta contable' : 'renglones con importe sin cuenta contable'}`
                  : isEmpty
                  ? 'Captura al menos dos partidas mayores a $0.00'
                  : !isBalanced
                  ? `Póliza descuadrada por ${formatCurrency(Math.abs(difference))}`
                  : editingPolizaId
                  ? 'Guardar cambios de la póliza'
                  : 'Guardar y aplicar póliza'
              }
              leftIcon={
                isPeriodLocked ? (
                  <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                )
              }
              className="whitespace-normal sm:whitespace-nowrap"
            >
              <span>
                {isPendingSave ? (
                  'Guardando...'
                ) : isPeriodLocked ? (
                  'Periodo Bloqueado'
                ) : editingPolizaId ? (
                  'Guardar Cambios'
                ) : (
                  <>
                    Guardar y Aplicar{' '}
                    <span className="hidden md:inline font-normal opacity-90">(Ctrl+Enter)</span>
                  </>
                )}
              </span>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

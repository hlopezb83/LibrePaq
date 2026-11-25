import { useEffect, useRef } from 'react';
import type React from 'react';
import { Button, type ButtonVariant } from './Button';

export interface InlineConfirmProps {
  message?: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  busy?: boolean;
  ariaLabel?: string;
  className?: string;
}

const CONTAINER_TONES = {
  danger: 'bg-red-50 border-red-200 text-red-950',
  warning: 'bg-amber-50 border-amber-300 text-amber-950',
  primary: 'bg-blue-50 border-blue-200 text-blue-950'
} as const;

const CONFIRM_VARIANT: Record<NonNullable<InlineConfirmProps['tone']>, ButtonVariant> = {
  danger: 'danger',
  warning: 'primary',
  primary: 'primary'
};

/**
 * Confirmación destructiva o sensible en línea para filas de tabla.
 * Mantiene orden simétrico `[Cancelar] [Confirmar]`, foco inicial seguro en Cancelar y `Escape` encapsulado.
 */
export function InlineConfirm({
  message,
  onConfirm,
  onCancel,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Cancelar',
  tone = 'danger',
  busy = false,
  ariaLabel = 'Confirmar acción',
  className = ''
}: InlineConfirmProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  return (
    <div
      role="alertdialog"
      aria-label={ariaLabel}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
      className={`inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-xl border ${CONTAINER_TONES[tone]} ${className}`.trim()}
    >
      {message && <span className="text-[11px] font-semibold mr-0.5">{message}</span>}
      <Button ref={cancelRef} type="button" variant="secondary" size="sm" disabled={busy} onClick={onCancel}>
        {cancelLabel}
      </Button>
      <Button
        type="button"
        variant={CONFIRM_VARIANT[tone]}
        size="sm"
        loading={busy}
        onClick={onConfirm}
        className={tone === 'warning' ? 'bg-amber-700! hover:bg-amber-800!' : ''}
      >
        {confirmLabel}
      </Button>
    </div>
  );
}

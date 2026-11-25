import { useId } from 'react';
import type React from 'react';
import { EmptyState, type EmptyStateTone } from './EmptyState';

export interface TableShellProps {
  caption: React.ReactNode;
  stickyHeader?: boolean;
  isEmpty?: boolean;
  emptyState?: React.ReactNode;
  emptyTitle?: React.ReactNode;
  emptyDescription?: React.ReactNode;
  emptyIcon?: React.ReactNode;
  emptyTone?: EmptyStateTone;
  emptyActions?: React.ReactNode;
  className?: string;
  tableClassName?: string;
  children: React.ReactNode;
}

/**
 * Contenedor accesible de tabla financiera con región enfocable por teclado, `<caption>` visualmente oculta,
 * cabeceras pegajosas opcionales y respaldo `EmptyState`.
 */
export function TableShell({
  caption,
  stickyHeader = false,
  isEmpty = false,
  emptyState,
  emptyTitle = 'Sin registros para mostrar',
  emptyDescription,
  emptyIcon,
  emptyTone = 'slate',
  emptyActions,
  className = '',
  tableClassName = '',
  children
}: TableShellProps) {
  const captionId = useId();

  if (isEmpty) {
    return (
      <div className={className}>
        {emptyState ?? (
          <EmptyState
            icon={emptyIcon}
            tone={emptyTone}
            title={emptyTitle}
            description={emptyDescription}
            actions={emptyActions}
          />
        )}
      </div>
    );
  }

  return (
    <div
      tabIndex={0}
      role="region"
      aria-labelledby={captionId}
      className={`overflow-x-auto ${className}`.trim()}
    >
      <table className={`w-full text-left border-collapse ${stickyHeader ? 'erp-sticky-table' : ''} ${tableClassName}`.trim()}>
        <caption id={captionId} className="visually-hidden">
          {caption}
        </caption>
        {children}
      </table>
    </div>
  );
}

import { useId } from 'react';
import type React from 'react';
import { EmptyState, type EmptyStateTone } from './EmptyState';

export interface TableShellProps {
  caption: React.ReactNode;
  stickyHeader?: boolean;
  maxHeightClassName?: string;
  isEmpty?: boolean;
  emptyState?: React.ReactNode;
  emptyTitle?: React.ReactNode;
  emptyDescription?: React.ReactNode;
  emptyIcon?: React.ReactNode;
  emptyTone?: EmptyStateTone;
  emptyActions?: React.ReactNode;
  scrollContainerRef?: React.Ref<HTMLDivElement>;
  className?: string;
  tableClassName?: string;
  children: React.ReactNode;
}

/**
 * Contenedor accesible de tabla financiera con región enfocable por teclado, `<caption>` visualmente oculta,
 * cabeceras pegajosas con scroll vertical controlado y respaldo `EmptyState`.
 */
export function TableShell({
  caption,
  stickyHeader = false,
  maxHeightClassName,
  isEmpty = false,
  emptyState,
  emptyTitle = 'Sin registros para mostrar',
  emptyDescription,
  emptyIcon,
  emptyTone = 'slate',
  emptyActions,
  scrollContainerRef,
  className = '',
  tableClassName = '',
  children
}: TableShellProps) {
  const captionId = useId();
  const hasCustomMaxH = /\bmax-h-/.test(className);
  const resolvedMaxHeight = maxHeightClassName ?? (stickyHeader && !hasCustomMaxH ? 'max-h-[70vh]' : '');
  const stickyContainerClass = stickyHeader ? `${resolvedMaxHeight} overflow-y-auto`.trim() : '';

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
      ref={scrollContainerRef}
      tabIndex={0}
      role="region"
      aria-labelledby={captionId}
      className={`erp-table-region overflow-x-auto ${stickyContainerClass} ${className}`.trim()}
    >
      <table
        className={`w-full text-left border-collapse ${stickyHeader ? 'erp-sticky-table' : ''} ${tableClassName}`.trim()}
      >
        <caption id={captionId} className="visually-hidden">
          {caption}
        </caption>
        {children}
      </table>
    </div>
  );
}

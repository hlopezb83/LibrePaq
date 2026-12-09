import { useEffect, type RefObject } from 'react';

export type FloatingPopoverPlacement = 'bottom-start' | 'top-end';

export interface FloatingPopoverMetrics {
  triggerRect: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth: number;
  popoverHeight: number;
  placement: FloatingPopoverPlacement;
  offset: number;
  viewportPadding: number;
}

export interface UseFloatingPopoverPositionOptions {
  triggerRef: RefObject<HTMLElement | null>;
  popoverRef: RefObject<HTMLElement | null>;
  isOpen: boolean;
  placement?: FloatingPopoverPlacement;
  offset?: number;
  viewportPadding?: number;
  fallbackWidth?: number | ((viewportWidth: number, viewportPadding: number) => number);
  fallbackHeight?: number;
}

/**
 * Calcula las coordenadas fijas (`left`, `top`) de un popover flotante respecto a su disparador,
 * volteando automáticamente arriba/abajo cuando no cabe en el viewport.
 */
export function computeFloatingPopoverCoordinates({
  triggerRect,
  viewportWidth,
  viewportHeight,
  popoverWidth,
  popoverHeight,
  placement,
  offset,
  viewportPadding
}: FloatingPopoverMetrics): { left: number; top: number } {
  const desiredLeft =
    placement === 'top-end' ? triggerRect.right - popoverWidth : triggerRect.left;
  const left = Math.max(
    viewportPadding,
    Math.min(desiredLeft, viewportWidth - popoverWidth - viewportPadding)
  );

  let top: number;
  if (placement === 'top-end') {
    const fitsAbove = triggerRect.top - offset - popoverHeight >= viewportPadding;
    top = fitsAbove
      ? triggerRect.top - popoverHeight - offset
      : Math.max(
          viewportPadding,
          Math.min(triggerRect.bottom + offset, viewportHeight - popoverHeight - viewportPadding)
        );
  } else {
    const fitsBelow = triggerRect.bottom + offset + popoverHeight <= viewportHeight - viewportPadding;
    top = fitsBelow
      ? triggerRect.bottom + offset
      : Math.max(viewportPadding, triggerRect.top - popoverHeight - offset);
  }

  return {
    left: Math.round(left),
    top: Math.round(top)
  };
}

/**
 * Fallback de posicionamiento para Popover API nativa en navegadores sin CSS Anchor Positioning
 * (`CSS.supports('position-area: ...')`). Mide con `getBoundingClientRect()` en `beforetoggle`,
 * re-mide en `requestAnimationFrame` y actualiza en `scroll` (capture) y `resize` mientras está abierto.
 */
export function useFloatingPopoverPosition({
  triggerRef,
  popoverRef,
  isOpen,
  placement = 'bottom-start',
  offset,
  viewportPadding = 12,
  fallbackWidth,
  fallbackHeight = 320
}: UseFloatingPopoverPositionOptions): void {
  const resolvedOffset = offset ?? (placement === 'top-end' ? 8 : 4);

  useEffect(() => {
    const popoverEl = popoverRef.current;
    if (!popoverEl) return;

    const anchorArea = placement === 'top-end' ? 'block-start' : 'block-end';
    const supportsAnchor =
      typeof CSS !== 'undefined' &&
      typeof CSS.supports === 'function' &&
      CSS.supports(`position-area: ${anchorArea}`);
    if (supportsAnchor) return;

    const positionPopover = () => {
      const triggerEl = triggerRef.current;
      if (!triggerEl) return;

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const resolvedFallbackWidth =
        typeof fallbackWidth === 'function'
          ? fallbackWidth(vw, viewportPadding)
          : (fallbackWidth ?? 200);
      const estWidth = popoverEl.offsetWidth > 0 ? popoverEl.offsetWidth : resolvedFallbackWidth;
      const estHeight = popoverEl.offsetHeight > 0 ? popoverEl.offsetHeight : fallbackHeight;

      const { left, top } = computeFloatingPopoverCoordinates({
        triggerRect: triggerEl.getBoundingClientRect(),
        viewportWidth: vw,
        viewportHeight: vh,
        popoverWidth: estWidth,
        popoverHeight: estHeight,
        placement,
        offset: resolvedOffset,
        viewportPadding
      });

      popoverEl.style.position = 'fixed';
      popoverEl.style.inset = 'auto';
      popoverEl.style.margin = '0';
      popoverEl.style.left = `${left}px`;
      popoverEl.style.top = `${top}px`;
    };

    const handleBeforeToggle = (event: Event) => {
      const toggleEvent = event as Event & { newState?: string };
      if (toggleEvent.newState !== 'open') return;
      positionPopover();
      requestAnimationFrame(() => {
        if (popoverEl.matches?.(':popover-open')) {
          positionPopover();
        }
      });
    };

    popoverEl.addEventListener('beforetoggle', handleBeforeToggle);

    if (isOpen) {
      positionPopover();
      window.addEventListener('scroll', positionPopover, true);
      window.addEventListener('resize', positionPopover);
    }

    return () => {
      popoverEl.removeEventListener('beforetoggle', handleBeforeToggle);
      if (isOpen) {
        window.removeEventListener('scroll', positionPopover, true);
        window.removeEventListener('resize', positionPopover);
      }
    };
  }, [
    triggerRef,
    popoverRef,
    isOpen,
    placement,
    resolvedOffset,
    viewportPadding,
    fallbackWidth,
    fallbackHeight
  ]);
}

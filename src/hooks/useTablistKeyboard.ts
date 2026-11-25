import type React from 'react';

function findNextEnabledIndex<T extends string>(
  tabs: ReadonlyArray<{ id: T; disabled?: boolean }>,
  startIdx: number,
  step: 1 | -1
): number {
  for (let offset = 1; offset <= tabs.length; offset += 1) {
    const candidate = (startIdx + offset * step + tabs.length) % tabs.length;
    if (!tabs[candidate]?.disabled) return candidate;
  }
  return -1;
}

/**
 * Navegación WAI-ARIA estándar para barras de pestañas (ArrowLeft/Right/Home/End).
 * Omite pestañas con `disabled: true`, actualiza la pestaña activa y traslada el foco al botón correspondiente.
 */
export function handleTablistKeyDown<T extends string>(
  e: React.KeyboardEvent<HTMLElement>,
  tabs: ReadonlyArray<{ id: T; disabled?: boolean }>,
  activeId: T,
  onSelect: (id: T) => void,
  idPrefix: string
): void {
  const idx = tabs.findIndex((t) => t.id === activeId);
  if (idx === -1 || tabs.length === 0) return;

  let nextIdx = -1;
  if (e.key === 'ArrowRight') nextIdx = findNextEnabledIndex(tabs, idx, 1);
  else if (e.key === 'ArrowLeft') nextIdx = findNextEnabledIndex(tabs, idx, -1);
  else if (e.key === 'Home') nextIdx = tabs.findIndex((t) => !t.disabled);
  else if (e.key === 'End') {
    for (let i = tabs.length - 1; i >= 0; i -= 1) {
      if (!tabs[i]?.disabled) {
        nextIdx = i;
        break;
      }
    }
  } else return;

  if (nextIdx === -1) return;

  e.preventDefault();
  const nextTab = tabs[nextIdx];
  if (!nextTab || nextTab.disabled) return;
  onSelect(nextTab.id);

  requestAnimationFrame(() => {
    const el = document.getElementById(`${idPrefix}${nextTab.id}`);
    el?.focus();
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

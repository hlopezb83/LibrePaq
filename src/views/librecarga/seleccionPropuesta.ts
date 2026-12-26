import type { ReviewDraft } from './Revision';

// Volver a abrir la fila en revisión conserva su borrador. Otra fila inicia una revisión limpia.
export function selectProposal(current: string | undefined, next: string, focus: () => void,
  setDraft: (value: ReviewDraft | undefined) => void, setSelected: (value: string) => void) {
  if (current === next) {
    focus();
    return;
  }
  setDraft(undefined);
  setSelected(next);
}

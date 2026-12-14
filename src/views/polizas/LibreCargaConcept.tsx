import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { changeJournalConcept } from '../../lib/librecarga/concepto';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import type { Poliza } from '../../shared/types';

// Una edición de texto nunca debe pasar por la sustitución completa del asiento.
export function LibreCargaConcept({ pol, disabled }: { pol: Poliza; disabled: boolean }) {
  const [draft, setDraft] = useState<{ previous: string; value: string } | null>(null);
  const cache = useQueryClient();
  const save = useMutation({
    mutationFn: ({ previous, value }: { previous: string; value: string }) =>
      changeJournalConcept(pol.companyId, pol.id, previous, value),
    onSuccess: () => setDraft(null),
    onSettled: () => invalidatePolizaRelatedQueries(cache, pol.companyId),
  });
  if (!draft) return (
    <Button size="sm" variant="secondary" disabled={disabled}
      onClick={() => {
        save.reset();
        setDraft({ previous: pol.concepto, value: pol.concepto });
      }}>
      Editar concepto
    </Button>
  );
  return (
    <form className="flex w-full flex-wrap items-center gap-2" onSubmit={(event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!disabled && !save.isPending && draft.value.trim()) save.mutate(draft);
    }}>
      <label className="flex flex-1 flex-col gap-1 text-sm">
        Concepto de la póliza
        <input className="min-w-0 rounded border p-2" maxLength={500} required value={draft.value}
          disabled={disabled || save.isPending} onChange={(event) => setDraft({ ...draft, value: event.target.value })} />
      </label>
      <Button size="sm" type="submit" disabled={disabled || save.isPending || !draft.value.trim()}>
        {save.isPending ? 'Guardando…' : 'Guardar concepto'}
      </Button>
      <Button size="sm" type="button" variant="secondary" disabled={save.isPending} onClick={() => setDraft(null)}>
        Cancelar
      </Button>
      {save.isError && <span role="alert">{save.error.message}</span>}
    </form>
  );
}

import { useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, ModalShell } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { approveBatch, batchLimit, previewBatch, type BatchPreview } from '../../lib/librecarga/lotes';
import { revisionKey, type Pending } from '../../lib/librecarga/pendientes';
import { kindLabel } from '../../lib/librecarga/types';
import { fromCents, sumCents, validateDoubleEntryMovements } from '../../shared/engine/invariants-and-math';
import type { Company } from '../../shared/types';
import { message, money } from './comun';
import { Partidas } from './Partidas';

export function inspectBatch(company: Company, rows: Pending[], shown: BatchPreview) {
  const expected = new Set(rows.map(revisionKey));
  if (company.id !== shown.companyId || !shown.token || !shown.requestId || shown.items.length !== rows.length ||
    shown.items.some(({ row }) => row.company_id !== company.id || !expected.delete(revisionKey(row)))) {
    throw Error('La selección cambió. Recalcula las causas antes de aprobar.');
  }
  const totals = shown.items.map(({ plan }) => validateDoubleEntryMovements(plan.movements));
  return {
    shown, totals,
    cargo: fromCents(sumCents(totals.map(t => t.totalCargo))),
    abono: fromCents(sumCents(totals.map(t => t.totalAbono))),
  };
}

function Asientos({ review }: { review: ReturnType<typeof inspectBatch> }) {
  const { shown, totals, cargo, abono } = review;
  return (
    <div className='space-y-3 wrap-anywhere text-sm'>
      <p className='rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950'>
        Se registrará una póliza por propuesta. Si alguna falla, se cancela todo el lote.
        Las excepciones y los casos sin seleccionar quedarán sin cambios.
      </p>
      <ol className='divide-y' aria-label='Pólizas del lote'>
        {shown.items.map(({ row, plan }, i) => (
          <li className='space-y-2 py-3' key={row.id}>
            <h3 className='font-semibold'>{i + 1}. {kindLabel[row.kind]} · {row.reference} · versión {row.version}</h3>
            <p>Origen {row.date} · {money(row.amount, row.currency)} · Póliza {plan.poliza.tipo} del {plan.poliza.fecha}</p>
            {row.allocations?.map((a, n) => (
              <p key={n}>Expediente {a.reference} · {a.mode} · {money(a.amount, row.currency)}</p>
            ))}
            <Partidas shown={plan} currency={row.currency} reversal={false} />
            <p className='text-right tabular-nums'>
              Cargos {money(totals[i]!.totalCargo)} · Abonos {money(totals[i]!.totalAbono)}
            </p>
          </li>
        ))}
      </ol>
      <p className='rounded-lg border p-3 font-semibold tabular-nums'>
        Total del lote · Cargos {money(cargo)} · Abonos {money(abono)}
      </p>
    </div>
  );
}

type Props = {
  company: Company;
  rows: Pending[];
  approved: (count: number) => void;
  recalculate: () => void;
};

// El padre reinicia este control al cambiar la selección o la versión de una propuesta.
export function ConfirmarLote({ company, rows, approved, recalculate }: Props) {
  const qc = useQueryClient(), titleId = useId(), dialog = useRef<HTMLDialogElement>(null);
  const submitted = useRef(false);
  const [confirmed, confirm] = useState(false);
  const preview = useMutation({
    mutationFn: async () => inspectBatch(company, rows, await previewBatch(company, rows)),
    retry: false,
  });
  const approval = useMutation({
    mutationFn: (shown: BatchPreview) => approveBatch(company, shown),
    retry: false,
    onError: () => { submitted.current = false; },
    onSuccess: result => {
      approved(result.length);
      invalidateAccountingQueries(qc, company.id);
      void qc.invalidateQueries({ queryKey: ['lc', company.id] });
    },
  });
  const review = preview.data, busy = approval.isPending;
  function back() {
    if (busy) return;
    confirm(false); preview.reset(); approval.reset();
  }
  return (
    <>
      <Button size='sm' disabled={rows.length < 2 || rows.length > batchLimit || preview.isPending || !!review}
        onClick={() => preview.mutate()}>
        {preview.isPending ? 'Validando propuestas…' : 'Previsualizar lote'}
      </Button>
      {preview.isError && <p role='alert' className='basis-full text-red-800'>{message(preview.error)}</p>}
      {review && <ModalShell dialogRef={dialog} isOpen titleId={titleId} onClose={back} role='alertdialog'
        busy={busy} maxWidth='5xl' title={'Confirmar lote · ' + rows.length + ' propuestas'}
        subtitle={company.name + ' · ' + company.rfc}
        footer={<>
          {approval.isError && <p role='alert' className='basis-full text-sm text-red-800'>{message(approval.error)}</p>}
          <Button variant='secondary' onClick={back} disabled={busy}>Volver a la selección</Button>
          {approval.isError && <Button variant='secondary' onClick={recalculate}>Recalcular y cerrar</Button>}
          <Button disabled={busy || !confirmed} onClick={() => {
            if (confirmed && !busy && !submitted.current) {
              submitted.current = true;
              approval.mutate(review.shown);
            }
          }}>{busy ? 'Registrando pólizas…' : approval.isError ? 'Reintentar confirmación' : 'Aprobar lote'}</Button>
        </>}>
        <Asientos review={review} />
        <label className='mt-3 flex items-start gap-2 text-xs text-slate-700'>
          <input type='checkbox' className='mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-700 accent-blue-700' checked={confirmed} disabled={busy}
            onChange={e => confirm(e.target.checked)} />
          Revisé todas las partidas y autorizo registrar estas pólizas en la contabilidad de {company.name}.
        </label>
      </ModalShell>}
    </>
  );
}

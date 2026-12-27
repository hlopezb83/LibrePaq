import { useId, useRef, useState } from 'react';
import { Button, ModalShell } from '../../components/ui';
import type { Decision, ReclassRow } from '../../lib/librecarga/reclasificacion';
import { fromCents, toCents } from '../../shared/engine/invariants-and-math';
import type { Account } from '../../shared/types';
import { input, money } from './comun';

export type AdjustmentLine = {
  row: ReclassRow;
  target: Account;
  ruleId: string | null;
  ruleVersion: number | null;
};
export type AdjustmentReview = { lines: AdjustmentLine[]; reverse?: string };

// La cuenta original 601-01-003 es de gasto. Un traslado a otra cuenta de gasto no cambia el margen.
function impacts({ lines, reverse }: AdjustmentReview) {
  const periods = new Map<string, number>();
  for (const { row, target } of lines) {
    const month = row.journalDate.slice(0, 7);
    const cost = target.type === 'COSTOS' ? toCents(row.amount) : 0;
    periods.set(month, (periods.get(month) ?? 0) + (reverse ? -cost : cost));
  }
  return [...periods].sort(([a], [b]) => a.localeCompare(b));
}

export function ConfirmarAjustes({ review, close, approve }: {
  review: AdjustmentReview; close: () => void; approve: (decision: Decision) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  const { lines, reverse } = review;
  const why = reason.trim();
  const invalid = why.length < 8 || why.length > 500 || !lines.length;
  function submit() {
    if (invalid) return;
    if (reverse) approve({ adjustment: reverse, reason: why });
    else approve({ items: lines.map(({ row, target, ruleId, ruleVersion }) => ({
      movementId: row.movementId, fingerprint: row.fingerprint, targetId: target.id, reason: why,
      ...(ruleId && ruleVersion ? { ruleId, ruleVersion } : {}),
    })) });
    close();
  }
  return (
    <ModalShell dialogRef={ref} isOpen titleId={useId()} onClose={close} role='alertdialog'
      title={reverse ? 'Revertir ajuste' : 'Confirmar ajustes · ' + lines.length}
      subtitle='Al confirmar se registrarán los asientos en el diario. Se conservarán las pólizas originales.'
      footer={<>
        <Button onClick={close}>Volver</Button>
        <Button variant={reverse ? 'danger-outline' : 'primary'} disabled={invalid} onClick={submit}>
          {reverse ? 'Confirmar reversión' : 'Aprobar ajustes'}
        </Button>
      </>}>
      <div className='space-y-3 wrap-anywhere text-xs text-slate-700'>
        <ul className='divide-y divide-slate-200' aria-label='Asientos a registrar'>
          {lines.map(({ row, target, ruleId, ruleVersion }) => {
            const original = row.accountCode + ' · ' + row.accountName;
            const destination = target.code + ' · ' + target.name;
            const debitTarget = (row.amount > 0) !== !!reverse;
            return (
              <li key={row.movementId} className='py-2 space-y-1'>
                <strong>{row.journalType} {row.folio} · {row.journalDate} · {money(Math.abs(row.amount))}</strong>
                <p>{row.supplier} · {row.concept} · {row.uuid}</p>
                <p>Cargo · {debitTarget ? destination : original}</p>
                <p>Abono · {debitTarget ? original : destination}</p>
                <p>{ruleId ? 'Regla ' + ruleId + ' · v' + ruleVersion : 'Cuenta elegida por el contador'}</p>
              </li>
            );
          })}
        </ul>
        <div className='rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1'>
          <strong>Efecto en resultados por periodo</strong>
          {impacts(review).map(([month, cost]) => (
            <p key={month}>{month} · Costos {money(fromCents(cost))} · Gastos {money(fromCents(-cost || 0))}</p>
          ))}
          <p>Sin cambio en utilidad neta, bancos ni impuestos.</p>
        </div>
        <label className='block'>{reverse ? 'Motivo de la reversión' : 'Motivo del ajuste'}
          <textarea className={input} minLength={8} maxLength={500} required value={reason}
            onChange={e => setReason(e.target.value)} />
        </label>
        <p>Describe el soporte de tu decisión en 8 a 500 caracteres.</p>
      </div>
    </ModalShell>
  );
}

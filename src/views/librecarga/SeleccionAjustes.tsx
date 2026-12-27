import { useState } from 'react';
import { Button } from '../../components/ui';
import { classificationLabels, suggestClassification } from '../../lib/librecarga/clasificacion';
import type { Decision, ReclassReport, ReclassRow } from '../../lib/librecarga/reclasificacion';
import type { Account, BusinessSegment } from '../../shared/types';
import { ConfirmarAjustes, type AdjustmentLine, type AdjustmentReview } from './ConfirmarAjustes';
import { input, money } from './comun';

type Props = Pick<ReclassReport, 'rows' | 'rules'> & {
  company: string;
  targets: Account[];
  accounts: Account[];
  segments: BusinessSegment[];
  approve: (decision: Decision) => void;
};
const blocked = {
  period: 'Periodo cerrado.',
  document: 'Revisa la vigencia del documento y el vínculo con la factura original.',
  journal: 'Verifica el estado de la póliza original.',
  currency: 'Verifica la moneda y el tipo de cambio del documento.',
  adjusted: 'Ajuste vigente.',
  amount: 'Verifica la base y el importe de la partida.',
  mixed: 'El comprobante combina conceptos sin desglose contable. Revisa cada uno por separado.',
  third_party: 'Verifica el soporte y la cuenta de balance del gasto por cuenta de terceros.',
  cancelled: 'Existe una baja pendiente en LibreCarga. Verifica la vigencia del CFDI.',
  cutoff: 'Verifica la conexión y la fecha de inicio de la integración en LibreCarga.',
  fx_trade: 'Compra o venta de divisas. Verifica la operación y su contrapartida bancaria.',
};

function Evidence({ row, segment }: { row: ReclassRow; segment?: BusinessSegment }) {
  return (
    <div className='space-y-1'>
      <strong>{row.journalType} {row.folio} · {row.journalDate}</strong>
      <p>{row.supplier || 'Proveedor sin identificar'} · {row.rfc || 'Sin RFC'}</p>
      <p className='font-mono text-xs'>{row.uuid || 'Sin UUID'}</p>
      <p>{row.kind === 'purchase_credit' ? 'Nota de crédito' : 'Factura'} · {row.date}</p>
      <p>{row.concept || 'Sin concepto'} {row.satCode && ' · SAT ' + row.satCode}</p>
      {segment && <p>Segmento · {segment.code} · {segment.name}</p>}
      {row.lines.length > 0 && (
        <details>
          <summary className='cursor-pointer'>Conceptos del CFDI ({row.lines.length})</summary>
          <p>Importes originales · {row.currency} {row.rate && ' · TC ' + row.rate}</p>
          {row.lines.map((line, i) => (
            <p key={i}>{line.description} · {line.satCode} · {line.amount}
              {!!line.discount && ' · Descuento ' + line.discount}</p>
          ))}
        </details>
      )}
    </div>
  );
}

export function SeleccionAjustes({ company, rows, rules, targets, accounts, segments, approve }: Props) {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<AdjustmentReview>();
  const entries = rows.map(row => {
    const suggestion = suggestClassification({ ...row, companyId: company, lines: row.lines.length ? row.lines : undefined }, rules);
    const pending = !row.adjustmentId || !!row.reversalJournalId;
    const allowed = pending && !row.issue && !row.mixed && suggestion.status === 'suggested';
    const target = allowed ? targets.find(t => t.id === (suggestion.accountId ?? choices[row.movementId])) : undefined;
    const current = accounts.find(a => a.id === row.targetId);
    return { row, suggestion, target, allowed, current, pending };
  });
  const lines = entries.flatMap<AdjustmentLine>(({ row, suggestion, target }) =>
    target && selected.includes(row.movementId)
      ? [{ row, target, ruleId: suggestion.ruleId, ruleVersion: suggestion.ruleVersion }] : []);
  function deselect(id: string) {
    setSelected(picks => picks.filter(checked => checked !== id));
  }
  return (
    <>
      <div className='flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3'>
        <Button variant='primary' disabled={!lines.length} onClick={() => setReview({ lines })}>Revisar selección</Button>
        <p role='status' className='text-xs text-slate-600'>
          Seleccionadas · {lines.length}. Cambiar de página o consultar de nuevo limpia la selección.
        </p>
      </div>
      <ul aria-label='Partidas de gasto' className='divide-y divide-slate-200'>
        {entries.map(({ row, suggestion, target, allowed, current, pending }) => {
          const id = row.movementId;
          const label = row.journalType + ' ' + row.folio + ' · ' + row.journalDate + ' · ' + money(row.amount);
          return (
            <li key={id} className='grid items-start gap-3 py-4 wrap-anywhere text-xs text-slate-700 md:grid-cols-[1.1fr_1fr_1fr]'>
              <Evidence row={row} segment={segments.find(s => s.id === row.segmentId)} />
              <div className='space-y-1'>
                <strong>{money(row.amount)}</strong>
                <p>Origen · {row.accountCode} · {row.accountName}</p>
                {row.adjustmentId && (
                  <>
                    <p>Destino del ajuste · {current ? current.code + ' · ' + current.name : row.targetId}</p>
                    <p>Motivo · {row.reason}</p>
                    {row.ruleId && <p>Regla {row.ruleId} · v{row.ruleVersion}</p>}
                    <p>Póliza de ajuste · DIARIO {row.adjustmentFolio ?? row.adjustmentJournalId}</p>
                    {row.reversalJournalId && (
                      <>
                        <p>Póliza de reversión · DIARIO {row.reversalFolio ?? row.reversalJournalId}</p>
                        <p>Motivo de reversión · {row.reversalReason}</p>
                      </>
                    )}
                  </>
                )}
              </div>
              <div className='space-y-2'>
                {row.issue && <p className='font-semibold'>{blocked[row.issue] ?? 'Verifica esta partida antes de continuar.'}</p>}
                {row.cancellationPending && !pending && (
                  <p className='rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950'>CFDI cancelado o con baja pendiente.
                    Verifica la vigencia fiscal y revisa la reversión del ajuste.</p>
                )}
                {!row.issue && pending && (
                  <>
                    <strong>
                      {suggestion.status === 'keep' ? 'Conservar cuenta' :
                        suggestion.status === 'review' ? 'Revisión manual' : 'Sugerencia'}
                      {suggestion.category && ' · ' + classificationLabels[suggestion.category]}
                    </strong>
                    <p>{suggestion.reason}</p>
                  </>
                )}
                {allowed && (
                  <>
                    {suggestion.ruleId
                      ? <p>Regla {suggestion.ruleId} · v{suggestion.ruleVersion}<br />
                        {target ? 'Destino · ' + target.code + ' · ' + target.name : 'Verifica el destino de la regla.'}</p>
                      : <label className='block font-medium text-slate-700'>Cuenta de destino
                        <select className={input + ' erp-select-standalone'} value={target?.id ?? ''} onChange={e => {
                          deselect(id);
                          setChoices({ ...choices, [id]: e.target.value });
                        }}>
                          <option value=''>Elige una cuenta</option>
                          {targets.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
                        </select>
                      </label>}
                    <label className='flex items-center gap-2 text-xs text-slate-700'>
                      <input type='checkbox' className='h-4 w-4 rounded border-slate-300 text-blue-700 accent-blue-700' aria-label={'Seleccionar partida ' + label} disabled={!target}
                        checked={!!target && selected.includes(id)}
                        onChange={e => e.target.checked ? setSelected([...selected, id]) : deselect(id)} />
                      Seleccionar partida
                    </label>
                  </>
                )}
                {row.issue === 'adjusted' && !pending && current && (
                  <Button variant='danger-outline' size='sm' onClick={() => setReview({
                    lines: [{ row, target: current, ruleId: row.ruleId, ruleVersion: row.ruleVersion }],
                    reverse: row.adjustmentId!,
                  })}>Revertir ajuste</Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {review && <ConfirmarAjustes review={review} close={() => setReview(undefined)} approve={approve} />}
    </>
  );
}

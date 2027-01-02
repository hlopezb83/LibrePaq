import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard, TableShell } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { applyUsdDistribution, previewUsdDistribution, reverseUsdDistribution,
  usdDistributionCandidates, usdDistributionHistory } from '../../lib/librecarga/reparto-usd';
import type { UsdDistributionOperation, UsdDistributionPreview } from '../../lib/librecarga/reparto-usd';

type Props = { company: string; lineId: string; locked: boolean; onClose: () => void };
const currencyFormat = {
  USD: new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'USD', currencyDisplay: 'code' }),
  MXN: new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', currencyDisplay: 'code' }),
};
const amount = (value: string, currency: 'MXN' | 'USD') => currencyFormat[currency].format(Number(value));

export function RepartoUsd({ company, lineId, locked, onClose }: Props) {
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [confirmingReverse, setConfirmingReverse] = useState<UsdDistributionOperation | null>(null);
  const [planned, setPlanned] = useState<{ plan: UsdDistributionPreview; request: string } | null>(null);
  const [notice, setNotice] = useState('');

  const range = ['lp-usd-distribution', company, lineId];
  const bank = useQuery({ queryKey: [...range, 'candidates', submittedSearch],
    queryFn: () => usdDistributionCandidates(company, lineId, submittedSearch), retry: false });
  const history = useQuery({ queryKey: [...range, 'history'],
    queryFn: () => usdDistributionHistory(company, lineId), retry: false });
  const review = useMutation({
    mutationFn: () => previewUsdDistribution(company, lineId, selected),
    onSuccess: plan => { setPlanned({ plan, request: crypto.randomUUID() }); setReason(''); },
  });
  function committed(result: UsdDistributionOperation) {
    setNotice(result.status === 'approved' ? 'Reparto aplicado.' : 'Se devolvió el importe al saldo de la línea.');
    setPlanned(null); setConfirmingReverse(null); setSelected([]); setReason('');
    void client.invalidateQueries({ queryKey: range });
    void invalidateAccountingQueries(client, ['bank-reconciliation', 'dashboard'], company);
  }
  const apply = useMutation({
    mutationFn: ({ plan, request }: NonNullable<typeof planned>) => applyUsdDistribution(company, plan, request, reason),
    onSuccess: committed,
  });
  const reverse = useMutation({
    mutationFn: (item: UsdDistributionOperation) => reverseUsdDistribution(company, item.requestId, reason),
    onSuccess: committed,
  });
  const working = review.isPending || apply.isPending || reverse.isPending;
  const blocked = working || locked;
  const error = [review.error, apply.error, reverse.error, bank.error, history.error].find(Boolean);
  function choose(movementId: string) {
    setSelected(current => current.includes(movementId) ? current.filter(id => id !== movementId) : [...current, movementId]);
    setPlanned(null); setConfirmingReverse(null); setReason(''); setNotice('');
  }

  return <SectionCard title="Reparto bancario en USD" actions={<Button size="sm" variant="secondary" onClick={onClose} disabled={working}>Cerrar</Button>}>
    <div className="space-y-3">
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error.message}</p>}
      {bank.data && <>
        <p>{bank.data.date} · Auxiliar {bank.data.accountCode} · Estado v{bank.data.statementVersion}</p>
        <p>Importe {amount(bank.data.amount, 'USD')} · Aplicado {amount(bank.data.applied, 'USD')} · Disponible <strong>{amount(bank.data.remaining, 'USD')}</strong></p>
      </>}
      {!locked && bank.data && Number(bank.data.remaining) > 0 && !confirmingReverse && <>
        <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
          event.preventDefault(); setSubmittedSearch(search.trim());
          setSelected([]); setPlanned(null); setNotice('');
        }}>
          <label>Buscar póliza, referencia o partida<input className="block rounded border px-2 py-1" value={search}
            onChange={event => setSearch(event.target.value)} maxLength={80} disabled={working}/></label>
          <Button type="submit" variant="secondary" disabled={working}>Buscar</Button>
        </form>
        {bank.data.candidates.length === 0 ? <p>Sin partidas aprobadas con tipo de cambio comprobado para este saldo.</p> : (
          <TableShell caption="Partidas disponibles para el reparto">
            <thead><tr><th scope="col">Seleccionar</th><th scope="col">Póliza y referencia</th><th scope="col">USD</th><th scope="col">Tipo de cambio</th><th scope="col">MXN</th></tr></thead>
            <tbody>{bank.data.candidates.map(m => <tr key={m.movementId}>
              <td><input type="checkbox" aria-label={`Seleccionar póliza ${m.folio}, partida ${m.movementId}`}
                checked={selected.includes(m.movementId)} disabled={blocked || (selected.length >= 40 && !selected.includes(m.movementId))}
                onChange={() => choose(m.movementId)}/></td>
              <td>{m.date} · Póliza {m.folio}{m.reference ? ' · ' + m.reference : ''}</td>
              <td>{amount(m.nominal, 'USD')}</td><td>{m.rate}</td><td>{amount(m.mxn, 'MXN')}</td>
            </tr>)}</tbody>
          </TableShell>
        )}
        <Button variant="secondary" disabled={blocked || selected.length === 0} onClick={() => review.mutate()}>Previsualizar reparto</Button>
      </>}
      {planned && !confirmingReverse && (
        <div className="space-y-2 rounded-md border p-3">
          <p>Se vincularán {planned.plan.selected.length} partidas existentes. Después quedarán <strong>{amount(planned.plan.afterRemaining, 'USD')}</strong> por aplicar.</p>
          <ul>{planned.plan.selected.map(m => <li key={m.movementId}>Póliza {m.folio} · {amount(m.nominal, 'USD')} · {amount(m.mxn, 'MXN')}</li>)}</ul>
          <label>Motivo del reparto <input className="rounded border px-2 py-1" value={reason} maxLength={400} disabled={working}
            onChange={event => setReason(event.target.value)}/></label>
          <Button disabled={blocked || reason.trim().length < 8} onClick={() => apply.mutate(planned)}>Confirmar y conciliar partidas</Button>
        </div>
      )}
      {history.data?.length ? <div className="space-y-2"><h3 className="font-semibold">Acuses del reparto</h3>
        {history.data.map(item => <div key={item.requestId} className="rounded border p-2">
          <p>{item.status === 'approved' ? 'Aplicado' : 'Revertido'} · {item.approvedAt.slice(0, 10)} · {item.reason}</p>
          <ul>{item.selected.map(m => <li key={m.movementId}>Póliza {m.folio} · {amount(m.nominal, 'USD')} · {amount(m.mxn, 'MXN')}</li>)}</ul>
          {item.status === 'approved' && !locked && <Button size="sm" variant="secondary" disabled={working}
            onClick={() => { setConfirmingReverse(item); setReason(''); setPlanned(null); setNotice(''); }}>Revisar reversión</Button>}
          {item.reverseReason && <p>{item.reverseReason}</p>}
        </div>)}
      </div> : null}
      {confirmingReverse && <div className="space-y-2 rounded border p-3">
        <p>Se retirará sólo el reparto seleccionado. Las pólizas se conservan.</p>
        <label>Motivo de la reversión <input className="rounded border px-2 py-1" value={reason} maxLength={400} disabled={working}
          onChange={event => setReason(event.target.value)}/></label>
        <Button variant="secondary" disabled={working} onClick={() => { setConfirmingReverse(null); setReason(''); }}>Cancelar</Button>
        <Button variant="danger-outline" disabled={blocked || reason.trim().length < 8} onClick={() => reverse.mutate(confirmingReverse)}>Confirmar reversión</Button>
      </div>}
    </div>
  </SectionCard>;
}

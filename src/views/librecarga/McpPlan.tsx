import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { getButtonClasses, TableShell } from '../../components/ui';
import type { McpDetail } from '../../lib/librecarga/mcp';
import { statementHistory } from '../../lib/librecarga/estados';
import { OriginalBancario } from '../../components/OriginalBancario';
import { money } from './comun';

type Context = { company: string; actor: string };
export function McpEvidence({ detail, context }: { detail: McpDetail; context: Context }) {
  const x = detail.snapshot;
  const scope = { ...context, account: x.bankId, year: x.year, month: x.month };
  const records = useQuery({ retry: false, gcTime: 0, refetchOnWindowFocus: false, queryKey: ['erp27-statements', scope],
    queryFn: ({ signal }) => statementHistory(scope, signal) });
  if (records.isPending) return <p role="status">Consultando el original…</p>;
  const item = records.data?.find(r => r.id === x.receipt.id && r.version === x.receipt.version && r.support === x.receipt.support);
  if (!item || records.isError) return <p role="alert">Revisa el original en Bancos.</p>;
  return <OriginalBancario scope={scope} item={item} />;
}

export function McpPlan({ plan }: { plan: McpDetail['snapshot'] }) {
  if (plan.intent === 'rebuild' && plan.rebuild) return <div className="space-y-3 wrap-anywhere text-xs text-slate-700">
    <p className="font-medium text-slate-900">Auxiliar <span className="font-mono">{plan.bankCode}</span> · terminación <span className="font-mono">{plan.last4}</span> · {plan.currency}</p>
    <p className="text-slate-600">Borrador <span className="font-mono">{plan.rebuild.bookId}</span> · Revisión {plan.rebuild.revision} · Versión bancaria {plan.receipt.version}</p>
    <p className="text-slate-600">Confirma la distribución para enviarla a revisión en Reconstrucción. Otra persona autorizada decide su aplicación.</p>
    <TableShell caption="Distribución propuesta" tableClassName="text-xs">
      <thead><tr className="border-b border-slate-200 bg-slate-50 text-slate-600"><th className="px-2.5 py-2 font-semibold">Fecha y partida original</th><th className="px-2.5 py-2 text-right font-semibold">Importe aplicado</th><th className="px-2.5 py-2 text-right font-semibold">Tipo de cambio</th>
        <th className="px-2.5 py-2 text-right font-semibold">Equivalente en MXN</th><th className="px-2.5 py-2 text-right font-semibold">Saldo bancario pendiente</th><th className="px-2.5 py-2 text-right font-semibold">Saldo de partida en MXN</th></tr></thead>
      <tbody className="divide-y divide-slate-200">{plan.rebuild.preview.map(row => <tr key={row.line + '/' + row.movement}>
        <td className="px-2.5 py-2 font-mono">{row.date} · {row.journalId} · {row.movement}</td>
        <td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">{money(Number(row.nominal), plan.currency)}</td><td className="px-2.5 py-2 text-right font-mono tabular-nums">{row.rate}</td><td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">{money(Number(row.mxn))}</td>
        <td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">{money(Number(row.bankRemainingBefore), plan.currency)} → {money(Number(row.bankRemainingAfter), plan.currency)}</td>
        <td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">{money(Number(row.journalRemainingMxn))}</td>
      </tr>)}</tbody>
    </TableShell>
  </div>;
  return <div className="space-y-3 wrap-anywhere text-xs text-slate-700">
    <p className="font-medium text-slate-900"><span className="font-mono tabular-nums">{plan.date}</span> · <span className="font-mono">{plan.bankCode}</span> · terminación {plan.last4} · <span className="font-mono tabular-nums">{money(plan.amount, plan.currency)}</span></p>
    <p className="text-slate-600">Referencia bancaria <span className="font-mono">{plan.reference || 'sin referencia'}</span>. Texto del estado de cuenta <q>{plan.description}</q></p>
    <p className="text-slate-600">PDF verificado · Versión {plan.receipt.version} · Página {plan.page}</p>
    {plan.intent === 'journal' && <p className="text-slate-600">La propuesta incluye una póliza en MXN y la conciliación de la partida bancaria. El tratamiento fiscal se revisa por separado.</p>}
    {plan.intent === 'link' && <p className="text-slate-600">La propuesta vincula la partida a la póliza existente. Los saldos contables se conservan.</p>}
    {plan.intent === 'review' && <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
      {plan.reason === 'currency' ? 'Falta una póliza en USD con tipo de cambio documentado. Regístrala en LibrePaq antes de solicitar el vínculo.' :
        'Hay documentos o movimientos que requieren revisión. Comprueba los antecedentes antes de preparar otra solicitud.'}
    </p>}
    {!!plan.movements.length && <TableShell caption="Movimientos propuestos en MXN" tableClassName="text-xs">
      <thead><tr className="border-b border-slate-200 bg-slate-50 text-slate-600"><th className="px-2.5 py-2 font-semibold">Cuenta</th><th className="px-2.5 py-2 text-right font-semibold">Cargo</th><th className="px-2.5 py-2 text-right font-semibold">Abono</th></tr></thead>
      <tbody className="divide-y divide-slate-200">{plan.movements.map(row => <tr key={row.code}>
        <td className="px-2.5 py-2"><span className="font-mono">{row.code}</span> · {row.name ?? 'Banco'}</td><td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">{money(row.cargo)}</td><td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">{money(row.abono)}</td>
      </tr>)}</tbody>
    </TableShell>}
    {plan.balances.map(row => {
      const move = plan.movements.find(m => m.code === row.code);
      const delta = move ? move.cargo - move.abono : 0;
      return <p key={row.code} className="font-mono tabular-nums text-slate-600">{row.code} · Neto del mes (cargos menos abonos) {money(row.net, row.currency)}
        {' → '}{money(row.net + delta, row.currency)} · {row.movements} {row.movements === 1 ? 'movimiento previo' : 'movimientos previos'}</p>;
    })}
    {plan.journals.map((row, index) => <div key={index} className="space-y-0.5">
      <Link to="/polizas" search={{ polizaId: row.id }} className="font-medium text-blue-800 underline">
        {row.type} {row.folio} · {row.date} · {row.status}
      </Link>
      <p className="font-mono tabular-nums text-slate-600">{row.reference} · Cargo {money(row.debit)} · Abono {money(row.credit)}
        {row.rate && plan.currency === 'USD' ? ' · Tipo de cambio ' + row.rate : ''}</p>
    </div>)}
    {plan.documents.map(d => <p key={d.uuid} className="font-mono text-[11px] text-slate-600">Documento {d.folio} · {d.uuid}</p>)}
    {!!plan.proposals.length && <Link to="/integraciones/librecarga" className={getButtonClasses('secondary', 'sm')}>
      Revisar {plan.proposals.length} propuestas previas de LibreCarga
    </Link>}
  </div>;
}

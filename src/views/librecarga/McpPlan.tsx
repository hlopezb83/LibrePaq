import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { getButtonClasses, TableShell } from '../../components/ui';
import type { McpDetail } from '../../lib/librecarga/mcp';
import { statementHistory } from '../../lib/librecarga/estados';
import { receivedStatements } from '../../lib/librecarga/recepcion-bancaria';
import { McpOperations } from './McpOperations';
import { OriginalBancario } from '../../components/OriginalBancario';
import { money } from './comun';
import { c0, c185, c228, c254, c3, c31, c42, c50, c63, c85 } from '../../components/ui/cls';

type Context = { company: string; actor: string };
export function McpEvidence({ detail, context }: { detail: { snapshot: Extract<McpDetail['snapshot'], {bankId:string}> }; context: Context }) {
  const x = detail.snapshot;
  const scope = { ...context, account: x.bankId, year: x.year, month: x.month };
  const inbox = x.intent === 'incorporate';
  const records = useQuery({ retry: false, gcTime: 0, refetchOnWindowFocus: false, queryKey: [inbox ? 'erp27-mcp-inbox' : 'erp27-statements', scope],
    queryFn: async ({ signal }) => inbox ? (await receivedStatements(scope, signal)).flat() : statementHistory(scope, signal) });
  if (records.isPending) return <p role="status">Consultando el original…</p>;
  const item = records.data?.find(r => r.id === x.receipt.id && r.version === x.receipt.version && r.support === x.receipt.support);
  if (!item || records.isError) return <p role="alert">Revisa el original en Bancos.</p>;
  return <OriginalBancario scope={scope} item={item} />;
}

export function McpPlan({ plan }: { plan: McpDetail['snapshot'] }) {
  if (plan.intent === 'account' || plan.intent === 'manual' || plan.intent === 'incorporate') return <McpOperations plan={plan} />;
  if (plan.intent === 'reclass') return <div className={c254}>
    <Link to="/polizas" search={{ polizaId: plan.journalId, ejercicio: String(plan.year), periodo: String(plan.month) }}
      className="font-semibold text-blue-800 underline">{plan.kind} {plan.folio} · {plan.date}</Link>
    <p className="break-all">CFDI {plan.uuid}</p>
    <p>Motivo propuesto por el asistente</p><blockquote className="break-words">{plan.justification}</blockquote>
    <TableShell caption="Auxiliares a reclasificar · MXN" tableClassName="text-xs">
      <thead><tr className={c85}><th className={c185}>Actual</th><th className={c185}>Propuesto</th>
        <th className={c50}>Cargo</th><th className={c50}>Abono</th></tr></thead>
      <tbody className={c42}>{plan.changes.map(row => <tr key={row.movementId}>
        <td className={c185}>{row.from}</td><td className={c185}>{row.to} · {row.targetName}</td>
        <td className={c63}>{money(Number(row.debit))}</td><td className={c63}>{money(Number(row.credit))}</td>
      </tr>)}</tbody>
    </TableShell>
    <p>Solo cambiarán los auxiliares indicados. La póliza conservará su folio y el total de {money(Number(plan.total))} por lado.</p>
  </div>;
  if (plan.intent === 'rebuild' && plan.rebuild) return <div className={c254}>
    <p className="font-medium text-slate-900">Auxiliar <span className="font-mono">{plan.bankCode}</span> · terminación <span className="font-mono">{plan.last4}</span> · {plan.currency}</p>
    <p className="text-slate-600">Borrador <span className="font-mono">{plan.rebuild.bookId}</span> · Revisión {plan.rebuild.revision} · Versión bancaria {plan.receipt.version}</p>
    <p className="text-slate-600">Confirma la distribución para enviarla a revisión en Reconstrucción. Otra persona autorizada decide su aplicación.</p>
    <TableShell caption="Distribución propuesta" tableClassName="text-xs">
      <thead><tr className={c85}><th className={c185}>Fecha y partida original</th><th className={c50}>Importe aplicado</th><th className={c50}>Tipo de cambio</th>
        <th className={c50}>Equivalente en MXN</th><th className={c50}>Saldo bancario pendiente</th><th className={c50}>Saldo de partida en MXN</th></tr></thead>
      <tbody className={c42}>{plan.rebuild.preview.map(row => <tr key={row.line + '/' + row.movement}>
        <td className="px-2.5 py-2 font-mono">{row.date} · {row.journalId} · {row.movement}</td>
        <td className={c63}>{money(Number(row.nominal), plan.currency)}</td><td className="px-2.5 py-2 text-right font-mono tabular-nums">{row.rate}</td><td className={c63}>{money(Number(row.mxn))}</td>
        <td className={c63}>{money(Number(row.bankRemainingBefore), plan.currency)} → {money(Number(row.bankRemainingAfter), plan.currency)}</td>
        <td className={c63}>{money(Number(row.journalRemainingMxn))}</td>
      </tr>)}</tbody>
    </TableShell>
  </div>;
  return <div className={c254}>
    <p className="font-medium text-slate-900"><span className={c0}>{plan.date}</span> · <span className="font-mono">{plan.bankCode}</span> · terminación {plan.last4} · <span className={c0}>{money(plan.amount, plan.currency)}</span></p>
    <p className="text-slate-600">Referencia bancaria <span className="font-mono">{plan.reference || 'sin referencia'}</span>. Texto del estado de cuenta <q>{plan.description}</q></p>
    <p className="text-slate-600">PDF verificado · Versión {plan.receipt.version} · Página {plan.page}</p>
    {plan.intent === 'journal' && <p className="text-slate-600">La propuesta incluye una póliza en MXN y la conciliación de la partida bancaria. El tratamiento fiscal se revisa por separado.</p>}
    {plan.intent === 'link' && <p className="text-slate-600">La propuesta vincula la partida a la póliza existente. Los saldos contables se conservan.</p>}
    {plan.intent === 'review' && <p role="status" className={c3}>
      {plan.reason === 'currency' ? 'Falta una póliza en USD con tipo de cambio documentado. Regístrala en LibrePaq antes de solicitar el vínculo.' :
        'Hay documentos o movimientos que requieren revisión. Comprueba los antecedentes antes de preparar otra solicitud.'}
    </p>}
    {!!plan.movements.length && <TableShell caption="Movimientos propuestos en MXN" tableClassName="text-xs">
      <thead><tr className={c85}><th className={c185}>Cuenta</th><th className={c50}>Cargo</th><th className={c50}>Abono</th></tr></thead>
      <tbody className={c42}>{plan.movements.map(row => <tr key={row.code}>
        <td className="px-2.5 py-2"><span className="font-mono">{row.code}</span> · {row.name ?? 'Banco'}</td><td className={c63}>{money(row.cargo)}</td><td className={c63}>{money(row.abono)}</td>
      </tr>)}</tbody>
    </TableShell>}
    {plan.balances.map(row => {
      const move = plan.movements.find(m => m.code === row.code);
      const delta = move ? move.cargo - move.abono : 0;
      return <p key={row.code} className={c228}>{row.code} · Neto del mes (cargos menos abonos) {money(row.net, row.currency)}
        {' → '}{money(row.net + delta, row.currency)} · {row.movements} {row.movements === 1 ? 'movimiento previo' : 'movimientos previos'}</p>;
    })}
    {plan.journals.map((row, index) => <div key={index} className="space-y-0.5">
      <Link to="/polizas" search={{ polizaId: row.id }} className="font-medium text-blue-800 underline">
        {row.type} {row.folio} · {row.date} · {row.status}
      </Link>
      <p className={c228}>{row.reference} · Cargo {money(row.debit)} · Abono {money(row.credit)}
        {row.rate && plan.currency === 'USD' ? ' · Tipo de cambio ' + row.rate : ''}</p>
    </div>)}
    {plan.groupLines && <p className={c31}>
      Revisa juntos los dos movimientos de {plan.groupLines.map(row => money(Math.abs(Number(row.amount)), plan.currency)).join(' y ')}.
      {' '}Confirma el desglose en el CFDI antes de conciliarlos.
    </p>}
    {plan.documents.map(d => <p key={d.uuid} className={c31}>Documento {d.folio} · {d.uuid}
      {d.groupWith?.length && d.total ? ' · Posible total agrupado de ' + money(Number(d.total), plan.currency) : ''}
      {d.paymentDateMatch ? ' · Coincide con la fecha efectiva del REP.' : ''}</p>)}
    {!!plan.proposals.length && <Link to="/integraciones/librecarga" className={getButtonClasses('secondary', 'sm')}>
      Revisar {plan.proposals.length} propuestas previas de LibreCarga
    </Link>}
  </div>;
}

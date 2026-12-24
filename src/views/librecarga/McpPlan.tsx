import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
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
  if (plan.intent === 'rebuild' && plan.rebuild) return <div className="space-y-3 wrap-anywhere text-sm">
    <p className="font-medium">Auxiliar {plan.bankCode} · terminación {plan.last4} · {plan.currency}</p>
    <p>Borrador {plan.rebuild.bookId} · Revisión {plan.rebuild.revision} · Versión bancaria {plan.receipt.version}</p>
    <p>Confirma la distribución para enviarla a revisión en Reconstrucción. Otra persona autorizada decide su aplicación.</p>
    <div className="overflow-x-auto">
      <table className="w-full text-left">
        <caption className="text-left font-semibold">Distribución propuesta</caption>
        <thead><tr><th>Fecha y partida original</th><th>Importe aplicado</th><th>Tipo de cambio</th>
          <th>Equivalente en MXN</th><th>Saldo bancario pendiente</th><th>Saldo de partida en MXN</th></tr></thead>
        <tbody>{plan.rebuild.preview.map(row => <tr className="border-t" key={row.line + '/' + row.movement}>
          <td>{row.date} · {row.journalId} · {row.movement}</td>
          <td>{money(Number(row.nominal), plan.currency)}</td><td>{row.rate}</td><td>{money(Number(row.mxn))}</td>
          <td>{money(Number(row.bankRemainingBefore), plan.currency)} → {money(Number(row.bankRemainingAfter), plan.currency)}</td>
          <td>{money(Number(row.journalRemainingMxn))}</td>
        </tr>)}</tbody>
      </table>
    </div>
  </div>;
  return <div className="space-y-3 wrap-anywhere text-sm">
    <p className="font-medium">{plan.date} · {plan.bankCode} · terminación {plan.last4} · {money(plan.amount, plan.currency)}</p>
    <p>Referencia bancaria {plan.reference || 'sin referencia'}. Texto del estado de cuenta <q>{plan.description}</q></p>
    <p>PDF verificado · Versión {plan.receipt.version} · Página {plan.page}</p>
    {plan.intent === 'journal' && <p>La propuesta incluye una póliza en MXN y la conciliación de la partida bancaria. El tratamiento fiscal se revisa por separado.</p>}
    {plan.intent === 'link' && <p>La propuesta vincula la partida a la póliza existente. Los saldos contables se conservan.</p>}
    {plan.intent === 'review' && <p role="status" className="rounded-lg bg-amber-50 p-3">
      {plan.reason === 'currency' ? 'Falta una póliza en USD con tipo de cambio documentado. Regístrala en LibrePaq antes de solicitar el vínculo.' :
        'Hay documentos o movimientos que requieren revisión. Comprueba los antecedentes antes de preparar otra solicitud.'}
    </p>}
    {!!plan.movements.length && <div className="overflow-x-auto">
      <table className="w-full text-left"><caption className="text-left font-semibold">Movimientos propuestos en MXN</caption>
        <thead><tr><th>Cuenta</th><th>Cargo</th><th>Abono</th></tr></thead>
        <tbody>{plan.movements.map(row => <tr className="border-t" key={row.code}>
          <td>{row.code} · {row.name ?? 'Banco'}</td><td>{money(row.cargo)}</td><td>{money(row.abono)}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {plan.balances.map(row => {
      const move = plan.movements.find(m => m.code === row.code);
      const delta = move ? move.cargo - move.abono : 0;
      return <p key={row.code}>{row.code} · Neto del mes (cargos menos abonos) {money(row.net, row.currency)}
        {' → '}{money(row.net + delta, row.currency)} · {row.movements} {row.movements === 1 ? 'movimiento previo' : 'movimientos previos'}</p>;
    })}
    {plan.journals.map((row, index) => <div key={index}>
      <Link to="/polizas" search={{ polizaId: row.id }} className="text-blue-800 underline">
        {row.type} {row.folio} · {row.date} · {row.status}
      </Link>
      <p>{row.reference} · Cargo {money(row.debit)} · Abono {money(row.credit)}
        {row.rate && plan.currency === 'USD' ? ' · Tipo de cambio ' + row.rate : ''}</p>
    </div>)}
    {plan.documents.map(d => <p key={d.uuid}>Documento {d.folio} · {d.uuid}</p>)}
    {!!plan.proposals.length && <Link to="/integraciones/librecarga" className="text-blue-800 underline">
      Revisar {plan.proposals.length} propuestas previas de LibreCarga
    </Link>}
  </div>;
}

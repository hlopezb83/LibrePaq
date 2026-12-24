import { Celda, TablaEjercicio } from './TablaEjercicio';
import {
  accountAmounts, groupAmounts, movementStatus, presentMoney, transitKey,
  type RebuildAccount, type RebuildCash, type RebuildComparison
} from '../../shared/rebuild-comparison';

const periodNames = ['','Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto',
  'Septiembre','Octubre','Noviembre','Diciembre','Ajustes de cierre'];

function dateLabel(date: string) {
  return date.split('-').reverse().join('/');
}

type Clearance = NonNullable<RebuildCash['clearances']>[number] & { sourceKey: string; date: string };
type ClearanceMap = Map<string, Clearance[]>;

function clearanceIndex(cash?: RebuildCash): ClearanceMap {
  const index: ClearanceMap = new Map();
  if (!cash?.clearances?.length) return index;
  const lines = new Map(cash.lines.map(l => [l.id, l]));
  for (const c of cash.clearances) {
    const key = transitKey(c.opening, c.transitId);
    const rows = index.get(key) ?? [];
    const line = lines.get(c.line)!;
    rows.push({ ...c, date: line.date, sourceKey: line.sourceKey });
    index.set(key, rows);
  }
  return index;
}

const transitStatus = { pending: 'Por confirmar', approved: 'Liquidada sin nueva póliza', rejected: 'Vínculo rechazado' };

function Opening({ entry, index }: { entry: RebuildCash['openings'][number]; index: ClearanceMap }) {
  const state = { pending: 'Apertura por confirmar', approved: 'Apertura comprobada', rejected: 'Apertura rechazada' };
  const items = entry.transit.map(t => ({ ...t, matches: index.get(transitKey(entry.proposal, t.id)) ?? [] }));
  const outstanding = items.filter(t => !t.matches.some(c => c.status === 'approved')).length;
  return <div className="space-y-1 py-2 text-sm tabular-nums">
    <p><strong>{state[entry.status]}</strong> · {dateLabel(entry.date)}</p>
    <p>Saldo del banco · {presentMoney(entry.bankBalance)} {entry.currency}</p>
    {items.length > 0 && <ul className="list-inside list-disc">
      {items.map(t => <li key={t.id}>
        En tránsito · {t.id} · {presentMoney(t.amount)} {entry.currency}
        {entry.status === 'approved' && !t.matches.some(c => c.status !== 'rejected') && ' · Pendiente de identificar'}
        {t.matches.map(c => <p key={c.proposal}>
          <strong>{transitStatus[c.status]}</strong> · {dateLabel(c.date)} · <ShortId value={c.sourceKey} />
          {c.reason && <> · {c.reason}</>}
        </p>)}
      </li>)}
    </ul>}
    {items.length > 0 && entry.status === 'approved' && <p>
      {outstanding === 0 ? 'Todas las partidas de apertura quedaron liquidadas.' :
        <>Quedan {outstanding} de {items.length} por liquidar. Comprueba cada partida en tránsito contra el banco cuando se refleje. Evita duplicar la apertura.</>}
    </p>}
    <p>Saldo contable · {presentMoney(entry.nominal)} {entry.currency}</p>
    {entry.currency === 'USD' && <p>Tipo de cambio · {entry.rate} MXN por USD · Equivalente de {presentMoney(entry.mxn)} MXN</p>}
    {entry.reason && <p>Motivo · {entry.reason}</p>}
  </div>;
}

function BankBook({ book, draft, cash }: {
  book: RebuildComparison['books']['draft']; draft: boolean; cash?: RebuildCash;
}) {
  const accounts = book.accounts.filter(a => a.isBank && a.postable);
  const clearances = clearanceIndex(cash);
  return <section className="rounded-xl border p-4" aria-labelledby={book.id}>
    <h3 id={book.id} className="font-semibold">{draft ? 'B · Reconstrucción' : 'A · Corte original'}</h3>
    <p>{book.journals.toLocaleString('es-MX')} {book.journals === 1 ? 'póliza' : 'pólizas'} en el diario</p>
    {accounts.length === 0 && <p>Sin auxiliares bancarios. Verifica el catálogo y la acreditación de cada cuenta.</p>}
    {accounts.map(account => {
      const amounts = accountAmounts(account);
      return <details key={account.id} className="mt-3 rounded-lg border p-3">
        <summary className="cursor-pointer">
          <strong>{account.code}</strong> · {account.name} · {amounts.lines.toLocaleString('es-MX')} {amounts.lines === 1 ? 'partida' : 'partidas'}
        </summary>
        <p>{draft ? 'Apertura' : 'Saldo inicial registrado en catálogo'} (MXN) · {amounts.opening ?? 'Por comprobar'}</p>
        {cash?.openings.filter(o => o.accountId === account.id).map(o =>
          <Opening key={o.proposal} entry={o} index={clearances} />)}
        {account.months.length === 0 ? <p>Sin movimientos en esta versión.</p> :
          <div className="overflow-x-auto"><table className="w-full text-right tabular-nums">
            <caption>Movimientos en pesos mexicanos</caption>
            <thead><tr><th scope="col">Periodo</th><th scope="col">Cargos</th><th scope="col">Abonos</th></tr></thead>
            <tbody>{account.months.map(m => {
              const byMonth = accountAmounts(account, m.period);
              return <tr key={m.period}><th scope="row">{periodNames[m.period]}</th>
                <td>{byMonth.debit}</td><td>{byMonth.credit}</td></tr>;
            })}</tbody>
            <tfoot><tr><th scope="row">Total</th><td>{amounts.debit}</td><td>{amounts.credit}</td></tr></tfoot>
          </table></div>}
      </details>;
    })}
  </section>;
}

const state = { pending: 'Por confirmar', approved: 'Aprobado', rejected: 'Rechazado' };

function ShortId({ value }: { value: string }) {
  return <span title={value}>{value.length > 20 ? value.slice(0, 8) + '…' + value.slice(-6) : value}</span>;
}

function CashReview({ data, accounts }: { data: RebuildCash; accounts: RebuildAccount[] }) {
  const codes = new Map(accounts.map(a => [a.id, a.code]));
  const lines = new Map(data.lines.map(l => [l.id, l]));
  const movements = new Map(data.movements.map(m => [m.id, m]));
  const pending = data.groups.filter(g => g.status === 'pending').length;
  return <section aria-label="Cruces bancarios de la reconstrucción" className="min-w-0 space-y-3 rounded-xl border p-4">
    <h3 className="font-semibold">Conciliación del borrador B</h3>
    <p>{data.groups.length} {data.groups.length === 1 ? 'cruce' : 'cruces'} · {pending} por confirmar.</p>
    <p>Las propuestas por confirmar reservan importes. Una aprobación parcial deja la póliza pendiente
      hasta que todas sus partidas estén cubiertas.</p>
    {data.groups.map(group => {
      const first = lines.get(group.parts[0]!.line)!;
      const totals = groupAmounts(group);
      return <details key={group.proposal} className="rounded-lg border p-3">
        <summary className="cursor-pointer tabular-nums">
          <strong>{state[group.status]}</strong> · {codes.get(first.accountId)} · {first.amount.startsWith('-') ? 'Salida' : 'Entrada'} de {totals.nominal} {first.currency}
          {first.currency === 'USD' && <> · {totals.mxn} MXN</>}
          {' · '}{group.parts.length}{group.parts.length === 1 ? ' aplicación' : ' aplicaciones'}
        </summary>
        <p>Cruce <ShortId value={group.proposal} /></p>
        {group.reason && <p>Propuesta · {group.reason}</p>}
        {group.reviewReason && <p>Revisión · {group.reviewReason}</p>}
        <ol className="divide-y">
          {group.parts.map(p => {
            const line = lines.get(p.line)!;
            const origin = movements.get(p.movement)!;
            return <li className="py-2 tabular-nums" key={p.line + '/' + p.movement}>
              <p>{dateLabel(line.date)} · {codes.get(line.accountId)} · <ShortId value={line.sourceKey} /></p>
              <p>Póliza <ShortId value={origin.journal} /> · Partida <ShortId value={origin.id} /></p>
              <p>{line.amount.startsWith('-') ? 'Salida' : 'Entrada'} · {presentMoney(p.nominal)} {line.currency}
                {line.currency === 'USD' && <> · Tipo de cambio {p.rate} MXN por USD · {presentMoney(p.mxn)} MXN</>}</p>
            </li>;
          })}
        </ol>
      </details>;
    })}
    {data.lines.length > 0 && <p>La columna Disponible indica el remanente después de reservas y aplicaciones.</p>}
    <TablaEjercicio title="Banco · Importes en la moneda de cada cuenta" rows={data.lines}
      columns={['Cuenta y referencia','Moneda','Importe','Reservado','Aplicado','Disponible']}
      row={l => <tr key={l.id}>
        <th scope="row">{codes.get(l.accountId)} · <ShortId value={l.sourceKey} /></th>
        <Celda label="Moneda">{l.currency}</Celda><Celda label="Importe">{presentMoney(l.amount)}</Celda>
        <Celda label="Reservado">{presentMoney(l.reserved)}</Celda><Celda label="Aplicado">{presentMoney(l.applied)}</Celda>
        <Celda label="Disponible">{presentMoney(l.remaining)}</Celda>
      </tr>} />
    <TablaEjercicio title="Partidas del corte A · Importes en MXN" rows={data.movements}
      columns={['Póliza y partida','Importe','Reservado','Aplicado','Disponible','Estado en B']}
      row={m => <tr key={m.id}>
        <th scope="row"><ShortId value={m.journal} /> · <ShortId value={m.id} /></th>
        <Celda label="Importe">{presentMoney(m.amount)}</Celda><Celda label="Reservado">{presentMoney(m.reserved)}</Celda>
        <Celda label="Aplicado">{presentMoney(m.applied)}</Celda><Celda label="Disponible">{presentMoney(m.remaining)}</Celda>
        <Celda label="Estado en B">{movementStatus(m)}</Celda>
      </tr>} />
  </section>;
}

export function ComparativoEjercicio({ comparison: model }: { comparison: RebuildComparison }) {
  const { snapshot, draft } = model.books;
  const pending = snapshot.journals - draft.journals;
  return <article className="space-y-4" aria-label="Comparativo de reconstrucción">
    <header>
      <p className="font-medium">Comparativo de simulación · Revisión {model.revision}</p>
      <h2 className="text-xl font-semibold">{model.company} · Ejercicio {model.year}</h2>
      <p>Corte del diario en UTC · {new Date(model.capturedAt).toISOString().slice(0, 19).replace('T', ' ')}</p>
    </header>
    {model.sourceChanged && <p role="alert">El origen cambió después del corte. Detén la preparación y pide al despacho que revise las diferencias.</p>}
    <p><strong>{pending.toLocaleString('es-MX')} {pending === 1 ? 'póliza' : 'pólizas'} {model.cash ? 'por incorporar al borrador' : 'sin propuesta'}</strong> de {snapshot.journals.toLocaleString('es-MX')} originales.</p>
    <p>Abre un auxiliar para ver sus movimientos. Un mismo código puede representar cuentas distintas en cada versión.</p>
    <div className="grid gap-4 lg:grid-cols-2">
      <BankBook book={snapshot} draft={false} />
      <BankBook book={draft} draft cash={model.cash} />
    </div>
    {model.cash && <CashReview data={model.cash} accounts={draft.accounts} />}
    <p>Todos los cambios se simulan en el borrador. El diario original permanece intacto y el cierre requiere su propia revisión.</p>
  </article>;
}

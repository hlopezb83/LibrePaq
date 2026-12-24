import { type RebuildAccount, type RebuildCash } from './rebuild-comparison';

export function requireScope(ok: boolean) {
  if (!ok) throw Error('El comparativo no corresponde al corte solicitado. Actualiza la revisión.');
}
function scaled(value: string, places: number) {
  const [integer, decimal = ''] = value.split('.');
  return BigInt(integer + decimal.padEnd(places, '0'));
}
export function cents(value: string) {
  return scaled(value, 2);
}
function absolute(n: bigint) {
  return n < 0n ? -n : n;
}
const rateUnit = 100000000n;
export function transitKey(opening: string, transitId: string) {
  return opening + '/' + transitId.trim().toUpperCase();
}
// Reproducir el redondeo de PostgreSQL, incluidos saldos negativos a medio centavo.
function convertedCents(nominal: bigint, fx: bigint) {
  const rounded = (absolute(nominal) * fx + rateUnit / 2n) / rateUnit;
  return nominal < 0n ? -rounded : rounded;
}
function verifyExchange(unit: 'MXN' | 'USD', value: { nominal: string; rate: string; mxn: string }) {
  const fx = scaled(value.rate, 8);
  requireScope(fx > 0n && (unit === 'MXN' ? fx === rateUnit : fx !== rateUnit));
  requireScope(cents(value.mxn) === convertedCents(cents(value.nominal), fx));
  return fx;
}
export function validateCash(data: RebuildCash, accounts: RebuildAccount[], year: number) {
  const banks = new Map(accounts.filter(a => a.isBank && a.postable).map(a => [a.id, a]));
  const live = new Set<string>();
  const approvedDates = new Map<string, string>();
  const ids = new Set<string>();
  const transit = new Map<string, { accountId: string; amount: bigint }>();
  const validYear = (date: string) => Number(date.slice(0, 4)) === year;
  for (const o of data.openings) {
    const bank = banks.get(o.accountId);
    requireScope(!ids.has(o.proposal) && validYear(o.date) && bank?.currency === o.currency);
    ids.add(o.proposal);
    requireScope(new Set(o.transit.map(t => t.id.toUpperCase())).size === o.transit.length &&
      o.transit.every(t => cents(t.amount) !== 0n));
    if (o.date.slice(-5) !== '01-01') {
      requireScope(cents(o.nominal) === 0n && o.transit.length === 0);
    }
    requireScope(o.transit.reduce((n, t) => n + cents(t.amount), cents(o.bankBalance)) === cents(o.nominal));
    verifyExchange(o.currency, o);
    if (o.status === 'rejected') continue;
    requireScope(!live.has(o.accountId));
    live.add(o.accountId);
    const opening = bank?.opening ?? null;
    requireScope(o.status === 'approved' ? opening !== null && cents(opening) === cents(o.mxn) : opening === null);
    if (o.status === 'approved') {
      approvedDates.set(o.accountId, o.date);
      for (const item of o.transit) {
        transit.set(transitKey(o.proposal, item.id), { accountId: o.accountId, amount: cents(item.amount) });
      }
    }
  }
  for (const bank of banks.values()) requireScope(bank.opening === null || live.has(bank.id));

  const lines = new Map(data.lines.map(l => [l.id, l]));
  const movements = new Set(data.movements.map(m => m.id));
  requireScope(lines.size === data.lines.length && movements.size === data.movements.length);
  const references = new Set<string>();
  for (const l of data.lines) {
    const start = approvedDates.get(l.accountId);
    const key = l.accountId + '/' + l.sourceKey;
    requireScope(validYear(l.date) && banks.get(l.accountId)?.currency === l.currency &&
      start !== undefined && start <= l.date && !references.has(key));
    references.add(key);
  }

  // Los renglones de banco se controlan en moneda original. Las partidas se controlan en MXN.
  const lineTotals = new Map<string, { reserved: bigint; applied: bigint }>();
  const movementTotals = new Map<string, { reserved: bigint; applied: bigint }>();
  function add(totals: typeof lineTotals, id: string, key: 'reserved' | 'applied', value: string) {
    const sum = totals.get(id) ?? { reserved: 0n, applied: 0n };
    sum[key] += cents(value);
    totals.set(id, sum);
  }
  const assigned = new Set<string>();
  for (const c of data.clearances ?? []) {
    const key = transitKey(c.opening, c.transitId);
    const item = transit.get(key);
    const line = lines.get(c.line);
    if (!line || !item) throw Error('La liquidación requiere una partida en tránsito aprobada y una línea del banco.');
    requireScope(!ids.has(c.proposal) && line.accountId === item.accountId && cents(line.amount) === item.amount);
    ids.add(c.proposal);
    if (c.status === 'rejected') continue;
    requireScope(!assigned.has(key) && !lineTotals.has(c.line));
    assigned.add(key);
    lineTotals.set(c.line, {
      reserved: c.status === 'pending' ? absolute(item.amount) : 0n,
      applied: c.status === 'approved' ? absolute(item.amount) : 0n
    });
  }
  const conversions = new Map<string, { rate: bigint; mxn: bigint }>();
  for (const group of data.groups) {
    requireScope(!ids.has(group.proposal));
    ids.add(group.proposal);
    const seen = new Set<string>();
    const first = lines.get(group.parts[0]!.line);
    for (const part of group.parts) {
      const line = lines.get(part.line);
      if (!line || !first || !movements.has(part.movement)) throw Error('El cruce contiene una referencia ajena al corte.');
      const pair = part.line + '/' + part.movement;
      requireScope(!seen.has(pair) && line.accountId === first.accountId &&
        line.amount.startsWith('-') === first.amount.startsWith('-'));
      seen.add(pair);
      requireScope(cents(part.nominal) > 0n && cents(part.mxn) > 0n);
      const fx = verifyExchange(line.currency, part);
      if (group.status === 'rejected') continue;
      const used = conversions.get(line.id) ?? { rate: fx, mxn: 0n };
      requireScope(used.rate === fx);
      used.mxn += cents(part.mxn);
      conversions.set(line.id, used);
      const key = group.status === 'approved' ? 'applied' : 'reserved';
      add(lineTotals, part.line, key, part.nominal);
      add(movementTotals, part.movement, key, part.mxn);
    }
  }
  function reconcile(totals: typeof lineTotals, row: RebuildCash['lines'][number] | RebuildCash['movements'][number]) {
    const sum = totals.get(row.id);
    const applied = cents(row.applied), reserved = cents(row.reserved), remaining = cents(row.remaining);
    requireScope(applied === (sum?.applied ?? 0n) && reserved === (sum?.reserved ?? 0n) &&
      remaining >= 0n && applied + reserved + remaining === absolute(cents(row.amount)));
  }
  for (const line of data.lines) {
    requireScope(cents(line.amount) !== 0n);
    reconcile(lineTotals, line);
    const used = conversions.get(line.id);
    if (used) {
      const total = convertedCents(absolute(cents(line.amount)), used.rate);
      // El último centavo en la moneda de origen y en MXN se debe agotar a la vez.
      const remaining = cents(line.remaining);
      requireScope(used.mxn + convertedCents(remaining, used.rate) === total &&
        (used.mxn === total) === (remaining === 0n));
    }
  }
  for (const m of data.movements) {
    requireScope(cents(m.amount) > 0n);
    reconcile(movementTotals, m);
  }
}

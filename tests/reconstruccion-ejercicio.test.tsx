import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { accountAmounts, readRebuildComparison } from '../src/shared/rebuild-comparison';
import { ComparativoEjercicio } from '../src/views/reconstruccion/ComparativoEjercicio';
import { getRequiredSupabase } from '../src/lib/supabase';
import { fetchRebuildComparison } from '../src/lib/rebuild-comparison';
import { withLocalQueries } from './supabase-lecturas-locales';

const scope = { company: 'simulacion', year: 2026, run: crypto.randomUUID(), minimumRevision: 2 };

test('El lector solicita exclusivamente la comparación y conserva las negativas de acceso', async () => {
  const calls: unknown[] = [];
  await withLocalQueries((url, init) => {
    expect(url.pathname).toBe('/rest/v1/rpc/rebuild_exercise');
    calls.push(JSON.parse(String(init?.body)));
    if (calls.length === 1) return Response.json(sample());
    return Response.json({ code: '42501', message: 'Permiso revocado' }, { status: 403 });
  }, async () => {
    const db = getRequiredSupabase();
    const result = await fetchRebuildComparison(db, scope);
    expect(result.books.snapshot.journals).toBe(783);
    await expect(fetchRebuildComparison(db, scope)).rejects.toThrow('Permiso revocado');
  });
  expect(calls).toEqual(Array(2).fill({ p_company: scope.company, p_year: scope.year, p_action: 'read', p_data: {} }));
});
function sample() {
  const bank = {
    code: '102-01-001', name: 'Original', currency: 'MXN', id: crypto.randomUUID(),
    bankId: null, parent: null, isBank: true, postable: true, opening: '0.00',
    months: [{ period: 12, debit: '9999999999999999.99', credit: '0.01', lines: 1 },
      { period: 13, debit: '0.02', credit: '0.00', lines: 1 }]
  };
  return {
    ...scope, revision: 2, sourceDigest: 'e'.repeat(64), sourceChanged: false,
    simulation: true, permission: 'read', capturedAt: '2026-12-22T10:00:00+00:00', request: null,
    receiptRevision: null,
    books: {
      snapshot: { id: crypto.randomUUID(), journals: 783, accounts: [bank] },
      draft: { id: crypto.randomUUID(), journals: 1, accounts: [
        { ...bank, opening: null, name: 'Banco ficticio', id: crypto.randomUUID(), bankId: crypto.randomUUID(),
          months: [{ period: 10, debit: '1.00', credit: '0.00', lines: 1 }] }
      ] }
    }
  };
}

test('El comparativo conserva centavos, ajustes del 13, saldo cero y apertura pendiente por separado', () => {
  const result = readRebuildComparison(sample(), scope);
  const a = result.books.snapshot.accounts[0]!;
  const b = result.books.draft.accounts[0]!;
  expect(accountAmounts(a)).toEqual({ lines: 2, opening: '0.00', debit: '10,000,000,000,000,000.01', credit: '0.01' });
  expect(accountAmounts(a, 13).debit).toBe('0.02');
  expect(accountAmounts(b)).toEqual({ lines: 1, opening: null, debit: '1.00', credit: '0.00' });
  const html = renderToStaticMarkup(<ComparativoEjercicio comparison={result} />);
  expect(html).toContain('782 pólizas sin propuesta');
  expect(html).toContain('Ajustes de cierre');
  expect(html).toContain('Por comprobar');
  expect(html).not.toContain('role="alert"');
  expect(html).not.toContain('<button');
});

test('Una respuesta de otra empresa, año, versión o revisión no se presenta', () => {
  const snapshot = sample();
  for (const invalid of [{ company: 'otra' }, { year: 2027 }, { run: crypto.randomUUID() }, { revision: 1 }, { simulation: false }]) {
    expect(() => readRebuildComparison({ ...snapshot, ...invalid }, scope)).toThrow();
  }
  const result = readRebuildComparison({ ...snapshot, sourceChanged: true }, scope);
  expect(renderToStaticMarkup(<ComparativoEjercicio comparison={result} />)).toContain('role="alert"');
});

test('Se rechazan cruces entre versiones, duplicados, meses inválidos y cantidades redondeadas', () => {
  const s = sample();
  const a = s.books.snapshot.accounts[0]!;
  const b = s.books.draft.accounts[0]!;
  for (const wrong of [
    { id: a.id }, { bankId: null }, { parent: a.id },
    { months: [...b.months, ...b.months] },
    { months: [{ ...b.months[0], period: 14 }] },
    { months: [{ ...b.months[0], debit: '10.004' }] },
    { months: [{ ...b.months[0], debit: 10.01 }] }
  ]) {
    const invalid = structuredClone(s);
    Object.assign(invalid.books.draft.accounts[0]!, wrong);
    expect(() => readRebuildComparison(invalid, scope)).toThrow();
  }
  s.books.draft.accounts.push({ ...b, id: crypto.randomUUID() });
  expect(() => readRebuildComparison(s, scope)).toThrow();
});

function cashExample() {
  const base = sample();
  const mx = base.books.draft.accounts[0]!;
  const usd = { ...mx, id: crypto.randomUUID(), code: '102-01-002', bankId: crypto.randomUUID(),
    name: 'Divisas', currency: 'USD', opening: '-18.01' };
  const statement = { id: crypto.randomUUID(), accountId: usd.id, sourceKey: 'USD-1', currency: 'USD',
    date: '2026-02-18', amount: '-100.00', reserved: '10.00', applied: '80.00', remaining: '10.00' };
  const part = { line: statement.id, movement: 'm1', nominal: '50.00', rate: '17.50', mxn: '875.00' };
  const opening = { proposal: crypto.randomUUID(), accountId: usd.id, date: '2026-01-01', currency: 'USD',
    status: 'approved', nominal: '-1.00', bankBalance: '-2.00', rate: '18.00500000', mxn: '-18.01',
    transit: [{ id: 't1', amount: '1.00', evidence: 'sha256:' + 'a'.repeat(64) }] };
  return {
    ...base, books: { ...base.books, draft: { ...base.books.draft, accounts: [mx, usd] } },
    cash: {
      openings: [
        opening,
        { ...opening, proposal: crypto.randomUUID(), accountId: mx.id, status: 'pending', currency: 'MXN',
          nominal: '0', bankBalance: '0', mxn: '0', rate: '1', transit: [] }
      ],
      lines: [statement],
      groups: [
        { proposal: crypto.randomUUID(), status: 'approved', reason: 'Pago agrupado', parts: [
          part, { ...part, movement: 'm2', nominal: '30.00', mxn: '525.00' }
        ] },
        { proposal: crypto.randomUUID(), status: 'pending', reason: 'Saldo pendiente', parts: [
          { ...part, movement: 'm2', nominal: '10.00', mxn: '175.00' }
        ] },
        { proposal: crypto.randomUUID(), status: 'rejected', reason: 'Se descartó la duplicación', parts: [part] }
      ],
      movements: [
        { id: 'm1', journal: 'j1', posted: true, amount: '875.00', reserved: '0', applied: '875.00', remaining: '0' },
        { id: 'm2', journal: 'j2', posted: false, amount: '800.00', reserved: '175.00', applied: '525.00', remaining: '100' }
      ]
    }
  };
}

test('Apertura negativa en USD, apertura pendiente por cero y aplicación agrupada con saldo parcial', () => {
  const s = cashExample();
  Object.assign(s.cash.movements[0]!, { direction: 'out', period: 13 });
  const model = readRebuildComparison(s, scope);
  expect(model.cash?.movements[0]).toMatchObject({ direction: 'out', period: 13 });
  const html = renderToStaticMarkup(<ComparativoEjercicio comparison={model} />);
  for (const expected of ['Apertura comprobada', 'Apertura por confirmar', 'Por comprobar', '18.00500000 MXN por USD',
    '-18.01 MXN', 'Comprueba cada partida en tránsito contra el banco', '2 aplicaciones', '50.00 USD', '875.00 MXN', 'Se descartó la duplicación',
    'Póliza preparada', 'Reclasificación parcial', '80.00 USD', '1,400.00 MXN', 'Disponible', 'por incorporar al borrador']) {
    expect(html).toContain(expected);
  }
  expect(html).not.toContain('sha256:');
  expect(html).not.toContain('<button');
  expect(html).not.toContain('sin propuesta');
});

test('Se rechazan aperturas incoherentes, tasa uno en USD, partidas ajenas y sobreaplicaciones', () => {
  const invalid: Array<(s: ReturnType<typeof cashExample>) => void> = [
    s => { s.cash.openings[0]!.bankBalance = '-1.99'; },
    s => { s.cash.openings[0]!.date = '2026-08-01'; },
    s => { s.cash.openings[0]!.transit[0]!.evidence = ''; },
    s => { s.cash.openings[0]!.status = 'pending'; Object.assign(s.books.draft.accounts[1]!, { opening: null }); },
    s => { s.cash.openings[0]!.mxn = '-18.00'; },
    s => { s.cash.openings[1]!.status = 'approved'; },
    s => { s.cash.openings.push({ ...s.cash.openings[0]!, proposal: crypto.randomUUID() }); },
    s => { s.cash.lines[0]!.date = '2025-01-01'; },
    s => { s.cash.lines[0]!.accountId = s.books.snapshot.accounts[0]!.id; },
    s => { s.cash.lines[0]!.currency = 'MXN'; },
    s => { s.cash.lines[0]!.remaining = '-1.00'; s.cash.lines[0]!.amount = '-89.00'; },
    s => { s.cash.lines[0]!.reserved = '0'; s.cash.lines[0]!.remaining = '20.00'; },
    s => { s.cash.movements[0]!.remaining = '0.01'; },
    s => { s.cash.groups[0]!.parts[0]!.rate = '1'; },
    s => { s.cash.groups[0]!.parts[0]!.rate = '17.500000001'; },
    s => { s.cash.groups[1]!.parts[0]!.rate = '17.50000001'; },
    s => { s.cash.groups[0]!.parts[0]!.mxn = '874.99'; },
    s => { s.cash.groups[0]!.parts[0]!.movement = 'partida-ajena'; },
    s => { s.cash.groups[0]!.parts[0]!.movement = 'm2'; },
    s => { s.cash.groups[0]!.parts[0]!.line = crypto.randomUUID(); },
    s => { s.cash.groups[2]!.status = 'approved'; }
  ];
  for (const change of invalid) {
    const s = cashExample();
    change(s);
    expect(() => readRebuildComparison(s, scope)).toThrow();
  }
});

test('El total redondeado de dos abonos en USD debe agotar simultáneamente el nominal y el equivalente de la línea', () => {
  for (const [rate, mxn, valid] of [['17.50', '0.18', false], ['17.49', '0.17', false], ['18', '0.18', true]] as const) {
    const s = cashExample();
    const group = s.cash.groups[0]!;
    s.cash.groups = [group];
    Object.assign(s.cash.lines[0]!, { amount: '0.02', applied: '0.02', reserved: '0', remaining: '0' });
    for (const part of group.parts) Object.assign(part, { nominal: '0.01', rate, mxn });
    for (const m of s.cash.movements) {
      Object.assign(m, { amount: mxn, applied: mxn, reserved: '0', remaining: '0', posted: true });
    }
    if (valid) expect(readRebuildComparison(s, scope).cash?.lines[0]?.remaining).toBe('0');
    else expect(() => readRebuildComparison(s, scope)).toThrow();
  }
});

test('Una reserva parcial en USD debe dejar un remanente convertible a centavos', () => {
  const s = cashExample();
  const part = s.cash.groups[0]!.parts[0]!;
  s.cash.groups = [{ ...s.cash.groups[0]!, status: 'pending', parts: [{ ...part, nominal: '0.01', mxn: '0.18' }] }];
  Object.assign(s.cash.lines[0]!, { amount: '0.02', applied: '0', reserved: '0.01', remaining: '0.01' });
  s.cash.movements = [{ id: 'm1', journal: 'j1', posted: false, amount: '0.35', applied: '0', reserved: '0.18', remaining: '0.17' }];
  expect(() => readRebuildComparison(s, scope)).toThrow();
});

function clearanceExample() {
  const s = cashExample();
  const opening = s.cash.openings[0]!;
  const line = { ...s.cash.lines[0]!, id: crypto.randomUUID(), sourceKey: 'ABONO-2025',
    amount: '1.00', reserved: '0.00', applied: '1.00', remaining: '0.00' };
  const clearance = { proposal: crypto.randomUUID(), opening: opening.proposal,
    transitId: ' T1 ', line: line.id, status: 'approved', reason: 'Rastreo comprobado' };
  const unassigned = { id: 'm3', journal: 'j3', posted: false,
    amount: '90.00', reserved: '0', applied: '0', remaining: '90.00' };
  s.cash.movements.push(unassigned);
  s.cash.lines.push(line);
  return { ...s, cash: { ...s.cash, clearances: [clearance] } };
}

test('Un tránsito usa una sola línea del banco, libera el rechazo y conserva la partida sin propuesta', () => {
  const s = clearanceExample();
  const line = s.cash.lines[1]!;
  const clearance = s.cash.clearances[0]!;
  function render() {
    const model = readRebuildComparison(s, scope);
    return renderToStaticMarkup(<ComparativoEjercicio comparison={model} />);
  }
  expect(render()).toContain('Liquidada sin nueva póliza');
  expect(render()).toContain('Todas las partidas de apertura quedaron liquidadas');
  expect(render()).toContain('Sin propuesta activa');
  expect(render()).toContain('ABONO-2025');
  clearance.status = 'pending';
  Object.assign(line, { reserved: '1', applied: '0' });
  expect(render()).toContain('por liquidar');
  clearance.status = 'rejected';
  Object.assign(line, { reserved: '0', remaining: '1' });
  expect(render()).toContain('Vínculo rechazado');
  expect(render()).toContain('Pendiente de identificar');
});

test('Se bloquean vínculos de tránsito repetidos o incompatibles con la cuenta, el signo y las reservas', () => {
  const invalid: Array<(s: ReturnType<typeof clearanceExample>) => void> = [
    s => { s.cash.clearances[0]!.opening = s.cash.openings[1]!.proposal; },
    s => { s.cash.lines[1]!.amount = '-1'; },
    s => { s.cash.lines[1]!.accountId = s.books.draft.accounts[0]!.id; },
    s => { s.cash.clearances.push({ ...s.cash.clearances[0]!, proposal: crypto.randomUUID() }); },
    s => { s.cash.clearances[0]!.transitId = 'otra'; },
    s => { s.cash.clearances[0]!.line = s.cash.lines[0]!.id; },
    s => {
      const part = s.cash.groups[0]!.parts[0]!;
      s.cash.groups.push({ proposal: crypto.randomUUID(), status: 'pending', reason: 'Duplicaría la apertura',
        parts: [{ ...part, line: s.cash.lines[1]!.id, nominal: '1', mxn: '17.50', movement: 'm3' }] });
      Object.assign(s.cash.movements[2]!, { reserved: '17.50', remaining: '72.50' });
    }
  ];
  for (const change of invalid) {
    const s = clearanceExample();
    change(s);
    expect(() => readRebuildComparison(s, scope)).toThrow();
  }
});

import { inactiveRegistry } from './padron-fixture';
import { expect, test } from 'bun:test';
import { annualClosing } from '../src/lib/supabase/supabase-annual-closing';
import { withLocalQueries } from './supabase-lecturas-locales';

const company = { id: 'comp45', current_year: 2026, current_period: 12, name: 'Prueba' };
const accounts = [
  ['capital', '305-01-001', 'CAPITAL', 'ACREEDORA', '305.01'],
  ['sales', '401-01-001', 'INGRESOS', 'ACREEDORA', '401.01'],
  ['expense', '601-01-001', 'GASTOS', 'DEUDORA', '601.01']
].map(([id, code, type, nature, sat_group_code]) => ({
  id, code, type, nature, sat_group_code, name: id, company_id: company.id,
  is_affectable: true, initial_balance: 0, level: 3
}));
const ack = {
  closed: true, polizaId: 'close45', companyId: company.id, switchedToPeriod13: false,
  ejercicio: 2026, periodo: 13, folio: 2
};

function fixture(response: () => Response, locked = false) {
  const writes: string[] = [];
  const calls: string[] = [];
  const payloads: Record<string, unknown>[] = [];
  const respond = (url: URL, init?: RequestInit) => {
    const op = url.pathname.split('/').at(-1)!;
    calls.push(op);
    if (op === 'bank_registry') return Response.json(inactiveRegistry);
    if (op === 'companies') return Response.json([company]);
    if (op === 'period_locks') {
      expect(url.searchParams.get('periodo')).toBe('eq.13');
      return Response.json([{ is_locked: locked }]);
    }
    if (op === 'accounts') return Response.json(accounts);
    if (op === 'get_company_movement_summary_rpc') {
      return Response.json([
        { account_id:'sales', ejercicio:2026, periodo:12, cargo:0, abono:50, origin:'MANUAL' },
        { account_id:'expense', ejercicio:2026, periodo:13, cargo:4.99, abono:0, origin:'MANUAL' },
        { account_id:'sales', ejercicio:2026, periodo:13, cargo:50, abono:0, origin:'CIERRE_ANUAL' }
      ]);
    }
    writes.push(op);
    if (op !== 'erp_close_year') throw new Error('Escritura fuera del cierre');
    payloads.push(JSON.parse(String(init?.body)));
    return response();
  };
  return { respond, writes, calls, payloads };
}

test('el cierre conserva el ajuste P13 y admite la respuesta anterior y la nueva', async () => {
  for (const reply of [ack, { ...ack, utilidadTraspasada: 45.01 }]) {
    const db = fixture(() => Response.json(reply));
    await withLocalQueries(db.respond, async () => {
      expect(await annualClosing.closeYearPoliza(company.id, false, 2026))
        .toEqual({ closed: true, polizaId: 'close45', utilidadTraspasada: 45.01 });
    });
    expect(db.writes).toEqual(['erp_close_year']);
    expect(db.calls.filter(call => call === 'accounts')).toHaveLength(1);
    expect(db.payloads[0]).toMatchObject({
      p_company_id: company.id, p_ejercicio: 2026, p_switch_to_period_13: false,
      p_movements: [
        { account_id: 'sales', cargo: 50, abono: 0 },
        { account_id: 'expense', cargo: 0, abono: 4.99 },
        { account_id: 'capital', cargo: 0, abono: 45.01 }
      ]
    });
  }
});

test('una confirmación ajena o una balanza obsoleta no dispara reintentos ni borrados', async () => {
  for (const mismatch of [
    { companyId: 'otra' }, { ejercicio: 2025 }, { periodo: 12 },
    { utilidadTraspasada: 45.02 }, { switchedToPeriod13: true }, { polizaId: ' ' }, null
  ]) {
    const db = fixture(() => mismatch ? Response.json({ ...ack, ...mismatch })
      : Response.json({ code: 'P0001', message: 'CIERRE_DESACTUALIZADO: Revise la balanza' }, { status: 400 }));
    await withLocalQueries(db.respond, async () => {
      await expect(annualClosing.closeYearPoliza(company.id, { switchToPeriod13: false }))
        .rejects.toThrow(mismatch ? 'No se pudo confirmar' : 'CIERRE_DESACTUALIZADO');
    });
    expect(db.writes).toEqual(['erp_close_year']);
  }
});

test('un año inválido o el periodo 13 bloqueado detiene el cierre antes de leer la balanza', async () => {
  const db = fixture(() => Response.json(ack), true);
  await withLocalQueries(db.respond, async () => {
    await expect(annualClosing.closeYearPoliza(company.id, 0)).rejects.toThrow('ejercicio');
    await expect(annualClosing.closeYearPoliza(company.id, 2026)).rejects.toThrow('CERRADO');
  });
  expect(db.calls).toEqual(['companies', 'companies', 'period_locks']);
});

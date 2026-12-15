import { expect, test } from 'bun:test';
import { supabaseAnnualTax } from '../src/lib/supabase/supabase-annual-tax';
import { withLocalQueries } from './supabase-lecturas-locales';
import type { SaveAnnualTaxInputsPayload } from '../src/shared/types/annual-tax.types';

const rpc = 'save_annual_tax_inputs_atomic';
const companyId = 'prueba-cierre';
const inputs = {
  companyId, ejercicio: 2026, inpcCierreAnterior: 130, inpcCierreActual: 135, cucaInicial: 300,
  aportacionesCapital: 20, reduccionesCapital: 10, cufinInicial: 70, dividendosPagados: 0,
  ptuPagadaAnterior: 100, noDeduciblesManual: 0, pagosProvisionalesEfectuados: 1275.89,
};
const expected = {
  inpc_cierre_anterior: 130, inpc_cierre_actual: 135, cuca_inicial: 300,
  aportaciones_capital: 20, reducciones_capital: 10, cufin_inicial: 70, dividendos_pagados: 0,
  ptu_pagada_anterior: 100, no_deducibles_manual: 0,
};

async function save(changes: Partial<SaveAnnualTaxInputsPayload> = {}, error?: string, failedRead?: string) {
  const calls: string[] = [];
  const writes: unknown[] = [];
  const payload = { ...inputs, ...changes };
  const amount = payload.pagosProvisionalesEfectuados;
  await withLocalQueries((url, init) => {
    const table = url.pathname.split('/').at(-1)!;
    if (init?.method === 'POST') {
      calls.push(url.pathname);
      writes.push(JSON.parse(String(init.body)));
      if (error) return Response.json({ message: error }, { status: 400 });
      return new Response(null, { status: 204 });
    }
    if (table === 'period_locks') {
      calls.push('lock ' + url.searchParams.get('periodo'));
      return Response.json([]);
    }
    calls.push(table);
    if (table === failedRead) return Response.json({ message: 'Lectura interrumpida' }, { status: 403 });
    if (table === 'companies') return Response.json([{ id: companyId, name: 'Laboratorio', rfc: 'AAA010101AAA',
      current_year: 2026, current_period: 12, regimen_fiscal: '601', codigo_postal: '01000' }]);
    if (table === 'annual_tax_snapshots') return Response.json([{ company_id: companyId, ejercicio: 2026, ...expected }]);
    if (table === 'tax_parameters') return Response.json([{ company_id: companyId, ejercicio: 2026, periodo: 13,
      pagos_provisionales_anteriores: amount ?? 493.12, override_pagos_anteriores: true }]);
    return Response.json([]);
  }, async () => {
    const result = supabaseAnnualTax.saveAnnualTaxInputs(companyId, payload);
    if (error) await expect(result).rejects.toThrow(error);
    else if (failedRead) await expect(result).rejects.toThrow('Se guardaron los datos del cierre');
    else {
      const summary = await result;
      expect(summary.determination.pagosProvisionalesEfectuados).toBe(amount ?? 493.12);
    }
  });
  const beforeRead = ['lock eq.12', 'lock eq.13', '/rest/v1/rpc/' + rpc];
  expect(calls.slice(0, 3)).toEqual(beforeRead);
  if (error) expect(calls).toEqual(beforeRead);
  else expect(calls.slice(3)).toContain('tax_parameters');
  expect(writes).toHaveLength(1);
  return writes[0];
}

test('En una sola RPC se guardan el cierre y el pago, sin leer parámetros obsoletos en el navegador', async () => {
  expect(await save()).toEqual({
    p_company_id: companyId, p_ejercicio: 2026, p_snapshot: expected, p_pagos_provisionales: 1275.89,
  });
});

test('Omitir el pago conserva el importe guardado y un cero explícito lo cambia', async () => {
  expect(await save({ pagosProvisionalesEfectuados: undefined })).toMatchObject({ p_pagos_provisionales: null });
  expect(await save({ pagosProvisionalesEfectuados: 0 })).toMatchObject({ p_pagos_provisionales: 0 });
});

test('El cierre distingue campos opcionales omitidos de la limpieza explícita de sueldos 605', async () => {
  expect(await save({ deduccionesPersonales: 123.455, sueldos605Inputs: null })).toMatchObject({
    p_snapshot: { ...expected, deducciones_personales: 123.46, sueldos_605_inputs: null },
  });
});

test('Los datos de otra empresa o montos no finitos nunca se envían al servidor', async () => {
  const writes: string[] = [];
  await withLocalQueries((url, init) => {
    if (init?.method !== 'GET') writes.push(url.pathname);
    return Response.json([]);
  }, async () => {
    for (const change of [{ companyId: 'ajena' }, { pagosProvisionalesEfectuados: Number.NaN },
      { cucaInicial: Number.POSITIVE_INFINITY }, { deduccionesPersonales: Number.NEGATIVE_INFINITY }]) {
      await expect(supabaseAnnualTax.saveAnnualTaxInputs(companyId, { ...inputs, ...change })).rejects.toThrow();
    }
  });
  expect(writes).toEqual([]);
});

test('El error de la transacción llega a la pantalla sin reintentos parciales ni lectura del resumen', async () => {
  for (const message of ['No se pudieron guardar los pagos', 'PERIOD_LOCKED', 'RPC inexistente']) await save({}, message);
});

test('Si falla la consulta tras la confirmación, el mensaje reconoce el guardado y evita mostrar ceros', async () => {
  for (const table of ['annual_tax_snapshots', 'tax_parameters']) await save({}, undefined, table);
});

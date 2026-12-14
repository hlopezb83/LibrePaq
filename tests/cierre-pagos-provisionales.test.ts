import { expect, test } from 'bun:test';
import { supabaseAnnualTax } from '../src/lib/supabase/supabase-annual-tax';
import { withLocalQueries } from './supabase-lecturas-locales';

const companyId = 'prueba-cierre';
const inputs = {
  companyId, ejercicio: 2026, inpcCierreAnterior: 130, inpcCierreActual: 135, cucaInicial: 300,
  aportacionesCapital: 20, reduccionesCapital: 10, cufinInicial: 70, dividendosPagados: 0,
  ptuPagadaAnterior: 100, noDeduciblesManual: 0, pagosProvisionalesEfectuados: 1275.89,
};
const amounts = {
  coeficiente_utilidad: 0.1584, perdidas_fiscales_pendientes: 1520.04,
  saldo_favor_iva_anterior: 830.85, tipo_cambio_dof_cierre: 19.8437, ptu_pagada_ejercicio: 175.25,
};
const previous = { company_id: companyId, ejercicio: 2026, periodo: 12, ...amounts };
const payment = { company_id: companyId, ejercicio: 2026, periodo: 13,
  pagos_provisionales_anteriores: 1275.89, override_pagos_anteriores: true };

async function save(previousRows: unknown, failAt?: 'invalid' | 'read' | 'annual_tax_snapshots' | 'tax_parameters', amount?: number) {
  const writes: string[] = [];
  const reads: URLSearchParams[] = [];
  let params: unknown;
  let snapshot: unknown;
  const unavailable = () => Response.json({ message: 'Servicio temporalmente indisponible' }, { status: 403 });
  await withLocalQueries((url, init) => {
    const table = url.pathname.split('/').at(-1)!;
    if (init?.method === 'POST') {
      writes.push(table);
      if (failAt === table) return unavailable();
      if (table === 'tax_parameters' && url.searchParams.get('on_conflict') === 'company_id,ejercicio,periodo') {
        params = JSON.parse(String(init.body));
      }
      if (table === 'annual_tax_snapshots') snapshot = JSON.parse(String(init.body));
      return new Response(null, { status: 201 });
    }
    if (table === 'companies') return Response.json([{ id: companyId, name: 'Laboratorio', rfc: 'AAA010101AAA',
      current_year: 2026, current_period: 12, regimen_fiscal: '601', codigo_postal: '01000' }]);
    if (table === 'annual_tax_snapshots') return Response.json(snapshot ? [snapshot] : []);
    if (table === 'tax_parameters') {
      if (url.searchParams.has('limit')) {
        reads.push(url.searchParams);
        return failAt === 'read' ? unavailable() : Response.json(previousRows);
      }
      return Response.json(params ? [params] : []);
    }
    return Response.json([]);
  }, async () => {
    const result = supabaseAnnualTax.saveAnnualTaxInputs(companyId, {
      ...inputs, pagosProvisionalesEfectuados: amount ?? inputs.pagosProvisionalesEfectuados,
    });
    if (failAt === 'invalid') await expect(result).rejects.toThrow();
    else if (failAt) await expect(result).rejects.toThrow('indisponible');
    else {
      const summary = await result;
      expect(summary.determination.pagosProvisionalesEfectuados).toBe(amount ?? 1275.89);
    }
  });
  expect(reads).toHaveLength(1);
  expect(Object.fromEntries(reads[0]!)).toMatchObject({
    company_id: 'eq.' + companyId, ejercicio: 'eq.2026', periodo: 'in.(13,12,0)', order: 'periodo.desc', limit: '1',
  });
  return { writes, params };
}

test('La lectura fallida o incompleta detiene el cierre antes de escribir saldos y parámetros', async () => {
  expect((await save(null, 'read')).writes).toEqual([]);
  for (const invalid of [null, {}, [previous, previous], [{ ...previous, periodo: 1 }],
    [{ ...previous, company_id: 'otra' }], [{ ...previous, coeficiente_utilidad: undefined }],
    [{ ...previous, ejercicio: 2025 }], [{ ...previous, tipo_cambio_dof_cierre: 'NaN' }]]) {
    expect((await save(invalid, 'invalid')).writes).toEqual([]);
  }
});

test('El primer cierre hereda los importes de diciembre o crea los valores iniciales tras consulta vacía', async () => {
  const result = await save([{ ...previous, tipo_cambio_dof_cierre: '19.8437' }]);
  expect(result.writes).toEqual(['annual_tax_snapshots', 'tax_parameters']);
  expect(result.params).toEqual({ ...payment, ...amounts });
  expect((await save([{ ...previous, periodo: 0 }])).params).toEqual({ ...payment, ...amounts });
  expect((await save([])).params).toEqual({ ...payment, coeficiente_utilidad: 0, perdidas_fiscales_pendientes: 0,
    saldo_favor_iva_anterior: 0, tipo_cambio_dof_cierre: 0, ptu_pagada_ejercicio: 0 });
});

test('En un cierre ya capturado solo se cambian pagos, incluido un cero explícito', async () => {
  expect((await save([{ ...previous, periodo: 13 }], undefined, 0)).params)
    .toEqual({ ...payment, pagos_provisionales_anteriores: 0 });
});

test('Un fallo al guardar el resumen o los parámetros se comunica y detiene las siguientes operaciones', async () => {
  expect((await save([], 'annual_tax_snapshots')).writes).toEqual(['annual_tax_snapshots']);
  expect((await save([], 'tax_parameters')).writes).toEqual(['annual_tax_snapshots', 'tax_parameters']);
});

import { expect, spyOn, test } from 'bun:test';
import { getRequiredSupabase } from '../src/lib/supabase';
import * as audit from '../src/lib/supabase/audit-logger';
import { persistAutoPolizaWithClient } from '../src/lib/supabase/supabase-cfdi-poliza-persist';
import { persistConcentratedPolizaGroupWithClient } from '../src/lib/supabase/supabase-cfdi-poliza-batch-helpers';
import { withLocalQueries } from './supabase-lecturas-locales';

const companyId = 'empresa';
const period = { polizaType: 'EGRESO' as const, accountingDate: '2026-01-16', year: 2026, period: 1 };
const movimiento = { accountId: 'a', accountCode: '601', accountName: 'Gastos', referencia: 'F', concepto: 'Gasto',
  cargo: 10.15, abono: 0, cfdiUuid: 'A', rfcContraparte: 'XAXX010101000', cfdiTotal: 10.15, cfdiMoneda: 'MXN', cfdiTipoCambio: 1 };

function registrar(lote: boolean, pilot: boolean) {
  const client = getRequiredSupabase();
  if (lote) return persistConcentratedPolizaGroupWithClient({
    client, companyId, pilot, groupingMode: 'BY_DAY', effectiveDedByCfdiId: new Map([['a', 75], ['b', 75]]),
    grp: { ...period, groupKey: 'enero', concepto: 'Gasto', cfdiIds: ['a', 'b'], cfdiUuids: ['A', 'B'],
      primaryUuid: 'A', movements: [movimiento, { ...movimiento, cargo: 0, abono: 10.15, cfdiUuid: 'B' }] }
  });
  return persistAutoPolizaWithClient({
    ...period, client, pilot, cfdiId: 'a', cfdi: { companyId, uuid: 'A', tipoComprobante: 'I' },
    polizaId: 'unidad', polizaConcept: 'Gasto', now: '2026-01-16T00:00:00Z', persistedDeductiblePct: 75,
    movementsToInsert: [true, false].map(cargo => ({
      id: cargo ? 'm1' : 'm2', poliza_id: 'unidad', account_id: 'a', account_code: '601', account_name: 'Gastos',
      referencia: 'F', concepto: 'Gasto', cargo: cargo ? 10.15 : 0, abono: cargo ? 0 : 10.15,
      cfdi_uuid: 'A', business_segment_id: null
    }))
  });
}

type Escenario = 'atómica' | 'denegada' | 'reintento' | 'agotado' | 'movimientos' | 'documentos' | 'vínculo' | 'sin tabla' | 'lectura' | 'duplicado' | 'deducción';
async function ejecutar(lote: boolean, escenario: Escenario, pilot = true) {
  let atomicas = 0;
  const folios: number[] = [];
  const escrituras: string[] = [];
  const log = spyOn(audit, 'logCompanyAuditEvent').mockImplementation(() => {});
  const fallo = (message: string, code = '42501') => Response.json({ message, code }, { status: 409 });
  try {
    await withLocalQueries((url, init) => {
      const table = url.pathname.split('/').at(-1)!;
      const body = init?.body && JSON.parse(String(init.body));
      if (table === 'upsert_poliza_atomic') {
        atomicas++;
        expect(body.p_cfdi_ids).toEqual(lote ? ['a', 'b'] : ['a']);
        expect(body.p_deductible_pct).toBe(lote ? undefined : 75);
        expect(body.p_poliza.reviewStatus).toBe(pilot ? 'BORRADOR' : undefined);
        if (escenario === 'atómica') return Response.json({ folio: 43 });
        if (escenario === 'denegada') return fallo('denegada');
        return fallo('sin función', 'PGRST202');
      }
      if (init?.method === 'GET') {
        expect(table).toBe('polizas');
        expect(Object.fromEntries(url.searchParams)).toMatchObject({
          company_id: 'eq.empresa', tipo: 'eq.EGRESO', ejercicio: 'eq.2026', periodo: 'eq.1', order: 'folio.desc', limit: '1'
        });
        if (escenario === 'lectura') return fallo('lectura');
        return Response.json([{ folio: 12 }]);
      }
      escrituras.push(init?.method + ' ' + table);
      if (init?.method === 'POST' && table === 'polizas') {
        expect(body.review_status).toBe(pilot ? 'BORRADOR' : undefined);
        expect(body).toMatchObject({ company_id: companyId, fecha: period.accountingDate, cfdi_uuid: 'A', origin: 'ADD_AUTO' });
        folios.push(body.folio);
        if (escenario === 'duplicado') return fallo('duplicado uq_polizas_auto_company_cfdi', '23505');
        if (escenario === 'agotado' || (escenario === 'reintento' && folios.length < 3)) return fallo('folio ocupado', '23505');
      }
      if (table === 'poliza_movements' && escenario === 'movimientos') return fallo(escenario);
      if (lote && table === 'cfdi_documents' && body.deductible_pct !== undefined) {
        expect(body).toEqual({ deductible_pct: 75 });
        expect(url.searchParams.get('id')).toBe('in.(a,b)');
        expect(url.searchParams.get('poliza_id')).toStartWith('eq.pol_');
        if (escenario === 'deducción') return fallo(escenario);
      }
      if (table === 'cfdi_documents' && body.poliza_id) {
        if (escenario === 'documentos') return fallo(escenario);
        return Response.json(lote ? [{ id: 'a' }, { id: 'b' }] : [{ id: 'a' }]);
      }
      if (table === 'poliza_cfdis') {
        if (escenario === 'vínculo') return fallo(escenario);
        if (escenario === 'sin tabla') return fallo(escenario, '42P01');
      }
      return new Response(null, { status: 204 });
    }, async () => {
      const envio = registrar(lote, pilot);
      if (escenario === 'atómica' || escenario === 'reintento' || (lote && escenario === 'sin tabla')) {
        const folio = escenario === 'atómica' ? 43 : escenario === 'reintento' ? 15 : 13;
        const poliza = await envio;
        expect(poliza).toMatchObject({ folio, reviewStatus: pilot ? 'BORRADOR' : 'APROBADA',
          cfdiUuids: lote ? ['A', 'B'] : ['A'], totalCargos: 10.15, totalAbonos: 10.15 });
        expect(log).toHaveBeenCalledTimes(1);
        expect(log.mock.calls[0]![0].metadata?.folio).toBe(folio);
      } else {
        await expect(envio).rejects.toThrow(escenario === 'agotado' ? 'folio ocupado' : escenario);
        expect(log).not.toHaveBeenCalled();
      }
    });
    expect(atomicas).toBe(1);
    return { folios, escrituras };
  } finally { log.mockRestore(); }
}

for (const lote of [false, true]) {
  const tipo = lote ? 'Concentrada' : 'Individual';
  test(tipo + ' usa la RPC una vez y sólo intenta otros folios ante conflictos de numeración', async () => {
    for (const pilot of [false, true]) {
      expect((await ejecutar(lote, 'atómica', pilot)).escrituras).toEqual(lote ? ['PATCH cfdi_documents'] : []);
    }
    expect((await ejecutar(lote, 'denegada')).escrituras).toEqual([]);
    expect((await ejecutar(lote, 'lectura')).escrituras).toEqual([]);
    expect((await ejecutar(lote, 'duplicado')).folios).toEqual([13]);
    expect((await ejecutar(lote, 'reintento', false)).folios).toEqual([13, 14, 15]);
    expect((await ejecutar(lote, 'agotado')).folios).toEqual([13, 14, 15, 16]);
  });

  test(tipo + ' deshace las escrituras que alcanzó a realizar al fallar una etapa', async () => {
    const inicio = ['POST polizas', 'POST poliza_movements'];
    const enlace = [...inicio, 'PATCH cfdi_documents'];
    const fin = [...enlace, ...(lote ? ['PATCH cfdi_documents'] : []), 'POST poliza_cfdis'];
    const deshacer = [...fin, 'PATCH cfdi_documents', 'DELETE polizas'];
    expect((await ejecutar(lote, 'movimientos')).escrituras).toEqual([...inicio, 'DELETE polizas']);
    expect((await ejecutar(lote, 'documentos')).escrituras).toEqual([...enlace, 'DELETE polizas']);
    if (lote) expect((await ejecutar(true, 'deducción')).escrituras)
      .toEqual([...enlace, 'PATCH cfdi_documents', 'PATCH cfdi_documents', 'DELETE polizas']);
    expect((await ejecutar(lote, 'vínculo')).escrituras).toEqual(deshacer);
    expect((await ejecutar(lote, 'sin tabla')).escrituras).toEqual(lote ? fin : deshacer);
  });
}

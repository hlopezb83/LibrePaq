import { accumulateCompanyCfdisForMonitor } from '../src/shared/engine/despacho-monitor-cfdi.helper';
import { expect, test } from 'bun:test';
import { readRelated, readBreakdown } from '../src/shared/engine/cfdi-json';
import { buildRelatedCfdiOverridesFromRows } from '../src/shared/engine/auto-poliza-related';

test('una relación fiscal corrupta no cae en el total del UUID alternativo', () => {
  for (const bad of ['{','{}','[null]','[{"idDocumento":"F","impPagado":"1OO"}]']) {
    expect(() => buildRelatedCfdiOverridesFromRows([], 'P', 1, [
      { tipo_comprobante: 'P', related_docs: bad, uuid_relacionado:'F', total:500 },
    ])).toThrow(/CFDI/);
  }
});

test('materialización de relaciones, traslados y tasas desde JSON o filas de base', () => {
  const rows = [{ idDocumento: 'F1', numParcialidad: 1, impSaldoAnt: 116, impSaldoInsoluto: 0, impPagado: 116, traslados: [{ base: 100, importe:16 }] }];
  for (const source of [rows, JSON.stringify(rows)]) expect(readRelated(source)).toEqual(rows);
  for (const bad of [[{}], [null], 12, [{idDocumento:'F',traslados:[null]}],
    [{idDocumento:'  '}],[{idDocumento:'F',monedaDr:false}]]) expect(()=>readRelated(bad)).toThrow();
  for (const empty of [null, undefined, ' ', 'null']) {
    expect(readRelated(empty)).toBeNull();
    expect(readBreakdown(empty)).toBeNull();
  }
  for (const bad of [[], {iva16: Infinity}, {objetoImp: 3}, {isSyntheticFallback: 1}]) {
    expect(()=>readBreakdown(bad)).toThrow();
  }
  expect(readBreakdown('{"base16":100,"iva16":16}')).toMatchObject({iva16:16});
});

test('el monitor valida los desgloses de la compañía solicitada antes de acumular', () => {
  const row = { company_id: 'demo', fecha: '2026-02-02', tipo_comprobante:'I', tax_breakdown:'[]' };
  const run = (company: string) => accumulateCompanyCfdisForMonitor([row],company,2026,2,false);
  expect(()=>run('demo')).toThrow(/Desglose fiscal/);
  expect(run('otra').monthCfdisCount).toBe(0);
});

import { afterAll, describe, expect, test } from 'bun:test';
import { strFromU8, unzipSync } from 'fflate';
import { buildDossierClosingZipBytes } from '../src/views/reportes/deliverables/deliverableDossierExport';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { getPolizaById, getPolizas } from '../src/server/repositories/polizas.repo';
import { createPolizaTransaction, updatePolizaTransaction } from '../src/server/repositories/polizas-write.repo';
import { api } from '../src/server/api';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { polizasSearchSchema } from '../src/routerSearchSchemas';
import { linkedPolizaSearch, linkedPolizaTarget, matchLinkedPoliza } from '../src/lib/linked-poliza';
import type { Poliza } from '../src/shared/types';

test('09 · El detalle del CSV explica la utilidad después de RIF e ISR', async () => {
  const company = (await guestDemoApi.getCompanies())[0]!;
  const year = company.currentYear;
  const rep = await guestDemoApi.getReports(company.id, year, 12);
  const row = (code: string, name: string, finalBalance: number) =>
    ({ ...rep.trialBalance[0]!, code, name, finalBalance });
  const incomeStatement = { ...rep.incomeStatement, ingresos: [], gastos: [], costos: [],
    rifProductos: [row('702-01-001', 'Intereses ganados', 100)],
    rifGastos: [row('701-01-001', 'Comisiones', 5)],
    isrEjercicio: [row('801-01-001', 'ISR', 30)], utilidadNeta: 65 };
  const zip = buildDossierClosingZipBytes({ company, year, period: 12,
    reportsData: { ...rep, incomeStatement }, includeDia17: false });
  const csv = strFromU8(unzipSync(zip.bytes)['02_Estado_Resultados.csv']!);
  for (const detail of ['702-01-001,Intereses ganados,100', '701-01-001,Comisiones,5', '801-01-001,ISR,30',
    'Utilidad / Pérdida Neta,65']) expect(csv).toContain(detail);
});

describe('Libros por empresa y ejercicio en SQLite', () => {
  const ids: string[] = [];
  afterAll(() => { for (const id of ids) deleteCompanyRecord(id); });
  function setup() {
    const co = createCompanyRecord({
      name: 'Prueba de libros', rfc: 'REG' + crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase() + 'AA1',
      regimenFiscal: '601', codigoPostal: '06600', currentYear: 2026, currentPeriod: 10, catalogPreset: 'SAT_STANDARD'
    });
    ids.push(co.id);
    const accounts = getAccounts(co.id).filter(a => a.isAffectable);
    return (year: number, month: number, count = 2) => createPolizaTransaction({
      companyId: co.id, ejercicio: year, periodo: month, fecha: year + '-' + String(month).padStart(2, '0') + '-08',
      tipo: 'DIARIO', concepto: 'Prueba de orden', origin: 'MANUAL', cfdiUuid: null,
      movements: Array.from({length: count}, (_, i) => ({
        accountId: accounts[i % 2]!.id, referencia: String(i + 1), cargo: i % 2 ? 0 : 10, abono: i % 2 ? 10 : 0
      }))
    });
  }

  test('10 · La consulta exacta encuentra el asiento histórico y respeta la empresa', async () => {
    const past = setup()(2025, 7);
    const other = setup()(2026, 7);
    const lookup = async (id: string) => {
      const res = await api.request('/api/polizas?companyId=' + id + '&period=ALL&polizaId=' + past.id);
      expect(res.status).toBe(200);
      return (await res.json() as Poliza[]).map(p => p.id);
    };
    expect(await lookup(past.companyId)).toEqual([past.id]);
    expect(await lookup(other.companyId)).toEqual([]);
  });

  test('11 · La liga distingue el mismo tipo y folio en otro mes y otro ejercicio', () => {
    const create = setup();
    const sep = create(2026, 9);
    const oct = create(2026, 10);
    const last = create(2025, 9);
    expect(sep.folio).toBe(oct.folio);
    const search = polizasSearchSchema.parse(linkedPolizaSearch(sep));
    const target = linkedPolizaTarget(search, sep.companyId, search.search!)!;
    expect([oct, last, sep].filter(p => matchLinkedPoliza(p, target))).toEqual([sep]);
    expect(linkedPolizaTarget(search, sep.companyId, '')).toBeNull();
  });

  test('13 · Lista y detalle conservan diez partidas en orden numérico después de dos ediciones', () => {
    const pol = setup()(2026, 10, 10);
    const order = Array.from({length: 10}, (_, i) => String(i + 1));
    for (let i = 0; i < 3; i++) {
      const detail = getPolizaById(pol.id)!;
      const list = getPolizas(pol.companyId, 2026, 10).find(p => p.id === pol.id)!;
      for (const p of [detail, list]) expect(p.movements.map(m => m.referencia)).toEqual(order);
      if (i < 2) updatePolizaTransaction(pol.id, { concepto: 'Edición ' + i, movements: detail.movements });
    }
  });
});

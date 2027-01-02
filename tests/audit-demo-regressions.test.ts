import { afterEach, beforeEach, expect, test } from 'bun:test';
import { guestDemoApi as demo } from '../src/lib/sandbox/guest-demo-api';
import { resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { isCfdiPendingForPoliza } from '../src/lib/services/cfdi-filter';
import { buildPlanDraftsFromCfdi } from '../src/views/polizas/filterPolizas';
import { buildInversePolizaDraft } from '../src/shared/engine/poliza-productivity';

beforeEach(resetGuestDemoState);
afterEach(resetGuestDemoState);

async function sample() {
  const co = (await demo.getCompanies())[0]!;
  const companyId = co.id;
  const year = co.currentYear;
  const period = co.currentPeriod;
  const reports = await demo.getReports(companyId, year, period);
  const accounts = reports.trialBalance.filter(a => a.isAffectable);
  const movements = [
    { accountId: accounts[0]!.id, cargo: 234, abono: 0 },
    { accountId: accounts[1]!.id, cargo: 0, abono: 234 }
  ];
  const entry = {
    companyId, tipo: 'DIARIO' as const, concepto: 'Prueba de pólizas',
    fecha: `${year}-${String(period).padStart(2, '0')}-08`, movements
  };
  return { companyId, year, period, entry, reports };
}

test('14 · El alta manual retira el CFDI de pendientes y bloquea una segunda contabilización automática', async () => {
  const { companyId, reports } = await sample();
  const doc = (await demo.getCfdis(companyId)).find(c => isCfdiPendingForPoliza(c) && c.tipoComprobante === 'I')!;
  const pending = async () => isCfdiPendingForPoliza((await demo.getCfdis(companyId)).find(c => c.id === doc.id)!);
  const draft = buildPlanDraftsFromCfdi(doc, reports.trialBalance);
  const manual = await demo.createPoliza({ ...draft, companyId, cfdiUuid: doc.uuid, cfdiUuids: [doc.uuid] });
  // El objeto leído antes del guardado no debe mutar dentro de la caché de React Query.
  expect(doc.polizaId).toBeNull();
  expect(await pending()).toBe(false);
  await expect(demo.autoPolizaFromCfdi(doc.id)).rejects.toThrow('ya está contabilizado');
  await demo.updatePoliza(manual.id, {
    cfdiUuid: null, cfdiUuids: [], movements: manual.movements.map(m => ({ ...m, cfdiUuid: null }))
  });
  expect(await pending()).toBe(true);
  await demo.updatePoliza(manual.id, { cfdiUuid: doc.uuid });
  expect(await pending()).toBe(false);
  await demo.deletePoliza(manual.id);
  expect(await pending()).toBe(true);
});

test('15 · Eliminar el folio 1 no permite reutilizar el folio 2 vigente', async () => {
  const { entry: draft, year } = await sample();
  // La demo ya puede tener pólizas en enero. Abrimos una serie vacía en el ejercicio siguiente.
  const entry = { ...draft, fecha: `${year + 1}-01-08` };
  const one = await demo.createPoliza(entry);
  const two = await demo.createPoliza(entry);
  await demo.deletePoliza(one.id);
  const three = await demo.createPoliza(entry);
  expect([one.folio, two.folio, three.folio]).toEqual([1, 2, 3]);
});

test('16 · La reversión se registra una vez por origen y clave de operación', async () => {
  const { entry, companyId } = await sample();
  const source = await demo.createPoliza(entry);
  const payload = { ...buildInversePolizaDraft(source), reversedPolizaId: source.id, systemJobKey: 'REVERSE:' + source.id };
  await demo.createPoliza(payload);
  await expect(demo.createPoliza(payload)).rejects.toThrow('registrada');
  await expect(demo.createPoliza({ ...payload, systemJobKey: null })).rejects.toThrow('registrada');
  await expect(demo.createPoliza({ ...payload, reversedPolizaId: null })).rejects.toThrow('registrada');
  expect((await demo.getPolizas(companyId)).filter(p => p.reversedPolizaId === source.id)).toHaveLength(1);
});

test('17 · Cambiar concepto mantiene el segmento y es posible quitarlo expresamente', async () => {
  const { entry, companyId, year, period } = await sample();
  const seg = await demo.createBusinessSegment({ companyId, code: 'A', name: 'Unidad A' });
  const movements = entry.movements.map((m, i) => ({ ...m, businessSegmentId: i === 0 ? seg.id : null }));
  const pol = await demo.createPoliza({ ...entry, movements });
  const charges = async () => (await demo.getSegmentFinancialStatements(companyId, year, period, seg.id))
    .trialBalance.find(a => a.id === movements[0]!.accountId)!.periodCharges;
  expect(await charges()).toBe(234);
  await demo.updatePoliza(pol.id, { concepto: 'Otro concepto', movements: pol.movements });
  expect(await charges()).toBe(234);
  await demo.updatePoliza(pol.id, { movements: movements.map(m => ({ ...m, businessSegmentId: null })) });
  expect(await charges()).toBe(0);
});

test('18 · El XML de cierre reúne diciembre y periodo 13 sin duplicar las pólizas', async () => {
  const { companyId, year } = await sample();
  await demo.closeYearPoliza(companyId, year);
  const december = await demo.getPolizas(companyId, year, 12);
  const close = await demo.getPolizas(companyId, year, 13);
  expect(close.length).toBeGreaterThan(0);
  const nodes = async (period: number) => {
    const { xml } = await demo.getSatXml(companyId, 'polizas', year, period);
    return xml.match(/<PLZ:Poliza /g)?.length;
  };
  expect(await nodes(12)).toBe(december.length);
  expect(await nodes(13)).toBe(december.length + close.length);
});

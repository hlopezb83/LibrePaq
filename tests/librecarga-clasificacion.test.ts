import { expect, test } from 'bun:test';
import { suggestClassification, type ClassificationRule } from '../src/lib/librecarga/clasificacion';
import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { inferExpenseAccountForCfdi } from '../src/shared/engine/auto-poliza-account-resolver';
import { splitMovement } from '../src/lib/librecarga/reparto';
import { cfdi, company, context, day, event, uuid } from './librecarga-fixtures';

const rfc = 'BBB010101BBB', code = '601-01-003', cost = 'acc-costo-cloud';
const rule: ClassificationRule = {
  id: 'rk1', companyId: company, kind: 'purchase', concept: 'flete', rfc, segmentId: null,
  validFrom: day, validTo: day, active: true, category: 'flete_maritimo', version: 1, targetId: cost,
};
const input = {
  companyId: company, kind: 'purchase', date: day, rfc: rfc.toLowerCase(),
  accountId: 'acc-honorarios', accountCode: code, concept: 'Flete marítimo', satCode: '78141700',
};
const service = { ...rule, id: 'rk2', concept: 'manejo', category: 'maniobras', targetId: 'acc-manejo' };
const item = (description: string, amount = 100, discount = 0, satCode = '78141700') =>
  `<cfdi:Concepto Descripcion="${description}" Importe="${amount}" Descuento="${discount}" ClaveProdServ="${satCode}"/>`;
const xml = (items: string, id = uuid) =>
  `<cfdi:Comprobante><cfdi:Conceptos>${items}</cfdi:Conceptos><tfd:TimbreFiscalDigital UUID="${id}"/></cfdi:Comprobante>`;
function purchase(items = item(input.concept)) {
  const p = event('purchase', { rfc });
  const c = context();
  c.mappings.find(m => m.key === 'role:cost')!.account_id = input.accountId;
  c.accounts.push({ ...c.accounts.find(a => a.id === cost)!, id: service.targetId, code: '501-01-009', name: 'Manejo' });
  c.cfdi = cfdi(p, { conceptoPrincipal: input.concept, claveProdServ: input.satCode, xmlRaw: xml(items) });
  c.classificationRules = [rule, service];
  c.segments = [{ companyId: company, id: 'mar', code: 'M', name: 'Marítimo', isActive: true }];
  c.mappings.push({ company_id: company, key: 'mode:SEA', segment_id: 'mar', account_id: null });
  return { p, c };
}
const shipment = { shipmentId: 'A', reference: 'Exp-A', mode: 'SEA', amount: 100 };

test('reproduce el destino genérico nativo sin modificarlo. El puente usa su propia equivalencia y sus reglas', () => {
  const { p, c } = purchase();
  expect(inferExpenseAccountForCfdi(c.cfdi!, c.accounts).code).toBe(code);
  expect(inferExpenseAccountForCfdi(c.cfdi!, c.accounts, cost).id).toBe(cost);
  const before = build(p, { ...c, classificationRules: [] });
  expect(before.movements.some(m => m.accountCode === code)).toBe(true);
  const other = build(p, { ...c, classificationRules: [{ ...rule, companyId: 'otra' }] });
  expect(other).toEqual(before);
  const plan = build(p, c);
  expect(plan.poliza.reclassRules).toEqual([{ id: rule.id, version: 1, targetId: cost }]);
  expect(plan.movements.filter(m => !m.reclassRule)).toEqual(before.movements.filter(m => m.accountCode !== code));
  expect(plan.movements.find(m => m.reclassRule)).toMatchObject({ cargo: 100, accountId: cost, cfdiUuid: uuid });
  p.data.category = 'cuenta-elegida';
  c.mappings.push({ company_id: company, key: 'category:purchase:cuenta-elegida', account_id: input.accountId, segment_id: null });
  expect(build(p, c)).toEqual(before);
});

test('no reactiva versiones anteriores, exige coincidencia de todos los filtros y detecta conflictos', () => {
  expect(suggestClassification(input, [rule])).toMatchObject({ status: 'suggested', accountId: cost, ruleVersion: 1 });
  for (const edit of [
    { active: false }, { companyId: 'otra' }, { segmentId: 'otro' }, { rfc: 'CCC010101CCC' },
    { kind: 'purchase_credit' as const }, { validFrom: '2026-12-14' }, { validTo: '2026-12-12' }, { concept: 'otro' },
  ]) expect(suggestClassification(input, [{ ...rule, ...edit }]).accountId).toBeNull();
  const off = { ...rule, version: 2, active: false };
  expect(suggestClassification(input, [off, rule]).accountId).toBeNull();
  expect(suggestClassification(input, [rule, off]).accountId).toBeNull();
  const conflict = { ...rule, id: 'otro', targetId: service.targetId };
  expect(suggestClassification(input, [rule, conflict])).toMatchObject({ status: 'review', accountId: null });
  const { p, c } = purchase();
  expect(() => build(p, { ...c, classificationRules: [rule, conflict] })).toThrow('varias reglas');
  expect(() => build(p, { ...c, overrides: { operationAccountCode: code } })).toThrow('difiere');
  for (const targetId of ['acc-bancos', 'acc-ventas', 'acc-honorarios', 'inexistente']) {
    expect(() => build(p, { ...c, classificationRules: [{ ...rule, targetId }] })).toThrow('afectable');
  }
});

test('sin regla el texto nunca elige una cuenta. Conserva honorarios y separa servicios logísticos', () => {
  expect(suggestClassification({ ...input, concept: 'Honorarios contables', satCode: '84111500' })).toMatchObject({
    status: 'keep', category: 'honorarios', accountId: null,
  });
  for (const [concept, category] of [
    ['Flete marítimo', 'flete_maritimo'], ['FLETE AEREO', 'flete_aereo'], ['Flete terrestre', 'flete_terrestre'],
    ['Container cleaning', 'limpieza'], ['Manejo de carga', 'maniobras'], ['DEMURRAGE', 'demoras'],
    ['Equipment protection insurance', 'seguro'], ['Comisión', 'comision'], ['Almacenaje', 'almacenaje'],
    ['Servicios del agente extranjero', 'agente_extranjero'], ['Container release', 'liberacion'],
    ['RELEASE FEE', 'liberacion'], ['CLEANING FEE', 'limpieza'], ['Equipment cleaning', 'limpieza'],
    ['Gasto de oficina', 'gasto_propio'], ['RENTA DE INMUEBLE', 'arrendamiento'],
  ]) {
    expect(suggestClassification({ ...input, concept })).toMatchObject({ status: 'suggested', category, accountId: null });
  }
});

test('bloquea terceros, divisas, análisis de procesos, claves contradictorias y conceptos mixtos aun con regla de RFC', () => {
  const broad = { ...rule, concept: null };
  for (const [concept, satCode] of [
    ['Demurrage por cuenta y orden de un tercero del comitente', '81141600'],
    ['Flete marítimo por cuenta de terceros', '81141600'], ['IVA de importación', '81141600'],
    ['USD COMPRA EN MXN', '84121603'], ['VENTA MXN USD', '84121603'],
    ['Honorarios contables', '81141601'], ['Servicios profesionales de análisis de procesos', '81141500'],
    ['Honorarios contables', '84111500'], ['Honorarios', '84111500'], ['Servicios varios', '01010101'],
    ['Flete', '01010101'],
    ['Flete marítimo y maniobras', '81141600'],
  ] as const) {
    expect(suggestClassification({ ...input, concept, satCode }, [broad])).toMatchObject({ status: 'review', accountId: null });
    const { p, c } = purchase(item(concept, 100, 0, satCode));
    expect(() => build(p, { ...c, classificationRules: [broad] })).toThrow('reglas');
  }
  expect(suggestClassification({ ...input, lines: [
    { description: 'Flete', amount: 10 }, { description: 'Manejo de carga', amount: 35 },
  ] }, [rule, service]).status).toBe('review');
  expect(suggestClassification({ ...input, mixed: true }, [rule]).status).toBe('review');
  expect(suggestClassification({ ...input, issue: 'period' }, [rule]).status).toBe('review');
  expect(suggestClassification({ ...input, date: '2026-02-30' }, [rule]).status).toBe('review');
});

test('repartir una partida de moneda extranjera conserva cada centavo en ambas monedas', () => {
  const row = {
    accountId: cost, accountCode: '501-01-001', accountName: 'Flete', concepto: 'Flete', referencia: 'S',
    cargo: 0, abono: 1800.01, cargoMe: 0, abonoMe: 100.01,
  };
  expect(splitMovement(row, [1,1]).map(m => [m.abono, m.abonoMe])).toEqual([[900.01,50.01],[900,50]]);
  expect(() => splitMovement(row, [0,0])).toThrow('positivos');
  expect(() => splitMovement({ ...row, abono: 0.01 }, [1,1])).toThrow('extranjera');
  const { p, c } = purchase(item(input.concept, 101));
  expect(() => build(p, c)).toThrow('descuentos');
  c.cfdi!.xmlRaw = xml(item(input.concept), 'otro');
  expect(() => build(p, c)).toThrow('identifica');
});

test('desglosa sólo la base mixta por XML neto y embarque sin perder centavos ni doble partida', () => {
  const { p, c } = purchase(item(input.concept, 33.335) + item('Manejo de carga', 67.665, 1));
  p.data.allocations = [shipment];
  c.cfdi = { ...c.cfdi!, subtotal: 101, descuento: 1 };
  const plan = build(p, c);
  expect(plan.movements.filter(m => m.reclassRule).map(m => [m.accountId,m.cargo,m.shipmentId,m.businessSegmentId])).toEqual([
    [cost, 33.34, 'A', 'mar'], [service.targetId, 66.66, 'A', 'mar'],
  ]);
  expect(plan.poliza.reclassRules).toHaveLength(2);
  expect(plan.movements.reduce((s, row) => s + row.cargo, 0)).toBe(116);
  expect(() => build(p, { ...c, classificationRules: [rule] })).toThrow('reglas');
  p.data.allocations = [{ ...shipment, amount: 40 }, { ...shipment, shipmentId: 'B', amount: 60 }];
  expect(() => build(p, c)).toThrow('por embarque');
});

test('un concepto con dos embarques en USD conserva pesos, moneda original, segmentos y una regla única', () => {
  const { p, c } = purchase();
  p.data.allocations = [{ ...shipment, amount: 40 }, { ...shipment, shipmentId: 'B', amount: 60 }];
  p.data.currency = 'USD';
  p.data.rate = 18.1234;
  c.cfdi = { ...c.cfdi!, moneda: 'USD', tipoCambio: p.data.rate };
  c.classificationRules = [{ ...rule, segmentId: 'mar' }];
  const before = build(p, { ...c, classificationRules: [] });
  const after = build(p, c);
  expect(after.poliza.reclassRules).toHaveLength(1);
  expect(after.movements.map(m => [m.cargo, m.cargoMe, m.abono, m.abonoMe, m.shipmentId, m.businessSegmentId]))
    .toEqual(before.movements.map(m => [m.cargo, m.cargoMe, m.abono, m.abonoMe, m.shipmentId, m.businessSegmentId]));
  expect(after.movements.filter(m => m.reclassRule).map(m => m.accountId)).toEqual([cost, cost]);
});

test('la nota exige la misma partida, cuenta y embarque del comprobante original', () => {
  const { c } = purchase();
  const p = event('purchase_credit', { relatedUuid: uuid, rfc, allocations: [shipment] });
  c.documents = [{ ...c.cfdi!, polizaId: 'journal' }];
  c.overrides = { relatedIsPpd: true };
  c.cfdi = cfdi(p, { uuid: 'NC', uuidRelacionado: uuid, tipoComprobante: 'E', xmlRaw: xml(item(input.concept), 'NC') });
  c.classificationRules = [{ ...rule, kind: 'purchase_credit' }];
  const original = { accountId: cost, shipmentId: 'A', segmentId: 'mar' };
  c.originalCosts = [original];
  expect(build(p, c).movements.find(m => m.reclassRule)).toMatchObject({ accountId: cost, abono: 100, shipmentId: 'A' });
  for (const change of [{ shipmentId: 'B' }, { accountId: 'otro' }, { segmentId: 'otro' }]) {
    c.originalCosts = [{ ...original, ...change }];
    expect(() => build(p, c)).toThrow('original');
  }
  c.originalCosts = [original];
  c.cfdi.xmlRaw = xml(item('Flete marítimo adicional'), 'NC');
  expect(() => build(p, c)).toThrow('original');
});

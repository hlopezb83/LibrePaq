import { expect, test } from 'bun:test';
import { initDatabase } from '../src/server/schema';
import { db } from '../src/server/connection';
import { createCompanyRecord } from '../src/server/repositories/companies.repo';
import { bankLines } from '../src/server/routes/accounting-import';
import { addBankStatementLinesTransaction } from '../src/server/repositories/bank.repo';
import { createFixedAssetRecord, retireFixedAssetRecord, updateFixedAssetRecord } from '../src/server/repositories/fixed-assets.repo';
import { setPeriodLock } from '../src/server/repositories/period-locks.repo';
import { saveInventoryPeriodRepo, getInventoryPeriodRepo } from '../src/server/repositories/inventory.repo';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { createPolizaTransaction, deletePolizaTransaction } from '../src/server/repositories/polizas.repo';
import { buildCostOfSalesPolizaPlan } from '../src/shared/engine/cost-of-sales.engine';
import { parseRawBankCsv, detectBankCsvMapping, mapBankCsvRows } from '../src/shared/csv-bank-mapper';
import { parseBankStatementCsv } from '../src/shared/csv-bank-parser';
import { findManyToOneBankMatches as match } from '../src/shared/engine/bank-n1-matcher';
import { computeCxcCxpAging } from '../src/shared/engine/cxc-cxp.engine';
import { indexPaidDocuments } from '../src/shared/engine/diot-period';
import { creditNoteCapFactor } from '../src/shared/engine/diot-pago-inheritance';
import { accumulateCashFlows } from '../src/shared/engine/cash-basis-activity';
import { splitRepPeriods } from '../src/shared/engine/rep-periods';
import { toCents, validateDoubleEntryMovements } from '../src/shared/engine/invariants-and-math';
import { computeExtendedFinancialStatements } from '../src/shared/engine/extended-statements.engine';
import { buildDashboardKpisFromTrialBalance } from '../src/shared/engine/dashboard.engine';
import type { AccountWithBalance, CfdiDocument, Company } from '../src/shared/types';

function createCompany(rfc: string) {
  initDatabase();
  return createCompanyRecord({ name: 'Auditoría ERP', rfc, regimenFiscal: '601', codigoPostal: '64000',
    currentYear: 2026, currentPeriod: 10, initialBankName: 'Prueba', initialBankAccount: '01948271',
    initialBankBalance: 100000, createOpeningEntry: true });
}

test('BAN-01 y BAN-02 conservan el lote completo y distinguen los separadores de cada campo', () => {
  const co = createCompany('BCN2001019K2');
  const rows = Array.from({ length: 5001 }, (_, i) => ({
    fecha: '2026-10-10', cargoBanco: 100, referencia: 'OP' + i, descripcion: 'Lote'
  }));
  rows.push({ ...rows[0]!, referencia: 'AB|', descripcion: 'pago' },
    { ...rows[0]!, referencia: 'AB', descripcion: '|pago' }, { ...rows[0]! });
  const upload = () => addBankStatementLinesTransaction(co, co.id + '_102-01-001', bankLines.parse(rows));
  upload();
  upload();
  expect(db.query('SELECT count(*) n FROM bank_statement_lines WHERE company_id=?').get(co.id)).toEqual({ n: 5004 });
});

test('BAN-03 encuentra la combinación al final de los 24 candidatos sin repetir movimientos', () => {
  const amounts = [...Array<number>(19).fill(19), 18, 18, 18, 18, 10];
  const fecha = '2026-01-02';
  const lines = [{ id: 'l', fecha, abonoBanco: 82, cargoBanco: 0, companyId: 'co', accountId: 'bank',
    ejercicio: 2026, periodo: 1, referencia: '', descripcion: '', matchedMovementId: null, matchedPolizaFolio: null }];
  const books = amounts.map((cargoContable, i) => ({
    polizaId: String(i), polizaFolio: String(i), referencia: '', concepto: '', isMatched: false,
    movementId: String(i), fecha, cargoContable, abonoContable: 0
  }));
  expect(match(lines, books, 4)).toHaveLength(0);
  const proposal = match(lines, books)[0]!;
  expect(proposal.diffCents).toBe(0);
  expect(new Set(proposal.movements.map((m) => m.movementId)).size).toBe(5);
});

test('BAN-04 a BAN-06 respetan los decimales, signo final y registros de varias líneas', () => {
  const csv = 'Fecha;Referencia;Descripcion;Monto\r\n2026-10-05;A;"Abono\r\npor ""servicio""";1250,50\r\n'
    + '2026-10-06;B;Comisión;20.00-\r\n2026-10-07;C;Otro;1.250,50';
  const map = (text: string) => {
    const { rows, headers } = parseRawBankCsv(text);
    return mapBankCsvRows(rows, detectBankCsvMapping(headers, rows));
  };
  expect(map(csv).map((r) => [r.cargo, r.abono])).toEqual([[0, 1250.5], [20, 0], [0, 1250.5]]);
  expect(parseBankStatementCsv(csv, '')).toHaveLength(3);
  expect(() => map(csv.replace('20.00-', '20,0x'))).toThrow(/registro 3/);
  expect(() => map('Fecha,Descripcion,Monto\n2026-10-05,Abono,1250,50')).toThrow(/separador/);
  expect(() => map(csv + '"')).toThrow(/comillas/);
});

test('MON-01 redondea simétricamente y detecta un centavo de diferencia', () => {
  expect([10.075, -10.075, 1.005, 1e-8].map(toCents)).toEqual([1008, -1008, 101, 0]);
  expect(() => validateDoubleEntryMovements([
    { accountId: 'a', cargo: 10.075, abono: 0 }, { accountId: 'b', cargo: 0, abono: 10.07 }
  ])).toThrow();
});

test('AF-01 y AF-02 verifican la secuencia de fechas y los candados de ejercicios anteriores', () => {
  const co = createCompany('BCN2001019K3');
  const add = (codigo: string, fechaAdquisicion: string, mesesDepreciadosPrevios = 0) =>
    createFixedAssetRecord(co.id, { codigo, fechaAdquisicion, mesesDepreciadosPrevios,
      nombre: 'Equipo', categoria: 'COMPUTO_30', montoOriginalInversion: 12000, tasaAnualPct: 30 });
  add('A', '2026-05-01');
  const { id } = db.query('select id from fixed_assets where company_id=?').get(co.id) as { id: string };
  const retire = (fechaBaja: string) => retireFixedAssetRecord(id, { fechaBaja, precioVenta: 500, generatePoliza: false });
  expect(() => retire('2026-04-30')).toThrow(/anterior/);
  expect(() => retire('2026-06-31')).toThrow(/inválida/);
  retire('2026-07-12');
  expect(() => updateFixedAssetRecord(id, { fechaAdquisicion: '2026-08-01' })).toThrow(/anterior/);
  setPeriodLock(co.id, 2025, 11, true);
  expect(() => add('B', '2025-11-10')).toThrow();
  expect(() => add('C', '2025-11-10', 10)).not.toThrow();
});

test('INV-01 solo se modifica el importe y el arrastre tras desvincular la póliza', () => {
  const co = createCompany('BCN2001019K4');
  const input = { ejercicio: 2026, periodo: 10, initialInventory: 1000, purchasesOverride: 0,
    finalInventory: 400, method: 'ANALITICO' as const };
  const plan = buildCostOfSalesPolizaPlan({ ...input, companyId: co.id, year: 2026, period: 10,
    costOfSales: 600, accounts: getAccounts(co.id), purchasesPeriod: 0 })!;
  const posted = createPolizaTransaction({ companyId: co.id, tipo: plan.tipo, fecha: plan.fecha,
    ejercicio: 2026, periodo: 10, concepto: plan.concepto, cfdiUuid: null, origin: 'MANUAL', movements: plan.movements });
  saveInventoryPeriodRepo(co.id, { ...input, polizaId: posted.id });
  const change = () => saveInventoryPeriodRepo(co.id, { ...input, finalInventory: 100 });
  expect(change).toThrow(/vinculada/);
  expect(getInventoryPeriodRepo(co.id, 2026, 10)).toMatchObject({ costOfSales: 600, polizaId: posted.id });
  expect(getInventoryPeriodRepo(co.id, 2026, 11).initialInventory).toBe(400);
  deletePolizaTransaction(posted.id);
  expect(change().costOfSales).toBe(900);
});

const company = { id: 'erp' } as Company;
const A = '00000000-0000-4000-8000-000000000001';
const B = '00000000-0000-4000-8000-000000000002';
const invoice = (uuid: string) => ({ companyId: company.id, uuid, fecha: '2026-01-01', tipoComprobante: 'I',
  direction: 'EMITIDO', statusSat: 'VIGENTE', metodoPago: 'PPD', moneda: 'MXN', tipoCambio: 1, total: 100,
  conceptoPrincipal: 'Servicio', emisorNombre: 'Prueba', receptorNombre: 'Cliente',
  emisorRfc: 'AAA010101AAA', receptorRfc: 'BBB010101BBB', ivaTrasladado: 0, ivaRetenido: 0, isrRetenido: 0
}) as CfdiDocument;
const note = { ...invoice('NC'), tipoComprobante: 'E', metodoPago: 'PUE',
  fecha: '2026-01-02', uuidRelacionado: A + ' ' + B } as CfdiDocument;

test('CAR-01 el orden de entrada de las notas de crédito no cambia la cartera', () => {
  const second = { ...note, uuid: 'NC2', fecha: '2026-01-03', uuidRelacionado: A, total: 60 };
  const balance = (...notes: CfdiDocument[]) => computeCxcCxpAging({ companyId: company.id,
    cfdis: [invoice(A), invoice(B), ...notes], asOfIso: '2026-01-31' }).cxcTotal;
  expect(balance(note, second)).toBe(50);
  expect(balance(second, note)).toBe(50);
});

test('DIO-01 el pago relacionado se reconoce una vez en su mes, incluso con una póliza común', () => {
  const payment = { ...invoice('P'), tipoComprobante: 'P', fecha: '2026-02-03', fechaPago: '2026-01-30',
    subtotal: 0, total: 0, moneda: 'XXX', polizaId: 'PP', relatedDocs: [
      { idDocumento: A, fechaPago: '2026-01-30', impPagado: 40, monedaDr: 'MXN' },
      { idDocumento: B, fechaPago: '2026-02-02', impPagado: 35, monedaDr: 'MXN' }
    ] } as CfdiDocument;
  const cfdis = [invoice(A), invoice(B), payment];
  const period = (periodo: number) => ({ company, ejercicio: 2026, periodo, cfdis,
    polizaIdsInPeriod: new Set(periodo === 1 ? ['PP'] : []) });
  const diot = (m: number) => indexPaidDocuments({ ...period(m), trialBalance: [],
    cfdis: cfdis.map((c) => ({ ...c, direction: 'RECIBIDO' })) });
  expect(diot(1).paidMxnByUuid.has(B)).toBe(false);
  expect(diot(2).unpostedPaidCfdisCount).toBe(0);
  const unposted = indexPaidDocuments({ ...period(2), trialBalance: [],
    cfdis: [{ ...payment, polizaId: null, direction: 'RECIBIDO' }] });
  expect(unposted.unpostedPaidCfdisCount).toBe(1);
  expect(unposted.paidRecibidos).toHaveLength(0);
  expect(diot(2).paidMxnByUuid.get(B)).toBe(35);
  expect(diot(2).paidRecibidos[0]?.relatedDocs?.map((d) => d.idDocumento)).toEqual([B]);
  expect(accumulateCashFlows(period(1), false, 1).repIngCents).toBe(4000);
  expect(accumulateCashFlows(period(2), false, 2)).toMatchObject({ repIngCents: 3500, ingAcumCents: 7500 });
  const { documents } = splitRepPeriods([{ ...payment, ivaTrasladado: 10.01 }]);
  expect(documents.reduce((sum, d) => sum + toCents(d.ivaTrasladado), 0)).toBe(1001);
});

test('DIO-02 no se redondea el factor a uno al rebasar el monto pagado', () => {
  const paid = new Map([[A, 999992]]);
  expect(creditNoteCapFactor({ ...note, uuidRelacionado: A }, new Set([A]), paid, 1000000)).toBe(0.999992);
  expect(paid.get(A)).toBe(0);
});

function row(code: string, type: AccountWithBalance['type'], nature: AccountWithBalance['nature'], start: number, end: number): AccountWithBalance {
  return { id: code, companyId: company.id, code, name: code, type, nature, satGroupCode: code.slice(0, 3),
    level: 3, isAffectable: true, initialBalanceComputed: start, finalBalance: end,
    parentCode: null, currency: 'MXN', initialBalance: start,
    periodCharges: Math.max(0, (end - start) * (nature === 'DEUDORA' ? 1 : -1)),
    periodCredits: Math.max(0, (end - start) * (nature === 'DEUDORA' ? -1 : 1)) };
}

test('REP-01 la baja de depreciación acumulada afecta inversión, sin gasto corriente', () => {
  const { cashFlow } = computeExtendedFinancialStatements({ company, ejercicio: 2026, periodo: 10, currentTrialBalance: [
    row('102-01-001', 'ACTIVO', 'DEUDORA', 0, 600), row('156-01-001', 'ACTIVO', 'DEUDORA', 1000, 0),
    row('171-01-001', 'ACTIVO', 'ACREEDORA', 400, 0), row('301-01-001', 'CAPITAL', 'ACREEDORA', 600, 600)
  ] });
  expect(cashFlow).toMatchObject({ flujoNetoOperacion: 0, flujoNetoInversion: 600, isReconciled: true });
});

test('TAB-01 un saldo cero de IVA no incorpora IEPS', () => {
  const header = '208-00-000';
  const { kpis } = buildDashboardKpisFromTrialBalance({ polizas: [], cfdis: [], year: 2026, period: 10, trialBalance: [
    { ...row(header, 'PASIVO', 'ACREEDORA', 0, 80), isAffectable: false, level: 1, periodCredits: 80 },
    ...[0, 80].map((v, i) => ({ ...row('208-0' + (i + 1) + '-001', 'PASIVO', 'ACREEDORA', 0, v),
      parentCode: header, satGroupCode: '208.0' + (i + 1), periodCredits: v, periodCharges: 0 }))
  ] });
  expect(kpis.ivaPorPagarNeto).toBe(0);
});

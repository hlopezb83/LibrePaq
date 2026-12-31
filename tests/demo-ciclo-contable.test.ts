import { afterEach, beforeEach, expect, test } from 'bun:test';
import { guestDemoApi as demo } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';

beforeEach(resetGuestDemoState);
afterEach(resetGuestDemoState);

test('La demo importa altas y cambios por empresa y restaura el saldo de cada cuenta', async () => {
  const s = getGuestDemoState();
  const companyId = s.companies[0]!.id;
  const other = s.companies[1]!.id;
  const code = '102-09-927';
  expect(await demo.batchImportAccounts(companyId, [
    { code, name: ' Banco ', initialBalance: 100.128, currency: 'USD' },
    { code: ' ' + code, name: ' Cuenta final ', parentCode: '102-09-000', initialBalance: 310.116 },
    { code: '', name: 'Sin clave' }
  ])).toEqual({ importedCount: 1, updatedCount: 1 });
  const account = s.accounts.find(a => a.companyId === companyId && a.code === code)!;
  expect(account).toMatchObject({ name: 'Cuenta final', initialBalance: 310.12, level: 3,
    isAffectable: true, currency: 'USD', type: 'ACTIVO', nature: 'DEUDORA', satGroupCode: '102' });
  expect(s.accounts.some(a => a.companyId === other && a.code === code)).toBe(false);
  const backup = structuredClone(await demo.exportCompanyBackup(companyId));
  const otherAccounts = s.accounts.filter(a => a.companyId === other);
  await demo.batchImportAccounts(companyId, [{ code, name: 'Posterior', initialBalance: 0 }]);
  expect(account.initialBalance).toBe(0);
  expect((await demo.restoreCompanyBackup(backup)).id).toBe(companyId);
  expect(s.accounts.filter(a => a.companyId === companyId)).toEqual(backup.accounts);
  expect(s.accounts.filter(a => a.companyId === other)).toEqual(otherAccounts);
  const ids = backup.cfdis.slice(0, 2).map(c => c.id);
  expect(ids).toHaveLength(2);
  expect(await demo.fetchCloudCfdiXmlBatch([ids[1]!, 'ausente', ids[0]!, ids[1]!]))
    .toEqual(backup.cfdis.slice(0, 2).map(c => ({ id: c.id, xml_raw: c.xmlRaw ?? null })));
});

test('La demo sustituye cifras mensuales y anuales solo mientras el periodo siga abierto', async () => {
  const s = getGuestDemoState();
  const companyId = s.companies[0]!.id;
  const ejercicio = 2026;
  const month = { companyId, ejercicio, periodo: 12 };
  const annual = await demo.getAnnualTaxSummary(companyId, ejercicio);
  const inputs = { ...annual.inputs, inpcCierreAnterior: 100, inpcCierreActual: 105, cucaInicial: 1200,
    aportacionesCapital: 50, reduccionesCapital: 10, pagosProvisionalesEfectuados: 127.23 };
  const saved = await demo.saveAnnualTaxInputs(companyId, inputs);
  expect(s.annualSnapshots.find(r => r.companyId === companyId && r.ejercicio === ejercicio)).toEqual(inputs);
  expect(saved.inputs).not.toHaveProperty('pagosProvisionalesEfectuados');
  expect(saved.determination).toMatchObject({ cucaFinal: 1300, pagosProvisionalesEfectuados: 127.23 });
  await demo.saveTaxParameters({ ...month, coeficienteUtilidad: 0.2 });
  const params = await demo.saveTaxParameters({ ...month, coeficienteUtilidad: 0.3 });
  expect(await demo.getTaxParameters(companyId, ejercicio, 12)).toEqual(params);
  expect(params).toMatchObject({ ...month, coeficienteUtilidad: 0.3, saldoFavorIvaAnterior: 0 });
  await demo.setPeriodLock({ ...month, isLocked: true });
  await expect(demo.saveTaxParameters({ ...month, coeficienteUtilidad: 0 })).rejects.toThrow();
  await expect(demo.saveAnnualTaxInputs(companyId, { ...inputs, cucaInicial: 0 })).rejects.toThrow();
  expect(await demo.getAnnualTaxSummary(companyId, ejercicio)).toEqual(saved);
  expect(await demo.getTaxParameters(companyId, ejercicio, 12)).toEqual(params);
  expect(await demo.getCxcCxpAging(companyId, '2026-12-31')).toMatchObject({ companyId, asOfDate: '2026-12-31' });
});

test('Importación PDF, cruce automático y baja dejan los mismos vínculos en pantalla y en libros', async () => {
  const s = getGuestDemoState();
  const { companyId, accountId } = s.bankLines[0]!;
  const fecha = '2026-10-26';
  const counter = s.accounts.find(a => a.companyId === companyId && a.isAffectable && a.id !== accountId)!;
  const posted = await demo.createPoliza({ companyId, tipo: 'DIARIO', fecha, concepto: 'MOV-BANCO', movements: [
    { accountId, cargo: 271.45, abono: 0 }, { accountId: counter.id, cargo: 0, abono: 271.45 }
  ] });
  const movement = posted.movements.find(m => m.accountId === accountId)!;
  await demo.importBankPdfLines(companyId, accountId, [{ fecha, referencia: '', descripcion: '', abono: 271.45 }]);
  const line = s.bankLines.at(-1)!;
  expect(line).toMatchObject({ referencia: 'MOV-BANCO', descripcion: 'Movimiento PDF bancario', abonoBanco: 271.45 });
  const result = await demo.autoMatchBankReconciliation(companyId, accountId, 2026, 10);
  expect(line.matchedMovementId).toBe(movement.id);
  expect(result.reconciliation.statementLines.find(r => r.id === line.id)?.matchedMovementId).toBe(movement.id);
  expect((await demo.autoMatchBankReconciliation(companyId, accountId, 2026, 10)).matchedCount).toBe(0);
  const removed = await demo.deleteBankStatementLine(line.id);
  expect(removed.deleted).toBe(true);
  expect(removed.reconciliation.statementLines.some(r => r.id === line.id)).toBe(false);
  expect(s.bankLines.some(r => r.id === line.id)).toBe(false);
  await expect(demo.deleteBankStatementLine(line.id)).rejects.toThrow('Movimiento bancario no encontrado');
});

test('Reclasificación demo conserva el importe y valida todos los periodos antes de tocar la primera partida', async () => {
  const s = getGuestDemoState();
  const companyId = s.companies[0]!.id;
  const [from, to, other] = s.accounts.filter(a => a.companyId === companyId && a.isAffectable);
  const movements = [{ accountId: from!.id, cargo: 11.25, abono: 0 }, { accountId: other!.id, cargo: 0, abono: 11.25 }];
  const ids: string[] = [];
  for (const fecha of ['2026-10-22', '2026-11-22']) {
    ids.push((await demo.createPoliza({ companyId, tipo: 'DIARIO', concepto: 'Reclasificación', fecha, movements })).id);
  }
  const params = { companyId, ejercicio: 2026, fromAccountId: from!.id, toAccountId: to!.id, periodFrom: 10, periodTo: 11 };
  const debits = () => ids.map(id => s.polizas.find(p => p.id === id)!.movements.find(m => m.cargo === 11.25)!);
  await demo.setPeriodLock({ companyId, ejercicio: 2026, periodo: 11, isLocked: true });
  await expect(demo.reclassifyAccountMovements(params)).rejects.toThrow();
  expect(debits().map(m => m.accountId)).toEqual([from!.id, from!.id]);
  await demo.reclassifyAccountMovements({ ...params, periodTo: 10 });
  expect(debits()[0]).toMatchObject({ accountId: to!.id, accountName: to!.name, accountCode: to!.code, cargo: 11.25 });
  expect(debits()[1]?.accountId).toBe(from!.id);
});

test('La demo separa los segmentos y resuelve el tipo de cambio sin publicar avisos', async () => {
  const [a, b] = getGuestDemoState().companies;
  const companyId = a!.id;
  const payload = { companyId, code: 'Z-DOS', name: 'Zona dos' };
  const second = await demo.createBusinessSegment(payload);
  const first = await demo.createBusinessSegment({ ...payload, code: 'A-UNO' });
  const ids = [first.id, second.id];
  const selected = async (id: string) =>
    (await demo.listBusinessSegments(id)).map(seg => seg.id).filter(id => ids.includes(id));
  expect(await selected(companyId)).toEqual(ids);
  expect(await selected(b!.id)).toEqual([]);
  expect(await demo.fetchDofUsdRateForDate('2024-12-30')).toEqual({
    rate: 20.354, source: 'DOF_MENSUAL', referenceLabel: 'Ref. DOF P12/2024'
  });
  expect(demo.setBroadcastMessage()).toBeUndefined();
  expect(demo.getBroadcastMessage()).toBeNull();
  expect(await demo.getActiveBroadcast()).toBeNull();
  expect(await demo.recordAdminAuditLog()).toBeUndefined();
});

test('La demo filtra REP y nómina por pago, conserva el orden y entrega copias del RFC activo', async () => {
  const state = getGuestDemoState();
  const row = { ...state.cfdis[0]!, fecha: '2025-12-31', fechaPago: '2026-01-02' };
  const { companyId } = row;
  state.cfdis = [
    { ...row, tipoComprobante: 'I', id: 'factura' },
    { ...row, tipoComprobante: 'P', id: 'pago' },
    { ...row, tipoComprobante: 'N', id: 'nomina' },
    { ...row, tipoComprobante: 'P', id: 'sin-fecha', fechaPago: '' },
    { ...row, tipoComprobante: 'N', id: 'otra', companyId: 'otra' }
  ];
  const january = await demo.getCfdis(companyId, { ejercicio: 2026, periodo: 1 });
  expect(january.map(c => c.id)).toEqual(['pago', 'nomina']);
  january[0]!.fechaPago = null;
  expect((await demo.getCfdis(companyId, { periodo: 1 }))[0]!.fechaPago).toBe('2026-01-02');
  expect((await demo.getCfdis(companyId, { ejercicio: 2025 })).map(c => c.id)).toEqual(['factura', 'sin-fecha']);
  expect(await demo.getCfdis(companyId, { ejercicio: 2026, periodo: 13 })).toEqual([]);
  expect(await demo.getCfdis(companyId, { ejercicio: 0, periodo: 0 })).toHaveLength(4);
});

import { expect, mock, spyOn, test } from 'bun:test';
import { cuentaFiscal } from './cuentas-prueba';
import { normalizePostCloseP13Accounts } from '../src/shared/engine/financial-reports-postclose';
import { registerClosingMovementsForTrialBalance } from '../src/shared/engine/closing-movements';
import { makeCfdi } from './cfdi-escenarios';
import { insertParsedCfdiRecord } from '../src/server/repositories/cfdi-documents';
import { supabaseCfdi } from '../src/lib/supabase/supabase-cfdi';
import { supabaseFiscalAndAssets } from '../src/lib/supabase/supabase-fiscal-assets';
import { book, openBooks } from './repositorios-escenarios';
import { deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { computeTrialBalance } from '../src/server/repositories/trial-balance.repo';
import { getPolizas } from '../src/server/repositories/polizas.repo';
import { generateExchangeFluctuationPoliza, generateTaxProvisionPoliza } from '../src/server/repositories/tax-provision.repo';
import { reportsRoutes } from '../src/server/routes/reports.routes';
import { saveTaxParameters } from '../src/server/repositories/fiscal-parameters';
import { getFiscalWorkpaperReport } from '../src/server/repositories/fiscal.repo';
import { withLocalQueries } from './supabase-lecturas-locales';
import { db } from '../src/server/connection';
import { buildFinancialStatementsFromTrialBalance } from '../src/shared/engine/financial-reports.engine';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';
import { supabaseFiscalWorkpaper } from '../src/lib/supabase/supabase-fiscal-workpaper';
import { supabasePolizas } from '../src/lib/supabase/supabase-polizas';
import { supabaseReportsAndDashboard } from '../src/lib/supabase/supabase-reports-dashboard';
import { getSatXml } from '../src/lib/supabase/supabase-sat-xml';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { localApiClient } from '../src/lib/api-client';
import { executePolizaImportBatch } from '../src/lib/services/poliza-import-formats';

test('En periodo 13 el cierre registrado y la estimación histórica tratan distinto las cuentas de orden', () => {
  const root = { ...cuentaFiscal('c', '4', 'Ingresos', 'INGRESOS', 'ACREEDORA', '401'), level: 1, isAffectable: false };
  const parent = { ...root, id: 'grupo', code: '401', level: 2, parentCode: root.code };
  const sales = { ...cuentaFiscal('c', '401-01', 'Ventas', 'INGRESOS', 'ACREEDORA', '401', 35.26, 20.03),
    parentCode: parent.code, initialBalanceComputed: 15.23, finalBalance: 0 };
  const returns = { ...cuentaFiscal('c', '401-02', 'Devoluciones', 'GASTOS', 'DEUDORA', '402', 2.27, 3.32),
    parentCode: parent.code, initialBalanceComputed: 1.05, finalBalance: 0 };
  const memo = { ...cuentaFiscal('c', '801', 'Orden', 'ORDEN', 'DEUDORA', '801', 5),
    parentCode: parent.code, initialBalanceComputed: 1, finalBalance: 6 };
  const rows = [sales, root, returns, parent, memo].map(row => Object.freeze(row));
  const movements = new Map([
    [sales.id, { cargoCents: 3526, abonoCents: 0 }],
    [returns.id, { cargoCents: 0, abonoCents: 332 }]
  ]);
  registerClosingMovementsForTrialBalance(rows, movements);
  expect(normalizePostCloseP13Accounts(rows, 12)).toEqual({ isPreCloseP13: false, accounts: rows });
  const exact = normalizePostCloseP13Accounts(rows, 13);
  const estimated = normalizePostCloseP13Accounts([...rows], 13);
  for (const result of [exact, estimated]) {
    expect(result.isPreCloseP13).toBe(true);
    expect(result.accounts.map(a => a.id)).toEqual(rows.map(a => a.id));
    expect(result.accounts.map(a => a.finalBalance)).toEqual(result === exact
      ? [35.26, 31.94, 3.32, 31.94, 6] : [35.26, 25.94, 3.32, 25.94, 6]);
  }
  for (const index of [1, 3]) {
    expect(exact.accounts[index]).toMatchObject({ initialBalanceComputed: 14.18, periodCharges: 2.27, periodCredits: 20.03 });
    expect(estimated.accounts[index]).toMatchObject({ initialBalanceComputed: 13.18, periodCharges: 7.27, periodCredits: 20.03 });
  }
});

function reportsFromBooks(company: ReturnType<typeof openBooks>) {
  return spyOn(supabaseReportsAndDashboard, 'getReports').mockImplementation(async (id, year = 2026, period = 13) =>
    buildFinancialStatementsFromTrialBalance(company, computeTrialBalance(id, year, period), year, period));
}

async function auxiliares(id: string, type: 'xc' | 'xf') {
  const response = await reportsRoutes.request('/sat-xml?companyId=' + id + '&type=' + type + '&year=2026&period=13',
    { headers: { 'X-User-Id': 'demo' } });
  expect(response.status).toBe(200);
  const local = await response.json() as { xml: string };
  const cloud = await getSatXml(id, type === 'xc' ? 'auxiliar_cuentas' : 'auxiliar_folios', 2026, 13);
  return [local, cloud];
}

test('El auxiliar del periodo 13 parte del saldo inicial de diciembre e incluye cada póliza una sola vez', async () => {
  const company = openBooks();
  const id = company.id;
  const reports = reportsFromBooks(company);
  const policies = spyOn(supabasePolizas, 'getPolizas');
  try {
    book(company, '105', '401', 111.01, 11);
    const december = book(company, '105', '401', 28.15, 12);
    // Una respuesta repetida no debe producir otro detalle en el XML.
    policies.mockResolvedValue([december]);
    for (const { xml } of await auxiliares(id, 'xc')) {
      expect(xml).toContain('Mes="12"');
      expect(xml).toContain('SaldoIni="111.01" SaldoFin="139.16"');
      expect(xml.match(/Debe="28.15" Haber="0.00"/g)).toHaveLength(1);
    }
    expect(reports.mock.calls.map(args => args[2])).toEqual([13, 12]);
    expect(policies.mock.calls.map(args => args[2])).toEqual([12, 13]);
  } finally {
    reports.mockRestore();
    policies.mockRestore();
    deleteCompanyRecord(id);
  }
});

test('Los folios del cierre usan UUID normalizado, RFC de la contraparte y total del CFDI en pesos', async () => {
  const company = openBooks();
  const { id } = company;
  const list = spyOn(supabasePolizas, 'getPolizas');
  const reports = reportsFromBooks(company);
  const invoices = spyOn(supabaseCfdi, 'getCfdis');
  const parties = spyOn(supabaseFiscalAndAssets, 'getThirdParties').mockResolvedValue([]);
  try {
    const uuid = 'aabbccdd-1111-4111-8111-111111111111';
    const other = 'CCC010101CCC';
    const cfdi = makeCfdi({ companyId: id, uuid, fecha: '2026-12-08T10:00:00', direction: 'EMITIDO',
      emisorRfc: company.rfc, receptorRfc: other, moneda: 'USD', tipoCambio: 19.25, subtotal: 100,
      ivaTrasladado: 16, total: 116 });
    insertParsedCfdiRecord(company, { ...cfdi, tipoComprobante: 'I', metodoPago: 'PUE' });
    const pol = book(company, '105', '401', 18.50, 12);
    db.query('UPDATE polizas SET cfdi_uuid=? WHERE id=?').run(uuid.toUpperCase(), pol.id);
    list.mockResolvedValue([{ ...pol, cfdiUuid: uuid.toUpperCase() }]);
    invoices.mockResolvedValue([cfdi]);
    for (const { xml } of await auxiliares(id, 'xf')) {
      expect(xml.match(/<RepAux:ComprNal /g)).toHaveLength(1);
      expect(xml).toContain('UUID_CFDI="' + uuid.toUpperCase() + '" MontoTotal="2233.00" RFC="' + other + '"');
      expect(xml).toContain('Moneda="USD" TipCamb="19.2500"');
    }
    expect(invoices).toHaveBeenCalledWith(id, { includeXml: false });
    expect(parties).toHaveBeenCalledWith(id);
  } finally {
    list.mockRestore();
    invoices.mockRestore();
    parties.mockRestore();
    reports.mockRestore();
    deleteCompanyRecord(id);
  }
});

test('La provisión cambiaria se detiene si el concepto o la referencia ya identifican un ajuste', async () => {
  const company = openBooks();
  const { id } = company;
  const list = spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([company]);
  const policies = spyOn(supabasePolizas, 'getPolizas');
  const save = spyOn(supabasePolizas, 'createPoliza').mockRejectedValue(Error('No guardar un duplicado'));
  try {
    const pol = book(company, '105', '401', 150.05);
    const message = 'Ya existe una póliza de fluctuación cambiaria USD registrada para 2026-10.';
    for (const concepto of ['FLUCTUACIÓN CAMBIARIA USD', 'Fluctuacion cambiaria', 'Ajuste de cierre']) {
      const ref = concepto === 'Ajuste de cierre' ? 'TC-DOF-18.54' : 'Ordinario';
      db.query('UPDATE polizas SET concepto=? WHERE id=?').run(concepto, pol.id);
      db.query('UPDATE poliza_movements SET referencia=? WHERE poliza_id=?').run(ref, pol.id);
      policies.mockResolvedValue(getPolizas(id, 2026, 10));
      expect(() => generateExchangeFluctuationPoliza(id, 2026, 10)).toThrow(message);
      await expect(supabaseFiscalWorkpaper.generateExchangePoliza(id, 2026, 10))
        .rejects.toThrow(message + ' Elimínala antes de regenerar.');
    }
    db.query("UPDATE poliza_movements SET referencia=' iva-m10 ' WHERE poliza_id=?").run(pol.id);
    policies.mockResolvedValue(getPolizas(id, 2026, 10));
    expect(() => generateTaxProvisionPoliza(id, 2026, 10)).toThrow('ISR/IVA registrada para 2026-10.');
    await expect(supabaseFiscalWorkpaper.generateTaxProvisionPoliza(id, 2026, 10))
      .rejects.toThrow('ISR/IVA para 2026-10. Elimínala antes de regenerar.');
    expect(getPolizas(id, 2026, 10)).toHaveLength(1);
    expect(save).not.toHaveBeenCalled();
  } finally {
    list.mockRestore();
    policies.mockRestore();
    save.mockRestore();
    deleteCompanyRecord(id);
  }
});

test('La provisión usa el periodo de la empresa y guarda un solo ajuste de redondeo', async () => {
  const company = openBooks();
  const { id } = company;
  const list = spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([company]);
  const policies = spyOn(supabasePolizas, 'getPolizas').mockResolvedValue([]);
  const accounts = spyOn(supabaseCompaniesAndAccounts, 'getAccounts');
  const workpaper = spyOn(supabaseFiscalWorkpaper, 'getFiscalWorkpaper');
  const save = spyOn(supabasePolizas, 'createPoliza').mockRejectedValue(Error('Póliza no guardada'));
  try {
    await expect(supabaseFiscalWorkpaper.generateTaxProvisionPoliza('otra')).rejects.toThrow('Empresa no encontrada: otra');
    expect(policies).not.toHaveBeenCalled();
    const wp = getFiscalWorkpaperReport(id, 2026, 10);
    wp.isrProvisional.isrNetoAPagar = 151.51;
    workpaper.mockResolvedValue(wp);
    accounts.mockResolvedValue(computeTrialBalance(id, 2026, 10));
    await expect(supabaseFiscalWorkpaper.generateTaxProvisionPoliza(id)).rejects.toThrow('Póliza no guardada');
    for (const read of [policies, accounts, workpaper]) expect(read.mock.calls).toEqual([[id, 2026, 10]]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toMatchObject({
      companyId: id, tipo: 'DIARIO', fecha: '2026-10-31', ejercicio: 2026, periodo: 10, cfdiUuid: null,
      concepto: 'Póliza de Provisión de Impuestos Federales ISR e IVA (10/2026)', systemJobKey: 'TAX_PROVISION:2026-10',
      movements: [
        { referencia: 'ISR-M10', cargo: 151.51, abono: 0 }, { cargo: 0, abono: 152 },
        { concepto: 'Ajuste por redondeo fiscal Art. 20 CFF (ISR)', cargo: 0.49, abono: 0 }
      ]
    });
  } finally {
    for (const stub of [list, accounts, policies, workpaper, save]) stub.mockRestore();
    deleteCompanyRecord(id);
  }
});

test('Dos cargos en dólares conservan el redondeo al sumar en SQLite y por movimiento en nube', async () => {
  const company = openBooks();
  const { id } = company;
  const list = spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([company]);
  const accounts = spyOn(supabaseCompaniesAndAccounts, 'getAccounts');
  const policies = spyOn(supabasePolizas, 'getPolizas').mockResolvedValue([]);
  const workpaper = spyOn(supabaseFiscalWorkpaper, 'getFiscalWorkpaper');
  const save = spyOn(supabasePolizas, 'createPoliza');
  try {
    const first = book(company, '105', '201', 90);
    book(company, '105', '201', 90);
    const [debit, credit] = first.movements.map(m => m.accountId);
    db.query("UPDATE accounts SET currency='USD' WHERE id IN (?, ?)").run(debit!, credit!);
    db.query('UPDATE poliza_movements SET cargo_me=5.004 WHERE account_id=?').run(debit!);
    db.query('UPDATE poliza_movements SET abono_me=5.004 WHERE account_id=?').run(credit!);
    saveTaxParameters(id, 2026, { periodo: 10, tipoCambioDofCierre: 19 });
    accounts.mockResolvedValue(computeTrialBalance(id, 2026, 10));
    workpaper.mockResolvedValue(getFiscalWorkpaperReport(id, 2026, 10));
    const pol = generateExchangeFluctuationPoliza(id, 2026, 10);
    expect(pol.movements.find(m => m.accountId === debit)?.cargo).toBe(10.19);
    expect(pol.movements.find(m => m.accountId === credit)?.abono).toBe(10.19);
    save.mockResolvedValue(pol);
    const period = { ejercicio: 2026, periodo: 10 };
    const rows = [
      { account_id: debit, cargo_me: 5.004, polizas: period },
      { account_id: credit, abono_me: 5.004, polizas: [period] }
    ];
    await withLocalQueries(({ searchParams }) => {
      expect(searchParams.get('polizas.company_id')).toBe('eq.' + id);
      return Response.json([...rows, ...rows, { account_id: debit, cargo_me: 50, polizas: { ...period, periodo: 11 } }]);
    }, async () => { await supabaseFiscalWorkpaper.generateExchangePoliza(id, 2026, 10); });
    expect(save).toHaveBeenCalledTimes(1);
    const movements = save.mock.calls[0]![0].movements;
    expect(movements.find(m => m.accountId === debit)?.cargo).toBe(10);
    expect(movements.find(m => m.accountId === credit)?.abono).toBe(10);
  } finally {
    for (const stub of [list, accounts, policies, workpaper, save]) stub.mockRestore();
    deleteCompanyRecord(id);
  }
});

test('El lote contable envía solo las columnas admitidas y sigue después de un rechazo', async () => {
  const company = openBooks();
  const create = mock<typeof localApiClient.createPoliza>();
  const clients = [supabaseCloudApi, localApiClient].map(api => spyOn(api, 'createPoliza').mockImplementation(create));
  try {
    const result = book(company, '105', '401', 12.99);
    create.mockResolvedValueOnce(result).mockRejectedValueOnce(Error('Periodo cerrado')).mockResolvedValueOnce(result);
    const movimientos = result.movements.map(({ accountId, cargo, abono }) =>
      ({ accountId, cargo, abono, concepto: 'Detalle', referencia: 'P-01', cfdiUuid: null }));
    const items = ['uno', 'dos', 'tres'].map(key => ({
      key, fecha: '2026-10-08', ejercicio: 2026, periodo: 10, tipo: 'DIARIO' as const, concepto: key,
      totalCargos: 12.99, totalAbonos: 12.99, isBalanced: true, isPeriodLocked: false, hasAccountError: false,
      canImport: true, errors: [], warnings: [],
      movements: movimientos.map(m => ({ ...m, accountName: 'Cliente', accountCode: '105', error: 'Vista previa' }))
    }));
    const done: string[] = [];
    const summary = await executePolizaImportBatch({ companyId: company.id, polizas: items, onImported: k => done.push(k) });
    expect(summary.createdCount).toBe(2);
    expect(summary.failedMessages).toHaveLength(1);
    expect(summary.failedMessages[0]).toContain('2026-10-08 dos:');
    expect(done).toEqual(['uno', 'tres']);
    expect(create.mock.calls.map(([payload]) => payload)).toEqual(items.map(({ fecha, periodo, tipo, concepto }) =>
      ({ companyId: company.id, fecha, periodo, tipo, concepto, origin: 'MANUAL', movements: movimientos })));
  } finally {
    clients.forEach(client => client.mockRestore());
    deleteCompanyRecord(company.id);
  }
});

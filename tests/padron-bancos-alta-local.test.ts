import { expect, test } from 'bun:test';
import { Hono } from 'hono';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WizardStep3Banking } from '../src/components/onboarding/WizardStep3Banking';
import { db } from '../src/server/connection';
import { companiesRoutes } from '../src/server/routes/companies.routes';
import { bankRoutes } from '../src/server/routes/bank.routes';
import { bankN1Routes } from '../src/server/routes/bank-n1.routes';
import { localBankAccountId } from '../src/server/repositories/local-bank-choice';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { computeTrialBalance } from '../src/server/repositories/trial-balance.repo';
import { createCompanyRecord, deleteCompanyRecord, getCompanies } from '../src/server/repositories/companies.repo';
import { exportCompanyBackupBundle, restoreCompanyBackupBundle } from '../src/server/repositories/backup-restore.repo';
import { buildCompanySeedPayloads } from '../src/lib/supabase/supabase-company-defaults';
import { buildAddPosting } from '../src/shared/engine/add-posting';
import { isBankAccount } from '../src/shared/bank-registry';
import { registeredCounters } from '../src/views/cfdi/cfdiCuentasSugeridas';
import { buildInitialPolizaMovements } from '../src/views/polizas/polizaDirtyCheck';
import { doc } from './padron-bancos-add-datos';

const userId = 'alta-prueba-' + crypto.randomUUID();
const headers = { 'Content-Type': 'application/json', 'X-User-Id': userId };
const app = new Hono().route('/api', companiesRoutes).route('/api', bankRoutes).route('/api', bankN1Routes);
const data = { name: 'Empresa sintética', rfc: 'PBA260101A11', regimenFiscal: '601', codigoPostal: '06000' };
const bank = { initialBankName: 'Banco de prueba', initialBankAccount: '12345678' };
const register = (extra = {}) => app.request('/api/companies', { method: 'POST', headers, body: JSON.stringify({ ...data, ...extra }) });
const count = (companyId: string) => db.query('SELECT count(*) n FROM polizas WHERE company_id = ?').get(companyId);

test('El asistente local explica cómo registrar la apertura sin solicitar saldos que se perderían', () => {
  const noop = () => {};
  const props = { ...bank, initialBankAccount: '5678', setInitialBankName: noop, setInitialBankAccount: noop,
    initialBankBalanceDraft: '', setInitialBankBalanceDraft: noop, initialBankBalance: 0,
    createOpeningEntry: false, setCreateOpeningEntry: noop };
  const local = renderToStaticMarkup(createElement(WizardStep3Banking, { ...props, deferOpening: true }));
  expect(local).toContain('Últimos cuatro dígitos');
  expect(local).toContain('saldo cero');
  expect(local).not.toContain('wizard-bank-balance');
  expect(local).not.toContain('wizard-create-opening-entry');
  const cloud = renderToStaticMarkup(createElement(WizardStep3Banking, props));
  expect(cloud).toContain('wizard-bank-balance');
  expect(cloud).toContain('Confirmo una aportación de capital social');
});

test('Alta sin banco en nube y en SQLite conserva el mayor y no inventa auxiliares o saldos', async () => {
  const [auto] = getCompanies('despacho-' + crypto.randomUUID());
  expect(getAccounts(auto!.id).filter(a => a.isAffectable && isBankAccount(a))).toHaveLength(0);
  for (const catalogPreset of ['SAT_STANDARD', 'RESICO_SIMPLIFIED', 'CUSTOM'] as const) {
    const response = await register({ catalogPreset });
    expect(response.status).toBe(201);
    const { id } = await response.json() as { id: string };
    const accounts = getAccounts(id);
    expect(accounts.every(a => a.bankChoiceRequired && a.initialBalance === 0)).toBeTrue();
    expect(accounts.find(a => a.code === '102-00-000')?.isAffectable).toBeFalse();
    expect(accounts.some(a => a.isAffectable && isBankAccount(a))).toBeFalse();
    expect(count(id)).toEqual({ n: 0 });
    const seed = buildCompanySeedPayloads({ companyId: id, name: data.name, cleanRfc: data.rfc, catalogPreset,
      currentYear: 2026, currentPeriod: 10, initialBankBalance: 0, createOpeningEntry: false });
    expect(seed.accounts.map(a => a.code)).toEqual(expect.arrayContaining(accounts.map(a => a.code)));
    expect(seed.accounts).toHaveLength(accounts.length);
    expect(seed.movements).toHaveLength(0);
    expect(seed.polizas).toHaveLength(0);
  }
});

test('El alta local rechaza datos incompletos y cualquier saldo automático sin borrar ni guardar importes', async () => {
  const companies = () => db.query('SELECT count(*) n FROM companies WHERE user_id = ?').get(userId);
  const before = companies();
  for (const invalid of [
    { initialBankName: 'Prueba' }, { initialBankAccount: '1234' }, { ...bank, initialBankAccount: 'abc' },
    { ...bank, initialBankBalance: 55.1 }, { ...bank, createOpeningEntry: true }, { initialBankBalance: 300 }
  ]) {
    expect((await register(invalid)).status).toBe(400);
  }
  expect(companies()).toEqual(before);
});

test('El auxiliar indicado al alta permanece a cero, sin acreditación ni selección implícita', async () => {
  const response = await register(bank);
  expect(response.status).toBe(201);
  const { id } = await response.json() as { id: string };
  const accounts = computeTrialBalance(id, 2026, 10);
  const banks = accounts.filter(a => a.isAffectable && isBankAccount(a));
  expect(banks).toHaveLength(1);
  const first = banks[0]!;
  expect(first).toMatchObject({ name: 'Banco de prueba · 5678 MXN', code: '102-01-003',
    initialBalance: 0, finalBalance: 0, bankChoiceRequired: true });
  expect(first.bankEligibility).toBeUndefined();
  expect(count(id)).toEqual({ n: 0 });
  const cfdi = { ...doc, companyId: id };
  expect(registeredCounters(cfdi, accounts).accounts).toEqual([first]);
  expect(() => buildAddPosting(cfdi, accounts, {})).toThrow(/banco habilitado/);
  expect(buildAddPosting(cfdi, accounts, { counterAccountCode: first.code }).selectedBankId).toBe(first.id);
  expect(buildInitialPolizaMovements(banks).map(m => m.accountId)).toEqual(['', '']);
  expect(localBankAccountId(id, first.id)).toBe(first.id);
  for (const raw of [null, undefined, ' ', 1, 'otra-empresa', id + '_101-01-001']) {
    expect(localBankAccountId(id, raw)).toBeUndefined();
  }
});

test('Las ocho rutas de conciliación exigen cuenta local y conservan los permisos de la empresa', async () => {
  const { id } = createCompanyRecord({ ...data, userId, ...bank }, 'onboarding');
  const base = '/api/bank-reconciliation';
  const scoped = '/api/companies/' + id + '/bank-reconciliation';
  const query = '?companyId=' + id;
  for (const [method, route] of [
    ['GET', base + query], ['GET', scoped + '/n-to-1'], ['PUT', base + '/closure-balance'],
    ['POST', base + '/lines'], ['POST', base + '/auto-match'], ['POST', scoped + '/n-to-1'],
    ['POST', scoped + '/n-to-m'], ['POST', scoped + '/import-pdf-lines']
  ] as const) {
    const res = await app.request(route, { method, headers, body: method === 'GET' ? undefined : JSON.stringify({ companyId: id }) });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('Selecciona una cuenta bancaria');
  }
  const url = base + query + '&accountId=' + id + '_102-01-003';
  expect((await app.request(url, { headers })).status).toBe(200);
  expect((await app.request(url, { headers: { ...headers, 'X-User-Id': 'otro-usuario' } })).status).toBe(403);
  expect(count(id)).toEqual({ n: 0 });
});

test('El contrato heredado conserva sus bancos y el saldo de apertura existente', () => {
  const legacy = createCompanyRecord({ ...data, userId, ...bank, initialBankBalance: 205, createOpeningEntry: true });
  const existing = computeTrialBalance(legacy.id, 2026, 10);
  const primary = existing.find(a => a.code === '102-01-001')!;
  expect(primary.finalBalance).toBe(205);
  expect(primary.bankChoiceRequired).toBeUndefined();
  expect(localBankAccountId(legacy.id, undefined)).toBe(primary.id);
  const fresh = createCompanyRecord({ ...data, userId, ...bank }, 'onboarding');
  expect(localBankAccountId(fresh.id, primary.id)).toBeUndefined();
  expect(computeTrialBalance(legacy.id, 2026, 10)).toEqual(existing);
});

test('Un respaldo local conserva la selección obligatoria sin certificar auxiliares', () => {
  const { id } = createCompanyRecord({ ...data, userId, ...bank }, 'onboarding');
  const backup = exportCompanyBackupBundle(id, userId);
  expect(deleteCompanyRecord(id, userId)).toBeTrue();
  restoreCompanyBackupBundle(backup, userId);
  expect(localBankAccountId(id, undefined)).toBeUndefined();
  expect(getAccounts(id).every(a => a.bankChoiceRequired && !a.bankEligibility)).toBeTrue();
  restoreCompanyBackupBundle({ ...backup,
    accounts: backup.accounts.map(a => ({ ...a, bankChoiceRequired: false, bankEligibility: 'verified' }))
  }, userId);
  expect(getAccounts(id).every(a => a.bankChoiceRequired && !a.bankEligibility)).toBeTrue();
});

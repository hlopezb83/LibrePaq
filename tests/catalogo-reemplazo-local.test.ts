import './setup-test-db';
import { expect, spyOn, test } from 'bun:test';
import { companiesAndAccountsApi as client } from '../src/lib/api/companies-and-accounts.api';
import { api } from '../src/server/api';
import { db, ensureDatabaseInitialized, setPeriodLock } from '../src/server/db';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { inviteWorkspaceMemberRepo, listCompanyAuditLogsRepo } from '../src/server/repositories/workspace-members.repo';
import { SAFETY_BOUNDS } from '../src/shared/sat-constants';

const bank = { code: '102-01-006', name: 'Banco en dólares', currency: 'USD' as const,
  level: 2, initialBalance: 203.07, isAffectable: true, type: 'ACTIVO', nature: 'DEUDORA' };
const catalog = [
  { code: '100-00-000', name: 'Activo', level: 1, type: 'ACTIVO' },
  { ...bank, parentCode: '100-00-000' },
];

async function companyTest(run: (id: string, actor: string) => Promise<void>) {
  ensureDatabaseInitialized();
  const owner = crypto.randomUUID();
  const { id } = createCompanyRecord({
    name: 'Prueba de catálogo', rfc: 'PRC260101AA1', codigoPostal: '01000', regimenFiscal: '601',
    currentYear: 2026, currentPeriod: 9, userId: owner, catalogPreset: 'SAT_STANDARD',
  });
  try {
    db.prepare("UPDATE accounts SET initial_balance = 135.77 WHERE company_id = ? AND code = '102-01-001'").run(id);
    expect(getAccounts(id).find(a => a.code === '102-01-001')?.initialBalance).toBe(135.77);
    await run(id, owner);
  } finally {
    db.prepare('DELETE FROM workspace_members WHERE workspace_id = ?').run(owner);
    deleteCompanyRecord(id, owner);
  }
}

async function asUser(actor: string, run: () => Promise<void>) {
  const calls: string[] = [];
  const intercept = async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('X-User-Id', actor);
    calls.push(String(input));
    return api.request(String(input), { ...init, headers });
  };
  const transport = spyOn(globalThis, 'fetch').mockImplementation(Object.assign(intercept, { preconnect: () => {} }));
  try {
    await run();
    expect(calls).toHaveLength(1);
  } finally { transport.mockRestore(); }
}

function put(id: string, actor: string, body: unknown) {
  return api.request('/api/companies/' + id + '/accounts/catalog', {
    method: 'PUT', headers: { 'content-type': 'application/json', 'X-User-Id': actor },
    body: JSON.stringify(body),
  });
}

test('El reemplazo local se registra una vez y conserva jerarquía, saldo y moneda', () => companyTest(async (id, owner) => {
  await asUser(owner, async () => {
    expect(await client.replaceCompanyCatalog(id, catalog)).toEqual({ importedCount: 2, updatedCount: 0 });
  });
  const accounts = getAccounts(id);
  expect(accounts).toHaveLength(2);
  expect(accounts[0]).toMatchObject({ code: '100-00-000', isAffectable: false });
  expect(accounts[1]).toMatchObject(catalog[1]!);
  expect(listCompanyAuditLogsRepo(id)).toMatchObject([{
    actorUserId: owner, action: 'REPLACE_ACCOUNT_CATALOG', metadata: { importedCount: 2 },
  }]);
  await asUser(owner, async () => {
    expect(await client.replaceCompanyCatalog(id, [])).toEqual({ importedCount: 0, updatedCount: 0 });
  });
  expect(getAccounts(id)).toEqual([]);
}));

test('Una falla en la segunda cuenta restaura todo el catálogo y sus saldos', () => companyTest(async (id, owner) => {
  const original = getAccounts(id);
  db.exec(`CREATE TEMP TRIGGER prueba_reemplazo BEFORE INSERT ON accounts
    WHEN NEW.name = 'Segunda cuenta de prueba' BEGIN SELECT RAISE(ABORT, 'Fallo de segunda cuenta'); END`);
  try {
    await asUser(owner, async () => {
      await expect(client.replaceCompanyCatalog(id, [catalog[0]!, { ...catalog[1]!, name: 'Segunda cuenta de prueba' }]))
        .rejects.toThrow('Fallo de segunda cuenta');
    });
  } finally {
    db.exec('DROP TRIGGER temp.prueba_reemplazo');
  }
  expect(getAccounts(id)).toEqual(original);
  expect(listCompanyAuditLogsRepo(id)).toEqual([]);
}));

test('La validación rechaza catálogos truncados o ambiguos sin borrar las cuentas existentes', () => companyTest(async (id, owner) => {
  const original = getAccounts(id);
  const tooMany = Array.from({ length: SAFETY_BOUNDS.MAX_CSV_ROWS + 1 }, (_, i) => ({ code: String(i), name: 'Caja' }));
  for (const body of [{}, { rows: [] }, { rows: null }, { rows: [bank, {}] }, { rows: [bank, { ...bank, code: bank.code + ' ' }] },
    { rows: [{ ...bank, currency: 'EUR' }] }, { rows: [{ ...bank, level: 0 }] }, { rows: [{ ...bank, parentCode: 'inexistente' }] },
    { rows: tooMany }, { rows: catalog, clear: true }, { rows: catalog, companyId: 'otra' }]) {
    expect((await put(id, owner, body)).status).toBe(400);
  }
  expect(getAccounts(id)).toEqual(original);
}));

test('Solo quien tiene permiso de contador en la empresa puede reemplazar', () => companyTest(async (id, owner) => {
  const original = getAccounts(id);
  const user = crypto.randomUUID();
  const member = inviteWorkspaceMemberRepo({ workspaceId: owner, email: user + '@example.invalid', role: 'AUXILIAR', invitedBy: owner });
  db.prepare("UPDATE workspace_members SET user_id = ?, status = 'ACTIVO' WHERE id = ?").run(user, member.id);
  expect((await put(id, crypto.randomUUID(), { rows: catalog })).status).toBe(403);
  expect((await put(id, user, { rows: catalog })).status).toBe(403);
  expect(getAccounts(id)).toEqual(original);
  db.prepare("UPDATE workspace_members SET role = 'CONTADOR' WHERE id = ?").run(member.id);
  expect((await put(id, user, { rows: catalog })).status).toBe(200);
  expect(getAccounts(id)).toHaveLength(2);
}));

test('Se vuelve a comprobar el cierre y la actividad al escribir, aunque la revisión anterior haya pasado', () =>
  companyTest(async (id, owner) => {
    const original = getAccounts(id);
    await asUser(owner, async () => {
      expect((await client.checkCatalogReplaceEligibility(id)).canReplace).toBe(true);
    });
    setPeriodLock(id, 2025, 12, true);
    expect((await put(id, owner, { rows: catalog })).status).toBe(409);
    setPeriodLock(id, 2025, 12, false);
    db.prepare(`INSERT INTO polizas (id, company_id, tipo, folio, fecha, ejercicio, periodo, concepto, created_at)
      VALUES (?, ?, 'DIARIO', 1, '2025-10-01', 2025, 10, 'Cierre previo', ?)`)
      .run(crypto.randomUUID(), id, new Date().toISOString());
    expect((await put(id, owner, { rows: catalog })).status).toBe(400);
    expect(getAccounts(id)).toEqual(original);
  }));

test('Un extracto previo impide incluso el vaciado explícito de un catálogo personalizado', () =>
  companyTest(async (id, owner) => {
    const original = getAccounts(id);
    const account = original.find(a => a.code === '102-01-001')!;
    db.prepare(`INSERT INTO bank_statement_lines
      (id, company_id, account_id, fecha, ejercicio, periodo, referencia, descripcion, cargo_banco, abono_banco)
      VALUES (?, ?, ?, '2025-12-31', 2025, 12, 'Pago', 'Depósito anterior', 0, 103.41)`)
      .run(crypto.randomUUID(), id, account.id);
    await asUser(owner, async () => {
      await expect(client.replaceCompanyCatalog(id, [])).rejects.toThrow('estados de cuenta bancarios');
    });
    expect(getAccounts(id)).toEqual(original);
  }));

test('La importación aditiva también conserva la moneda y el nivel sin eliminar otras cuentas', () => companyTest(async (id, owner) => {
  const previous = getAccounts(id);
  await asUser(owner, async () => {
    expect(await client.batchImportAccounts(id, [bank])).toEqual({ importedCount: 1, updatedCount: 0 });
  });
  const accounts = getAccounts(id);
  expect(accounts.find(a => a.code === bank.code)).toMatchObject(bank);
  expect(accounts.filter(a => a.code !== bank.code)).toEqual(previous);
}));

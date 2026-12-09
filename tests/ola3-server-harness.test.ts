import './setup-test-db';
import { Database } from 'bun:sqlite';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { api } from '../src/server/api';
import { db, type CfdiDbRow, type PolizaDbRow } from '../src/server/connection';
import { ensureDatabaseSchemaOnce } from '../src/server/db-ddl';
import {
  DEMO_FIXTURE_COMPANY_IDS,
  ensureDatabaseInitialized,
  ensureExtendedFiscalSeedsForCompany,
  initDatabase,
  seedDemoExtendedFiscalFixturesForCompany
} from '../src/server/schema';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { createPolizaTransaction } from '../src/server/repositories/polizas.repo';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { ensureAccountingRulesTable } from '../src/server/repositories/accounting-rules.repo';
import { ensureAnnualAndInventoryTables } from '../src/server/repositories/annual-tax.repo';
import { ensureBankN1MatchesTable } from '../src/server/repositories/bank-n1.repo';
import { ensureBankClosuresTable } from '../src/server/repositories/bank-reconciliation-helpers';
import {
  ensureDespachoRbacTables,
  getEffectiveCompanyRoleRepo
} from '../src/server/repositories/workspace-members.repo';

const ROOT = join(import.meta.dir, '..');

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('Ola 3 — Server Harness Cleanup, Schema Drift & Lazy DDL Consolidation', () => {
  const createdIds: Array<{ id: string; userId?: string | null }> = [];

  beforeAll(() => {
    ensureDatabaseInitialized();
  });

  afterAll(() => {
    for (const item of createdIds) {
      deleteCompanyRecord(item.id, item.userId);
    }
  });

  test('1. ensureExtendedFiscalSeedsForCompany only seeds fake fixtures for demo IDs, never non-demo companies', () => {
    const userCompany = createCompanyRecord({
      name: 'Empresa Real Sin Fixtures SA',
      rfc: 'ERS260101AA1',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06000',
      userId: 'usr_harness_clean_1'
    });
    createdIds.push({ id: userCompany.id, userId: userCompany.userId });

    ensureExtendedFiscalSeedsForCompany(userCompany);
    initDatabase();

    const assets = db
      .query('SELECT nombre FROM fixed_assets WHERE company_id = ?')
      .all(userCompany.id) as Array<{ nombre: string }>;
    const taxParams = db
      .query('SELECT coeficiente_utilidad, pagos_provisionales_anteriores FROM tax_parameters WHERE company_id = ?')
      .all(userCompany.id) as Array<{ coeficiente_utilidad: number; pagos_provisionales_anteriores: number }>;

    expect(assets).toHaveLength(0);
    expect(taxParams).toHaveLength(0);
    expect(DEMO_FIXTURE_COMPANY_IDS.has('comp_tnn_01')).toBe(true);
    expect(DEMO_FIXTURE_COMPANY_IDS.has(userCompany.id)).toBe(false);

    // Explicit helper remains available for explicit test seeding if desired
    seedDemoExtendedFiscalFixturesForCompany(userCompany);
    const seededAssets = db
      .query('SELECT nombre FROM fixed_assets WHERE company_id = ?')
      .all(userCompany.id) as Array<{ nombre: string }>;
    expect(seededAssets.length).toBe(2);
  });

  test('2. WeakSet schema guard runs DDL once per SQLite instance and RBAC lookup runs zero DDL', () => {
    const mem = new Database(':memory:');
    let execCalls = 0;
    const origExec = mem.exec.bind(mem);
    mem.exec = ((sql: string) => {
      execCalls += 1;
      return origExec(sql);
    }) as typeof mem.exec;

    ensureDatabaseSchemaOnce(mem);
    expect(execCalls).toBeGreaterThan(0);
    const afterFirst = execCalls;

    ensureDatabaseSchemaOnce(mem);
    ensureDespachoRbacTables(mem);
    ensureAccountingRulesTable(mem);
    ensureAnnualAndInventoryTables(mem);
    ensureBankN1MatchesTable(mem);
    ensureBankClosuresTable(mem);
    expect(execCalls).toBe(afterFirst);
    mem.close();

    // Runtime RBAC lookup on main db triggers zero exec() DDL/UPDATE calls
    let mainDbExecCalls = 0;
    const origMainExec = db.exec.bind(db);
    db.exec = ((sql: string) => {
      mainDbExecCalls += 1;
      return origMainExec(sql);
    }) as typeof db.exec;
    try {
      const res = getEffectiveCompanyRoleRepo('comp_tnn_01', null, null);
      expect(res.role).toBe('OWNER');
      expect(mainDbExecCalls).toBe(0);
    } finally {
      db.exec = origMainExec;
    }

    const repoFiles = [
      'src/server/repositories/accounting-rules.repo.ts',
      'src/server/repositories/annual-tax.repo.ts',
      'src/server/repositories/backup-restore-helpers.repo.ts',
      'src/server/repositories/bank-n1.repo.ts',
      'src/server/repositories/bank-reconciliation-helpers.ts',
      'src/server/repositories/cfdi-unlink.repo.ts',
      'src/server/repositories/workspace-members.helpers.ts',
      'src/server/repositories/workspace-members.repo.ts'
    ];
    for (const rel of repoFiles) {
      const src = readFileSync(join(ROOT, rel), 'utf8');
      expect(src).not.toContain('CREATE TABLE');
      expect(src).not.toContain('PRAGMA table_info');
    }
  });

  test('3. api.ts skips request cloning on resolved query/path or >256KB JSON payloads & has no raw initDatabase', async () => {
    const apiSrc = readFileSync(join(ROOT, 'src/server/api.ts'), 'utf8');
    expect(apiSrc).not.toMatch(/^initDatabase\(\);/m);
    expect(apiSrc).toContain('ensureDatabaseInitialized()');

    const comp = createCompanyRecord({
      name: 'Empresa Api Payload SA',
      rfc: 'EAP260101AA2',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06000',
      userId: 'usr_owner_api_3'
    });
    createdIds.push({ id: comp.id, userId: comp.userId });

    // Query-resolved companyId skips cloning even for large body
    const bigPayload = JSON.stringify({ companyId: comp.id, xmlStrings: [], pad: 'x'.repeat(300 * 1024) });
    const reqWithQuery = new Request(`http://localhost/api/cfdis/batch-upload?companyId=${comp.id}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(bigPayload.length),
        'X-User-Id': 'usr_attacker_api_3'
      },
      body: bigPayload
    });
    let cloneCalledQuery = false;
    reqWithQuery.clone = () => {
      cloneCalledQuery = true;
      throw new Error('Should not clone when targetCompanyId already resolved');
    };
    const resDenied = await api.fetch(reqWithQuery);
    expect(cloneCalledQuery).toBe(false);
    expect(resDenied.status).toBe(403);

    // >256KB JSON without query companyId skips middleware clone as well
    const reqLargeNoQuery = new Request('http://localhost/api/cfdis/batch-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(300 * 1024),
        'X-User-Id': 'usr_owner_api_3'
      },
      body: JSON.stringify({ companyId: comp.id, xmlStrings: [], pad: 'y'.repeat(300 * 1024) })
    });
    let cloneCalledLarge = false;
    reqLargeNoQuery.clone = () => {
      cloneCalledLarge = true;
      throw new Error('Should not clone >256KB payload in middleware');
    };
    const resLarge = await api.fetch(reqLargeNoQuery);
    expect(cloneCalledLarge).toBe(false);
    expect(resLarge.status).toBe(201); // handler parsed body once without middleware cloning

    // Attacker with >256KB payload without query companyId is still blocked by route RBAC
    const reqLargeAttacker = new Request('http://localhost/api/cfdis/batch-upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(300 * 1024),
        'X-User-Id': 'usr_attacker_api_3'
      },
      body: JSON.stringify({ companyId: comp.id, xmlStrings: [], pad: 'z'.repeat(300 * 1024) })
    });
    const resLargeDenied = await api.fetch(reqLargeAttacker);
    expect(resLargeDenied.status).toBe(403);
  });

  test('4. Schema & type defects: ON DELETE RESTRICT, tipo_comprobante T, origin CIERRE_ANUAL, zero any', () => {
    const fkList = db.query('PRAGMA foreign_key_list(poliza_movements)').all() as Array<{
      table: string;
      from: string;
      on_delete: string;
    }>;
    const accountFk = fkList.find((fk) => fk.table === 'accounts' && fk.from === 'account_id');
    expect(accountFk?.on_delete.toUpperCase()).toBe('RESTRICT');

    // Direct account deletion blocked by ON DELETE RESTRICT when movements exist, while deleteCompanyRecord cleans up
    const comp = createCompanyRecord({
      name: 'Empresa Restrict FK SA',
      rfc: 'ERF260101AA3',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '06000'
    });
    createdIds.push({ id: comp.id, userId: comp.userId });
    const accounts = getAccounts(comp.id);
    const acc1 = accounts.find((a) => a.isAffectable)!;
    const acc2 = accounts.find((a) => a.isAffectable && a.id !== acc1.id)!;
    createPolizaTransaction({
      companyId: comp.id,
      tipo: 'DIARIO',
      fecha: '2026-10-01',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'FK Restrict test',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: acc1.id, cargo: 100, abono: 0, referencia: 'R1', concepto: 'C1' },
        { accountId: acc2.id, cargo: 0, abono: 100, referencia: 'R1', concepto: 'C2' }
      ]
    });
    expect(() => db.prepare('DELETE FROM accounts WHERE id = ?').run(acc1.id)).toThrow();
    expect(deleteCompanyRecord(comp.id)).toBe(true);

    const sampleTipo: CfdiDbRow['tipo_comprobante'] = 'T';
    const sampleOrigin: PolizaDbRow['origin'] = 'CIERRE_ANUAL';
    expect(sampleTipo).toBe('T');
    expect(sampleOrigin).toBe('CIERRE_ANUAL');
  });

  test('5. All owned src/server/ files and tests/ola3-server-harness.test.ts are <= 350 lines and zero any', () => {
    const serverFiles = walkTsFiles(join(ROOT, 'src/server')).filter(
      (f) => !f.endsWith('bank-n1.routes.ts')
    );
    const filesToCheck = [...serverFiles, join(ROOT, 'tests/ola3-server-harness.test.ts')];
    for (const file of filesToCheck) {
      const content = readFileSync(file, 'utf8');
      const lines = content.split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b|\bas\s+any\b/);
    }
  });
});

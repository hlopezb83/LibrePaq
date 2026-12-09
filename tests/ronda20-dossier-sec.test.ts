import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { resolveKpisFromReports } from '../src/lib/excel-export';
import { generateDeliverableSummaryText } from '../src/views/reportes/deliverables/deliverableSummaryText';
import { computeCxcCxpAmarreSummary } from '../src/views/fiscal-bancos/CxcCxpAmarreCard';
import { db, initDatabase } from '../src/server/db';
import { satRoutes } from '../src/server/routes/sat.routes';
import { companiesRoutes } from '../src/server/routes/companies.routes';
import { workspaceMembersRoutes } from '../src/server/routes/workspace-members.routes';
import { ensureDespachoRbacTables } from '../src/server/repositories/workspace-members.repo';
import type {
  AccountWithBalance,
  Company,
  FinancialStatementsResponse
} from '../src/shared/types';

function makeAccount(overrides: Partial<AccountWithBalance>): AccountWithBalance {
  return {
    id: overrides.id ?? 'acc_1',
    companyId: overrides.companyId ?? 'comp_test',
    code: overrides.code ?? '101-01-001',
    name: overrides.name ?? 'Cuenta Prueba',
    type: overrides.type ?? 'ACTIVO',
    nature: overrides.nature ?? 'DEUDORA',
    level: overrides.level ?? 3,
    parentCode: overrides.parentCode ?? null,
    isAffectable: overrides.isAffectable ?? true,
    satGroupCode: overrides.satGroupCode ?? '101.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: overrides.finalBalance ?? 0
  };
}

function makeCompany(overrides?: Partial<Company>): Company {
  return {
    id: 'comp_test',
    name: 'Empresa Demo S.A. de C.V.',
    rfc: 'EDM200101AA1',
    regimenFiscal: '601 - General de Ley Personas Morales',
    codigoPostal: '64000',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 11,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

function makeReports(trialBalance: AccountWithBalance[]): FinancialStatementsResponse {
  return {
    company: makeCompany(),
    ejercicio: 2026,
    periodo: 11,
    trialBalance,
    totals: {
      initialDeudor: 0,
      initialAcreedor: 0,
      totalCargos: 0,
      totalAbonos: 0,
      finalDeudor: 0,
      finalAcreedor: 0
    },
    incomeStatement: {
      ingresos: [],
      totalIngresos: 1_000_000,
      costos: [],
      totalCostos: 400_000,
      utilidadBruta: 600_000,
      gastos: [],
      totalGastos: 250_000,
      utilidadOperativa: 350_000,
      rifNeto: 10_000,
      totalIsr: 50_000,
      utilidadNeta: 310_000,
      periodTotals: {
        totalIngresos: 120_000,
        totalCostos: 50_000,
        utilidadBruta: 70_000,
        totalGastos: 30_000,
        utilidadOperativa: 40_000,
        totalRifProductos: 2_000,
        totalRifGastos: 500,
        rifNeto: 1_500,
        utilidadAntesImpuestos: 41_500,
        totalIsr: 6_500,
        utilidadNeta: 35_000
      }
    },
    balanceSheet: {
      activos: [],
      totalActivo: 2_000_000,
      pasivos: [],
      totalPasivo: 800_000,
      capital: [],
      totalCapitalBase: 890_000,
      utilidadEjercicio: 310_000,
      totalPasivoMasCapital: 2_000_000,
      isBalanced: true
    }
  };
}

describe('Ronda 20 - Ola 4: Consistencia Dossier Socios, Seguridad Multi-RFC y Paridad SQLite', () => {
  test('1. excel-export suma Efectivo y Bancos 101 + 102 + 103 igual que DeliverableCoverAndRatiosDoc', () => {
    const reports = makeReports([
      makeAccount({ id: 'a1', code: '101-01-001', satGroupCode: '101.01', finalBalance: 15_000 }),
      makeAccount({ id: 'a2', code: '102-01-001', satGroupCode: '102.01', finalBalance: 85_000 }),
      makeAccount({ id: 'a3', code: '199-01-001', satGroupCode: '103.01', finalBalance: 25_000 }),
      makeAccount({ id: 'a4', code: '105-01-001', satGroupCode: '105.01', finalBalance: 50_000 })
    ]);
    const kpis = resolveKpisFromReports(reports, null);
    expect(kpis.saldoBancos).toBe(125_000);

    const reportsWithHeads = makeReports([
      makeAccount({ id: 'h1', code: '101-00-000', isAffectable: false, finalBalance: 10_000 }),
      makeAccount({ id: 'h2', code: '102-00-000', isAffectable: false, finalBalance: 40_000 }),
      makeAccount({ id: 'h3', code: '103-00-000', isAffectable: false, finalBalance: 5_000 })
    ]);
    expect(resolveKpisFromReports(reportsWithHeads, null).saldoBancos).toBe(55_000);
  });

  test('2. deliverableSummaryText separa claramente Resultado del Mes (periodTotals) vs Acumulado del Ejercicio (YTD)', () => {
    const reports = makeReports([]);
    const summary = generateDeliverableSummaryText({
      company: makeCompany(),
      year: 2026,
      mesNombre: 'Noviembre',
      issuanceCity: 'Monterrey, N.L.',
      issuanceDate: '26 de noviembre de 2026',
      firmName: 'Despacho Prueba S.C.',
      auditorName: 'C.P.C. Auditor',
      auditorCedula: '123456',
      legalRepName: 'Rep Legal',
      legalRepTitle: 'Representante Legal',
      reportsData: reports,
      fiscalData: null,
      formatVerticalPct: (amount, base) => (base ? `${((amount / base) * 100).toFixed(1)}%` : '0.0%')
    });

    expect(summary).toContain('RESULTADO DEL MES (Noviembre)');
    expect(summary).toContain('UTILIDAD NETA DEL MES:');
    expect(summary).toContain('$35,000.00');
    expect(summary).toContain('ACUMULADO DEL EJERCICIO (YTD)');
    expect(summary).toContain('UTILIDAD NETA ACUMULADA (YTD):');
    expect(summary).toContain('$310,000.00');
    expect(summary).not.toContain('UTILIDAD NETA DEL PERIODO:');
  });

  test('3. computeCxcCxpAmarreSummary filtra por satGroupCode y netea contra-cuentas', () => {
    const trialBalance: AccountWithBalance[] = [
      makeAccount({
        id: 'cxc1',
        code: '105-01-001',
        satGroupCode: '105.01',
        nature: 'DEUDORA',
        finalBalance: 100_000
      }),
      makeAccount({
        id: 'cxc_sat',
        code: '119-01-001',
        satGroupCode: '105.02',
        nature: 'DEUDORA',
        finalBalance: 20_000
      }),
      makeAccount({
        id: 'cxc_contra',
        code: '105-99-001',
        satGroupCode: '105.99',
        nature: 'ACREEDORA',
        finalBalance: 5_000
      }),
      makeAccount({
        id: 'cxp1',
        code: '201-01-001',
        satGroupCode: '201.01',
        type: 'PASIVO',
        nature: 'ACREEDORA',
        finalBalance: 80_000
      }),
      makeAccount({
        id: 'cxp_contra',
        code: '209-01-001',
        satGroupCode: '201.02',
        type: 'PASIVO',
        nature: 'DEUDORA',
        finalBalance: 10_000
      })
    ];

    const cxc = computeCxcCxpAmarreSummary('CXC', 115_000, trialBalance);
    expect(cxc.accountCount).toBe(3);
    expect(cxc.saldoBalanza).toBe(115_000);
    expect(cxc.diferencia).toBe(0);
    expect(cxc.isCuadrado).toBe(true);

    const cxp = computeCxcCxpAmarreSummary('CXP', 70_000, trialBalance);
    expect(cxp.accountCount).toBe(2);
    expect(cxp.saldoBalanza).toBe(70_000);
    expect(cxp.diferencia).toBe(0);
    expect(cxp.isCuadrado).toBe(true);
  });
});

describe('Ronda 20 - Ola 4: Seguridad Multi-RFC y Enmascaramiento SQLite', () => {
  const SUFFIX = crypto.randomUUID().slice(0, 8);
  const OWNER_ID = `usr_owner_${SUFFIX}`;
  const AUX_ID = `usr_aux_${SUFFIX}`;
  const CLIENT_ID = `usr_cli_${SUFFIX}`;
  const SUPPORT_ID = `usr_sup_${SUFFIX}`;
  const WS_ID = `ws_${OWNER_ID.slice(0, 8)}`;
  const COMP_ID = `comp_sec_${SUFFIX}`;
  const CREATED_COMP_IDS: string[] = [COMP_ID];

  const OWNER_HEADERS = { 'X-User-Id': OWNER_ID, 'X-User-Email': `owner_${SUFFIX}@despacho.mx` };
  const AUX_HEADERS = { 'X-User-Id': AUX_ID, 'X-User-Email': `aux_${SUFFIX}@despacho.mx` };
  const CLIENT_HEADERS = { 'X-User-Id': CLIENT_ID, 'X-User-Email': `cliente_${SUFFIX}@empresa.mx` };
  const SUPPORT_HEADERS = { 'X-User-Id': SUPPORT_ID, 'X-User-Email': `soporte_${SUFFIX}@librepaq.mx` };

  beforeAll(() => {
    initDatabase();
    ensureDespachoRbacTables(db);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO companies (id, name, rfc, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at, user_id)
      VALUES (?, ?, ?, '601', '64000', 'XXX-XX-XXX', 2026, 11, ?, ?)
    `).run(COMP_ID, `Empresa Sec ${SUFFIX}`, `SEC${SUFFIX.slice(0, 3).toUpperCase()}0101AA1`, now, OWNER_ID);

    db.prepare(`
      INSERT INTO admin_user_overrides (user_id, status, platform_role, updated_at, updated_by)
      VALUES (?, 'ACTIVO', 'SUPPORT_READONLY', ?, 'test')
    `).run(SUPPORT_ID, now);

    const mAux = `mem_aux_${SUFFIX}`;
    const mCli = `mem_cli_${SUFFIX}`;
    db.prepare(`
      INSERT INTO workspace_members (id, workspace_id, user_id, email, role, access_scope, status, invited_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'AUXILIAR', 'ALL_COMPANIES', 'ACTIVO', ?, ?, ?),
             (?, ?, ?, ?, 'CLIENTE_LECTURA', 'RESTRICTED', 'ACTIVO', ?, ?, ?)
    `).run(
      mAux, WS_ID, AUX_ID, AUX_HEADERS['X-User-Email'], OWNER_ID, now, now,
      mCli, WS_ID, CLIENT_ID, CLIENT_HEADERS['X-User-Email'], OWNER_ID, now, now
    );

    db.prepare(`
      INSERT INTO company_member_access (id, company_id, member_id, user_id, role_override, created_at)
      VALUES (?, ?, ?, ?, NULL, ?)
    `).run(`cma_${SUFFIX}`, COMP_ID, mCli, CLIENT_ID, now);

    db.prepare(`
      INSERT INTO company_audit_logs (id, company_id, actor_user_id, actor_email, action, entity_type, entity_id, metadata_json, created_at)
      VALUES (?, ?, ?, ?, 'CREATE_POLIZA', 'POLIZA', 'pol_1', ?, ?)
    `).run(
      `aud_${SUFFIX}`,
      COMP_ID,
      OWNER_ID,
      'contador.secreto@despacho.mx',
      JSON.stringify({ invitedEmail: 'socio.privado@despacho.mx', note: 'Revisado por aux@despacho.mx' }),
      now
    );
  });

  afterAll(() => {
    for (const cid of CREATED_COMP_IDS) {
      db.prepare('DELETE FROM company_audit_logs WHERE company_id = ?').run(cid);
      db.prepare('DELETE FROM company_member_access WHERE company_id = ?').run(cid);
      db.prepare('DELETE FROM companies WHERE id = ?').run(cid);
    }
    db.prepare('DELETE FROM workspace_members WHERE workspace_id = ?').run(WS_ID);
    db.prepare('DELETE FROM admin_user_overrides WHERE user_id = ?').run(SUPPORT_ID);
  });

  test('4. GET /sat/fiel exige minRole AUXILIAR (bloquea CLIENTE_LECTURA, permite AUXILIAR)', async () => {
    const cliRes = await satRoutes.request(`/sat/fiel?companyId=${COMP_ID}`, {
      headers: CLIENT_HEADERS
    });
    expect(cliRes.status).toBe(403);

    const auxRes = await satRoutes.request(`/sat/fiel?companyId=${COMP_ID}`, {
      headers: AUX_HEADERS
    });
    expect(auxRes.status).toBe(200);
  });

  test('5. POST /companies y POST /companies/restore (empresa nueva) bloquean SUPPORT_READONLY y CLIENTE_LECTURA', async () => {
    const createPayload = {
      name: 'Nueva Empresa Test',
      rfc: 'NET200101BB2',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '64000'
    };

    const supCreate = await companiesRoutes.request('/companies', {
      method: 'POST',
      headers: { ...SUPPORT_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(createPayload)
    });
    expect(supCreate.status).toBe(403);

    const cliCreate = await companiesRoutes.request('/companies', {
      method: 'POST',
      headers: { ...CLIENT_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(createPayload)
    });
    expect(cliCreate.status).toBe(403);

    const restoreBundle = {
      version: 1,
      exportedAt: new Date().toISOString(),
      company: {
        id: `comp_rest_${SUFFIX}`,
        name: 'Restaurada Nueva',
        rfc: 'REN200101CC3',
        regimenFiscal: '601 - General de Ley Personas Morales',
        codigoPostal: '64000',
        maskFormat: 'XXX-XX-XXX',
        currentYear: 2026,
        currentPeriod: 11,
        createdAt: new Date().toISOString()
      },
      accounts: [],
      polizas: [],
      cfdis: []
    };

    const supRestore = await companiesRoutes.request('/companies/restore', {
      method: 'POST',
      headers: { ...SUPPORT_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(restoreBundle)
    });
    expect(supRestore.status).toBe(403);

    const cliRestore = await companiesRoutes.request('/companies/restore', {
      method: 'POST',
      headers: { ...CLIENT_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(restoreBundle)
    });
    expect(cliRestore.status).toBe(403);
  });

  test('6. GET /companies/:companyId/audit-logs enmascara actorEmail y correos en metadata para CLIENTE_LECTURA', async () => {
    const cliRes = await workspaceMembersRoutes.request(`/companies/${COMP_ID}/audit-logs`, {
      headers: CLIENT_HEADERS
    });
    expect(cliRes.status).toBe(200);
    const cliLogs = (await cliRes.json()) as Array<{
      actorEmail: string;
      metadata: { invitedEmail?: string; note?: string };
    }>;
    expect(cliLogs.length).toBeGreaterThan(0);
    const cliFirst = cliLogs[0]!;
    expect(cliFirst.actorEmail).not.toContain('contador.secreto');
    expect(cliFirst.actorEmail).toContain('***@d***.mx');
    expect(cliFirst.metadata.invitedEmail).not.toContain('socio.privado');
    expect(cliFirst.metadata.invitedEmail).toContain('***@d***.mx');
    expect(cliFirst.metadata.note).not.toContain('aux@despacho.mx');
    expect(cliFirst.metadata.note).toContain('a***@d***.mx');

    const ownerRes = await workspaceMembersRoutes.request(`/companies/${COMP_ID}/audit-logs`, {
      headers: OWNER_HEADERS
    });
    expect(ownerRes.status).toBe(200);
    const ownerLogs = (await ownerRes.json()) as Array<{
      actorEmail: string;
      metadata: { invitedEmail?: string; note?: string };
    }>;
    const ownerFirst = ownerLogs[0]!;
    expect(ownerFirst.actorEmail).toBe('contador.secreto@despacho.mx');
    expect(ownerFirst.metadata.invitedEmail).toBe('socio.privado@despacho.mx');
  });
});

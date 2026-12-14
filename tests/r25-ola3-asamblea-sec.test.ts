import { readPolizaComponent } from './polizas-codigo';
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { db, initDatabase } from '../src/server/db';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import {
  acceptPendingInvitesRepo,
  ensureDespachoRbacTables,
  inviteWorkspaceMemberRepo,
  revokeWorkspaceMemberRepo
} from '../src/server/repositories/workspace-members.repo';
import { workspaceMembersRoutes } from '../src/server/routes/workspace-members.routes';
import { BASE_ACCOUNTS_PASIVO_CAPITAL } from '../src/shared/catalogs/base-accounts-pasivo-capital.seed';
import { getSeedAccountsForPreset } from '../src/shared/catalogs/base-accounts.seed';
import { analyzeAsambleaTraspaso } from '../src/shared/engine/asamblea-traspaso.engine';
import { buildYearCloseMovements } from '../src/shared/engine/year-close.engine';
import { toCents, validateAccountHierarchy } from '../src/shared/engine/invariants-and-math';
import { supabase } from '../src/lib/supabase';
import { supabaseBank } from '../src/lib/supabase/supabase-bank';
import { supabaseCompaniesAndAccounts } from '../src/lib/supabase/supabase-companies-accounts';
import { buildPolizaMovementInsertRows } from '../src/lib/supabase/supabase-polizas-mappers';
import type { Account, AccountWithBalance } from '../src/shared/types';

const ROOT = join(import.meta.dir, '..');

function makeCatalogWithBalances(overrides: Record<string, number> = {}): AccountWithBalance[] {
  return getSeedAccountsForPreset('SAT_STANDARD').map((a) => ({
    ...a,
    id: `acc_${a.code}`,
    companyId: 'comp_r25',
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: overrides[a.code] ?? 0
  }));
}

describe('Ronda 25 Ola 3 — Asamblea LGSM, Cierre 305.02, Paridad Bancos/Pólizas y Seguridad RBAC', () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  afterEach(() => {
    while (spies.length > 0) {
      spies.pop()?.mockRestore();
    }
  });

  test('1. Catálogo semilla incluye 305-02-001 (DEUDORA) y 303-01-001 (ACREEDORA) con jerarquía válida y buildYearCloseMovements rutea pérdida a 305-02-001', () => {
    const acc30502 = BASE_ACCOUNTS_PASIVO_CAPITAL.find((a) => a.code === '305-02-001');
    const acc30301 = BASE_ACCOUNTS_PASIVO_CAPITAL.find((a) => a.code === '303-01-001');
    expect(acc30502).toBeDefined();
    expect(acc30502?.satGroupCode).toBe('305.02');
    expect(acc30502?.nature).toBe('DEUDORA');
    expect(acc30502?.isAffectable).toBe(true);

    expect(acc30301).toBeDefined();
    expect(acc30301?.satGroupCode).toBe('303.01');
    expect(acc30301?.nature).toBe('ACREEDORA');
    expect(acc30301?.isAffectable).toBe(true);

    for (const preset of ['SAT_STANDARD', 'RESICO_SIMPLIFIED', 'CUSTOM'] as const) {
      const seed: Account[] = getSeedAccountsForPreset(preset).map((a, idx) => ({
        ...a,
        id: `acc_${preset}_${idx}`,
        companyId: 'comp_r25'
      }));
      for (const acc of seed) {
        expect(validateAccountHierarchy(seed, acc.parentCode, acc.code).level).toBe(acc.level);
      }
    }

    // Pérdida neta (Ingresos 40k, Gastos 95k => -55k) debe cerrar contra 305-02-001
    const tbLoss = makeCatalogWithBalances({
      '401-01-001': 40_000,
      '601-01-001': 95_000
    });
    const lossClose = buildYearCloseMovements(tbLoss, 2025, 'finalBalance');
    expect(lossClose.utilidadTraspasada).toBe(-55_000);
    const lossTarget = lossClose.movements.find((m) => m.accountCode === '305-02-001');
    expect(lossTarget).toBeDefined();
    expect(lossTarget?.cargo).toBe(55_000);
    expect(lossTarget?.abono).toBe(0);
    expect(lossClose.movements.some((m) => m.accountCode === '305-01-001')).toBe(false);

    // Fallback a 305-01-001 si no existe 305-02-001 ni satGroupCode 305.02
    const tbNo30502 = tbLoss.filter((a) => a.code !== '305-02-001');
    const fallbackClose = buildYearCloseMovements(tbNo30502, 2025, 'finalBalance');
    const fbTarget = fallbackClose.movements.find((m) => m.accountCode === '305-01-001');
    expect(fbTarget?.cargo).toBe(55_000);

    // Utilidad neta sigue cerrando contra 305-01-001
    const tbProfit = makeCatalogWithBalances({
      '401-01-001': 120_000,
      '601-01-001': 45_000
    });
    const profitClose = buildYearCloseMovements(tbProfit, 2025, 'finalBalance');
    expect(profitClose.utilidadTraspasada).toBe(75_000);
    expect(profitClose.movements.find((m) => m.accountCode === '305-01-001')?.abono).toBe(75_000);
  });

  test('2. Asamblea LGSM: ventana Ene-Abr (1..4), Reserva Legal 5% Art. 20 LGSM en centavos exactos y soporte pérdida 305-02-001', () => {
    const accountsUtil = makeCatalogWithBalances({ '305-01-001': 100.3 });

    for (const p of [1, 2, 3, 4]) {
      const res = analyzeAsambleaTraspaso({
        companyId: 'comp_r25',
        ejercicio: 2026,
        periodo: p,
        accounts: accountsUtil,
        polizasInYear: [],
        applyReservaLegal5Pct: true
      });
      expect(res.isAsambleaWindow).toBe(true);
      expect(res.canGenerate).toBe(true);
      expect(res.direction).toBe('UTILIDAD');
      expect(res.applyReservaLegal5Pct).toBe(true);
      expect(res.suggestedDraft?.periodo).toBe(p);
      expect(res.suggestedDraft?.fecha).toBe(`2026-0${p}-01`);

      // 100.30 -> 10030 cents * 0.05 = 501.5 -> Math.round = 502 cents ($5.02), acumulados = 9528 cents ($95.28)
      expect(res.reservaLegalAmount).toBe(5.02);
      expect(res.acumuladosAmount).toBe(95.28);

      const movs = res.suggestedDraft?.movements ?? [];
      expect(movs).toHaveLength(3);
      expect(movs.find((m) => m.accountCode === '305-01-001')?.cargo).toBe(100.3);
      expect(movs.find((m) => m.accountCode === '301-02-001')?.abono).toBe(95.28);
      expect(movs.find((m) => m.accountCode === '303-01-001')?.abono).toBe(5.02);

      const sumCargoCents = movs.reduce((s, m) => s + toCents(m.cargo), 0);
      const sumAbonoCents = movs.reduce((s, m) => s + toCents(m.abono), 0);
      expect(sumCargoCents).toBe(sumAbonoCents);
      expect(sumCargoCents).toBe(10030);
    }

    // Periodo 5..13 fuera de ventana legal
    const mayRes = analyzeAsambleaTraspaso({
      companyId: 'comp_r25',
      ejercicio: 2026,
      periodo: 5,
      accounts: accountsUtil,
      polizasInYear: []
    });
    expect(mayRes.isAsambleaWindow).toBe(false);
    expect(mayRes.canGenerate).toBe(false);

    // Pérdida en 305-02-001 (saldo deudor 25,000) ignora 5% de reserva legal
    const accountsLoss = makeCatalogWithBalances({ '305-02-001': 25_000 });
    const lossRes = analyzeAsambleaTraspaso({
      companyId: 'comp_r25',
      ejercicio: 2026,
      periodo: 4,
      accounts: accountsLoss,
      polizasInYear: [],
      applyReservaLegal5Pct: true
    });
    expect(lossRes.sourceAccount?.code).toBe('305-02-001');
    expect(lossRes.direction).toBe('PERDIDA');
    expect(lossRes.applyReservaLegal5Pct).toBe(false);
    expect(lossRes.canGenerate).toBe(true);
    expect(lossRes.suggestedDraft?.movements).toHaveLength(2);
    expect(lossRes.suggestedDraft?.movements.find((m) => m.accountCode === '305-02-001')?.abono).toBe(25_000);
    expect(lossRes.suggestedDraft?.movements.find((m) => m.accountCode === '301-02-001')?.cargo).toBe(25_000);

    const modalSrc = readPolizaComponent(join(ROOT, 'src/views/polizas/AsambleaTraspasoModal.tsx').replaceAll('\\','/'));
    expect(modalSrc).toContain('Separar 5% a Reserva Legal (Art. 20 LGSM → 303-01-001)');
    expect(modalSrc).toContain('currentPeriod >= 1 && currentPeriod <= 4 ? currentPeriod : 1');
    expect(modalSrc).toContain('analysis.isAsambleaWindow');
  });

  test('3. Paridad Cloud: autoMatchBankReconciliation verifica periodo real de póliza (Mes 13 != Mes 12) y mapper prioriza catálogo', async () => {
    // 3a. buildPolizaMovementInsertRows prioriza cached?.code / cached?.name
    const accMap = new Map<string, { code: string; name: string }>([
      ['acc_1', { code: '601-01-001', name: 'Sueldos y Salarios Oficial' }]
    ]);
    const rows = buildPolizaMovementInsertRows(
      'pol_1',
      [
        {
          accountId: 'acc_1',
          accountCode: '999-99-999',
          accountName: 'Nombre Cliente Obsoleto',
          cargo: 1500,
          abono: 0
        },
        {
          accountId: 'acc_missing',
          accountCode: '102-01-001',
          accountName: 'Banco Fallback',
          cargo: 0,
          abono: 1500
        }
      ],
      accMap,
      'Concepto base'
    );
    expect(rows[0]?.account_code).toBe('601-01-001');
    expect(rows[0]?.account_name).toBe('Sueldos y Salarios Oficial');
    expect(rows[1]?.account_code).toBe('102-01-001');
    expect(rows[1]?.account_name).toBe('Banco Fallback');

    // 3b. autoMatchBankReconciliation usa polizas.periodo (evita confundir Mes 13 con Mes 12)
    const sbClient = supabase;
    if (!sbClient) return;
    const runMatchTest = async (lockedPeriodsList: Array<{ ejercicio: number; periodo: number }>) => {
      const updatedLineIds: string[] = [];
      spies.push(
        spyOn(supabaseCompaniesAndAccounts, 'getCompanies').mockResolvedValue([
          { id: 'comp_1', name: 'Test', rfc: 'EMP010101AAA', regimenFiscal: '601', currentYear: 2025, currentPeriod: 12, createdAt: '' } as never
        ]),
        spyOn(supabaseBank, 'getBankReconciliation').mockResolvedValue({
          account: {
            id: 'acc_bank', companyId: 'comp_1', code: '102-01-001', name: 'Bancos', parentCode: '102-00-000',
            type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.01',
            currency: 'MXN', initialBalance: 0, initialBalanceComputed: 0, periodCharges: 0, periodCredits: 0, finalBalance: 0
          },
          ejercicio: 2025,
          periodo: 12,
          statementLines: [
            {
              id: 'line_12', companyId: 'comp_1', accountId: 'acc_bank', fecha: '2025-12-31',
              ejercicio: 2025, periodo: 12, referencia: 'REF-13', descripcion: 'Ajuste cierre',
              cargoBanco: 0, abonoBanco: 1000, matchedMovementId: null, matchedPolizaFolio: null
            }
          ],
          bookMovements: [
            {
              movementId: 'mov_p13', polizaId: 'pol_p13', polizaFolio: 'DIARIO #9',
              fecha: '2025-12-31', referencia: 'REF-13', concepto: 'Ajuste cierre',
              cargoContable: 1000, abonoContable: 0, isMatched: false
            }
          ],
          summary: {
            saldoInicialLibros: 0, saldoFinalLibros: 0, totalDepositosBanco: 1000, totalRetirosBanco: 0,
            movimientosConciliados: 0, movimientosPendientesBanco: 1, movimientosPendientesLibros: 1, saldoBancoCierre: null
          }
        }),
        spyOn(sbClient, 'from').mockImplementation(((table: string) => {
          const filters: Record<string, unknown> = {};
          let op: 'select' | 'update' = 'select';
          const builder: Record<string, unknown> = {
            select: () => builder,
            update: () => { op = 'update'; return builder; },
            eq: (k: string, v: unknown) => { filters[k] = v; return builder; },
            in: () => builder,
            not: () => builder,
            is: () => builder,
            order: () => builder,
            range: async () => ({ data: [], error: null }),
            maybeSingle: async () => {
              if (table === 'period_locks') {
                const isLocked = lockedPeriodsList.some(
                  (lp) => lp.ejercicio === Number(filters.ejercicio) && lp.periodo === Number(filters.periodo)
                );
                return { data: { is_locked: isLocked }, error: null };
              }
              return { data: null, error: null };
            },
            then: (res: (v: unknown) => void) => {
              if (table === 'period_locks') {
                return res({
                  data: lockedPeriodsList.map((lp) => ({ ...lp, is_locked: true })),
                  error: null
                });
              }
              if (table === 'polizas') {
                return res({
                  data: [{ id: 'pol_p13', ejercicio: 2025, periodo: 13 }],
                  error: null
                });
              }
              if (table === 'bank_statement_lines' && op === 'update') {
                updatedLineIds.push(String(filters.id));
                return res({ data: [{ id: String(filters.id) }], error: null });
              }
              return res({ data: [], error: null });
            }
          };
          return builder as never;
        }) as never)
      );
      const out = await supabaseBank.autoMatchBankReconciliation('comp_1', 'acc_bank', 2025, 12);
      while (spies.length > 0) spies.pop()?.mockRestore();
      return { matchedCount: out.matchedCount, updatedLineIds };
    };

    // Mes 13 cerrado, Mes 12 abierto: mov_p13 NO debe emparejarse aunque su fecha sea 2025-12-31
    const whenP13Locked = await runMatchTest([{ ejercicio: 2025, periodo: 13 }]);
    expect(whenP13Locked.matchedCount).toBe(0);
    expect(whenP13Locked.updatedLineIds).toEqual([]);

    // Mes 13 abierto, Mes 11 cerrado: mov_p13 sí puede emparejarse con line_12
    const whenP13Open = await runMatchTest([{ ejercicio: 2025, periodo: 11 }]);
    expect(whenP13Open.matchedCount).toBe(1);
    expect(whenP13Open.updatedLineIds).toEqual(['line_12']);
  });

  describe('4. Seguridad RBAC LIST_MEMBERS (Hono + Edge) y confirmación de correo en ACCEPT_PENDING_INVITES', () => {
    const testApp = new Hono().basePath('/api');
    testApp.route('/', workspaceMembersRoutes);

    const ownerId = 'owner_r25_sec';
    const wsId = `ws_${ownerId.slice(0, 8)}`;
    const createdCompanyIds: string[] = [];

    beforeAll(() => {
      initDatabase();
      ensureDespachoRbacTables(db);
    });

    afterAll(() => {
      db.prepare('DELETE FROM workspace_members WHERE workspace_id = ?').run(wsId);
      for (const cid of createdCompanyIds) {
        deleteCompanyRecord(cid, ownerId);
        deleteCompanyRecord(cid);
      }
    });

    test('4a. Hono GET /workspaces/:wsId/members filtra filas y companyAccess para no-SOCIO', async () => {
      const c1 = createCompanyRecord({
        name: 'Cliente Uno R25', rfc: 'CUR250101AA1', regimenFiscal: '601', codigoPostal: '06000', userId: ownerId
      });
      const c2 = createCompanyRecord({
        name: 'Cliente Dos R25', rfc: 'CDR250101BB2', regimenFiscal: '601', codigoPostal: '06000', userId: ownerId
      });
      createdCompanyIds.push(c1.id, c2.id);

      inviteWorkspaceMemberRepo({
        workspaceId: wsId, email: 'socio2@r25.mx', role: 'SOCIO', invitedBy: 'owner@r25.mx'
      });
      acceptPendingInvitesRepo('usr_socio2', 'socio2@r25.mx');

      inviteWorkspaceMemberRepo({
        workspaceId: wsId, email: 'contador@r25.mx', role: 'CONTADOR', invitedBy: 'owner@r25.mx', companyIds: [c1.id]
      });
      acceptPendingInvitesRepo('usr_cont', 'contador@r25.mx');

      const auxMem = inviteWorkspaceMemberRepo({
        workspaceId: wsId, email: 'auxiliar@r25.mx', role: 'AUXILIAR', invitedBy: 'owner@r25.mx', companyIds: [c2.id]
      });
      acceptPendingInvitesRepo('usr_aux', 'auxiliar@r25.mx');

      inviteWorkspaceMemberRepo({
        workspaceId: wsId, email: 'cliente@r25.mx', role: 'CLIENTE_LECTURA', invitedBy: 'owner@r25.mx', companyIds: [c2.id]
      });
      acceptPendingInvitesRepo('usr_cli', 'cliente@r25.mx');

      // SOCIO / Owner ve los 4 miembros
      const ownerRes = await testApp.request(`/api/workspaces/${wsId}/members`, {
        headers: { 'X-User-Id': ownerId, 'X-User-Email': 'owner@r25.mx' }
      });
      expect(ownerRes.status).toBe(200);
      expect((await ownerRes.json()) as unknown[]).toHaveLength(4);

      const socioRes = await testApp.request(`/api/workspaces/${wsId}/members`, {
        headers: { 'X-User-Id': 'usr_socio2', 'X-User-Email': 'socio2@r25.mx' }
      });
      expect(socioRes.status).toBe(200);
      expect((await socioRes.json()) as unknown[]).toHaveLength(4);

      // SUPERADMIN ve los 4 miembros
      const superRes = await testApp.request(`/api/workspaces/${wsId}/members`, {
        headers: { 'X-User-Id': 'usr_owner_hlopez', 'X-User-Email': 'hlopezb@gmail.com' }
      });
      expect(superRes.status).toBe(200);
      expect((await superRes.json()) as unknown[]).toHaveLength(4);

      // CONTADOR ve SOLO su propia fila y su companyAccess (c1.id), sin correos de terceros ni c2.id
      const contRes = await testApp.request(`/api/workspaces/${wsId}/members`, {
        headers: { 'X-User-Id': 'usr_cont', 'X-User-Email': 'contador@r25.mx' }
      });
      expect(contRes.status).toBe(200);
      const contBody = (await contRes.json()) as Array<{ email: string; companyAccess?: Array<{ companyId: string }> }>;
      expect(contBody).toHaveLength(1);
      expect(contBody[0]?.email).toBe('contador@r25.mx');
      expect(contBody[0]?.companyAccess?.map((a) => a.companyId)).toEqual([c1.id]);

      // AUXILIAR ve SOLO su propia fila
      const auxRes = await testApp.request(`/api/workspaces/${wsId}/members`, {
        headers: { 'X-User-Id': 'usr_aux', 'X-User-Email': 'auxiliar@r25.mx' }
      });
      expect(auxRes.status).toBe(200);
      const auxBody = (await auxRes.json()) as Array<{ email: string; companyAccess?: Array<{ companyId: string }> }>;
      expect(auxBody).toHaveLength(1);
      expect(auxBody[0]?.email).toBe('auxiliar@r25.mx');
      expect(auxBody[0]?.companyAccess?.map((a) => a.companyId)).toEqual([c2.id]);

      // CLIENTE_LECTURA ve SOLO su propia fila
      const cliRes = await testApp.request(`/api/workspaces/${wsId}/members`, {
        headers: { 'X-User-Id': 'usr_cli', 'X-User-Email': 'cliente@r25.mx' }
      });
      expect(cliRes.status).toBe(200);
      const cliBody = (await cliRes.json()) as Array<{ email: string; companyAccess?: Array<{ companyId: string }> }>;
      expect(cliBody).toHaveLength(1);
      expect(cliBody[0]?.email).toBe('cliente@r25.mx');
      expect(cliBody[0]?.companyAccess?.map((a) => a.companyId)).toEqual([c2.id]);

      // Externo / revocado recibe 403
      const outRes = await testApp.request(`/api/workspaces/${wsId}/members`, {
        headers: { 'X-User-Id': 'usr_outsider', 'X-User-Email': 'outsider@evil.mx' }
      });
      expect(outRes.status).toBe(403);

      revokeWorkspaceMemberRepo(wsId, auxMem.id);
      const revokedRes = await testApp.request(`/api/workspaces/${wsId}/members`, {
        headers: { 'X-User-Id': 'usr_aux', 'X-User-Email': 'auxiliar@r25.mx' }
      });
      expect(revokedRes.status).toBe(403);
    });

    test('4b. Edge Function workspace-invites exige email_confirmed_at en ACCEPT_PENDING_INVITES y filtra LIST_MEMBERS para no-SOCIO', () => {
      const auditSrc = readFileSync(join(ROOT, 'supabase/functions/workspace-invites/audit-handlers.ts'), 'utf8');
      const handlersSrc = readFileSync(join(ROOT, 'supabase/functions/workspace-invites/handlers.ts'), 'utf8');
      expect(auditSrc).toContain('Boolean(emailConfirmedAt)');
      expect(handlersSrc).toContain('isPrivilegedViewer');
      expect(handlersSrc).toContain('visibleMembers');
      expect(handlersSrc).not.toContain('if (!(await isWorkspaceMember(supabase, wsId, ctx)))');
    });
  });

  test('5. Todos los archivos src/ modificados cumplen <= 350 líneas y 0 : any en views/components', () => {
    const ownedSrcFiles = [
      'src/shared/catalogs/base-accounts-pasivo-capital.seed.ts',
      'src/shared/engine/bank-reconciliation.engine.ts',
      'src/shared/engine/year-close.engine.ts',
      'src/shared/engine/bank-poliza-plan.engine.ts',
      'src/shared/engine/asamblea-traspaso.engine.ts',
      'src/views/polizas/AsambleaTraspasoModal.tsx',
      'src/lib/supabase/supabase-bank.ts',
      'src/lib/supabase/supabase-polizas-mappers.ts',
      'src/server/routes/workspace-members.routes.ts'
    ];
    for (const rel of ownedSrcFiles) {
      const content = readFileSync(join(ROOT, rel), 'utf8');
      const lines = content.split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      if (rel.startsWith('src/views/') || rel.startsWith('src/components/')) {
        expect(/:\s*any\b/.test(content)).toBe(false);
      }
    }
  });
});

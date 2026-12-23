import './setup-test-db';
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import {
  createCompanyRecord,
  createFixedAssetRecord,
  createPolizaTransaction,
  db,
  deleteCompanyRecord,
  generateAutoPolizaFromCfdiId,
  getAccounts,
  initDatabase,
  insertParsedCfdiRecord,
  reclassifyAccountMovements,
  setPeriodLock
} from '../src/server/db';
import { ensureOptionalColumnMigrations } from '../src/server/db-migrations';
import { validatePolizaPayload } from '../src/server/validators';
import { addBankStatementLinesTransaction } from '../src/server/repositories/bank.repo';
import { executeManualBankMatchSqlite } from '../src/server/repositories/bank-reconciliation-helpers';
import { applyManyToOneMatchesRepo, ensureBankN1MatchesTable } from '../src/server/repositories/bank-n1.repo';
import { fiscalRoutes } from '../src/server/routes/fiscal.routes';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { supabase } from '../src/lib/supabase';
import { supabasePolizas } from '../src/lib/supabase/supabase-polizas';
import { supabasePolizasReclassify } from '../src/lib/supabase/supabase-polizas-reclassify';

const ROOT = join(import.meta.dir, '..');
const readText = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SQL_R27 = readText('supabase/migrations/20261205000001_ronda27_critical_integrity_and_security.sql');

function fnBody(sql: string, name: string): string {
  const start = sql.lastIndexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  expect(start).toBeGreaterThan(-1);
  const end = sql.indexOf('\n$$;', start);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end);
}

describe('Ronda 27 / Ola 1 — Integridad SQL, RPCs Atómicas y Paridad SQLite', () => {
  const createdCompanyIds: string[] = [];
  let rpcSpy: ReturnType<typeof spyOn> | null = null;
  let fromSpy: ReturnType<typeof spyOn> | null = null;

  initDatabase();
  ensureBankN1MatchesTable(db);

  afterEach(() => {
    rpcSpy?.mockRestore();
    rpcSpy = null;
    fromSpy?.mockRestore();
    fromSpy = null;
  });

  afterAll(() => {
    for (const id of createdCompanyIds) {
      try {
        deleteCompanyRecord(id, 'owner_r27');
        deleteCompanyRecord(id);
      } catch {
        // ignore cleanup errors
      }
    }
  });

  test('1. [CR-01 / AL-05 / AL-02 / AL-06 / AL-07 / Ola 2 DDL] Validación estructural de migración SQL', () => {
    const upsertBody = fnBody(SQL_R27, 'upsert_poliza_atomic');
    expect(upsertBody).toContain("SET search_path = ''");
    expect(upsertBody).toContain('SECURITY DEFINER');
    for (const [camel, snake] of [
      ['paymentMethodSat', 'payment_method_sat'],
      ['bankCodeOri', 'bank_code_ori'],
      ['accountOri', 'account_ori'],
      ['bankCodeDest', 'bank_code_dest'],
      ['accountDest', 'account_dest'],
      ['beneficiaryName', 'beneficiary_name'],
      ['beneficiaryRfc', 'beneficiary_rfc'],
      ['chequeNum', 'cheque_num'],
      ['businessSegmentId', 'business_segment_id']
    ]) {
      expect(upsertBody).not.toContain(`nullif(m ->> '${camel}', m ->> '${snake}')`);
      expect(upsertBody).toContain(`nullif(trim(coalesce(m ->> '${camel}', m ->> '${snake}', '')), '')`);
    }

    const nmBody = fnBody(SQL_R27, 'apply_bank_nm_matches_atomic');
    expect(nmBody).toContain("SET search_path = ''");
    expect(nmBody).toContain('ORDER BY id\n      FOR UPDATE');
    expect(nmBody).toContain('ORDER BY pm.id\n      FOR UPDATE OF pm');
    expect(nmBody).toContain('bsl.matched_movement_id = v_mov.id');
    expect(nmBody).toContain('ALREADY_MATCHED');

    const lockBody = fnBody(SQL_R27, 'enforce_period_lock');
    expect(lockBody).toContain("SET search_path = ''");
    expect(lockBody).toContain("current_setting('app.allow_sat_status_sync', true) = 'on'");
    expect(lockBody).toContain("ARRAY['status_sat', 'validacion_efos', 'es_cancelable', 'estatus_cancelacion']");
    expect(lockBody).toContain('OLD.matched_movement_id IS NOT NULL');
    expect(lockBody).toContain('coalesce(NEW.meses_depreciados_previos, 0) > 0');
    expect(lockBody).toContain('SELECT c.current_year, c.current_period');

    const satSyncBody = fnBody(SQL_R27, 'sync_cfdi_sat_external_status');
    expect(satSyncBody).toContain("SET search_path = ''");
    expect(satSyncBody).toContain('SECURITY DEFINER');
    expect(satSyncBody).toContain("v_role <> 'service_role'");
    expect(satSyncBody).toContain("set_config('app.allow_sat_status_sync', 'on', true)");
    expect(SQL_R27).toContain(
      'REVOKE ALL ON FUNCTION public.sync_cfdi_sat_external_status(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;'
    );
    expect(SQL_R27).toContain(
      'GRANT EXECUTE ON FUNCTION public.sync_cfdi_sat_external_status(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;'
    );

    const delBody = fnBody(SQL_R27, 'delete_poliza_atomic');
    expect(delBody).toContain("SET search_path = ''");
    expect(delBody).toContain("public.has_company_role(p_company_id, 'AUXILIAR')");
    expect(delBody).toContain('v_comp_line_ids');
    expect(delBody).toContain('v_comp_mov_ids');
    expect(delBody).toContain('ORDER BY bsl.id\n      FOR UPDATE');
    expect(delBody).toContain('ORDER BY p.id\n      FOR UPDATE');
    expect(delBody).toContain('public.is_period_locked(p_company_id, v_lock_rec.ejercicio, v_lock_rec.periodo)');

    const recBody = fnBody(SQL_R27, 'reclassify_account_movements_atomic');
    expect(recBody).toContain("SET search_path = ''");
    expect(recBody).toContain("public.has_company_role(p_company_id, 'CONTADOR')");
    expect(recBody).toContain('ORDER BY pm.id\n    FOR UPDATE OF pm');
    expect(recBody).toContain('ORDER BY bsl.id\n      FOR UPDATE');
    expect(recBody).toContain('ORDER BY p.id\n      FOR UPDATE');

    expect(SQL_R27).toContain('ADD COLUMN IF NOT EXISTS art5_iva_classification text');
    expect(SQL_R27).toContain('ADD COLUMN IF NOT EXISTS iva_retenido_enterado_mes_anterior numeric NOT NULL DEFAULT 0');
    expect(SQL_R27).toContain('ADD COLUMN IF NOT EXISTS override_iva_retenido_enterado boolean NOT NULL DEFAULT false');
  });

  test('2. [AL-07 Supabase] deletePoliza y reclassifyAccountMovements usan RPCs atómicas con fallback isMissingPolizaRpc', async () => {
    if (!supabase) return;

    // 2a. deletePoliza usa delete_poliza_atomic cuando está disponible
    fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        in: () => b,
        order: () => b,
        range: async () => ({ data: [], error: null }),
        delete: () => b,
        update: () => b,
        maybeSingle: async () =>
          table === 'polizas'
            ? { data: { company_id: 'comp_rpc', ejercicio: 2026, periodo: 5 }, error: null }
            : { data: null, error: null },
        then: (res: (v: unknown) => void) => res({ data: [], error: null })
      };
      return b as never;
    });
    rpcSpy = spyOn(supabase, 'rpc').mockResolvedValueOnce({
      data: { deleted: true },
      error: null
    } as never);

    const delOk = await supabasePolizas.deletePoliza('pol_rpc_1', { skipAssetRevert: true });
    expect(delOk).toEqual({ deleted: true });
    expect(rpcSpy).toHaveBeenCalledWith('delete_poliza_atomic', {
      p_company_id: 'comp_rpc',
      p_poliza_id: 'pol_rpc_1'
    });

    // 2b. Error distinto de missing RPC se propaga sin caer al fallback
    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0001', message: 'PERIOD_LOCKED: Periodo cerrado' }
    } as never);
    await expect(supabasePolizas.deletePoliza('pol_rpc_1', { skipAssetRevert: true })).rejects.toThrow('PERIOD_LOCKED');

    // 2c. Fallback cuando delete_poliza_atomic no existe (PGRST202)
    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.delete_poliza_atomic' }
    } as never);
    const delFallback = await supabasePolizas.deletePoliza('pol_rpc_1', { skipAssetRevert: true });
    expect(delFallback).toEqual({ deleted: true });

    // 2d. reclassifyAccountMovements usa reclassify_account_movements_atomic y maneja fallback PGRST202
    rpcSpy.mockResolvedValueOnce({
      data: { updatedMovementsCount: 4, affectedPolizasCount: 2 },
      error: null
    } as never);
    const recOk = await supabasePolizasReclassify.reclassifyAccountMovements({
      companyId: 'comp_rpc',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      ejercicio: 2026,
      periodFrom: 1,
      periodTo: 6
    });
    expect(recOk).toEqual({ updatedMovementsCount: 4, affectedPolizasCount: 2 });
    expect(rpcSpy).toHaveBeenCalledWith('reclassify_account_movements_atomic', {
      p_company_id: 'comp_rpc',
      p_from_account_id: 'acc_a',
      p_to_account_id: 'acc_b',
      p_ejercicio: 2026,
      p_period_from: 1,
      p_period_to: 6
    });

    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0001', message: 'PERIOD_LOCKED: Línea bancaria cerrada' }
    } as never);
    await expect(
      supabasePolizasReclassify.reclassifyAccountMovements({
        companyId: 'comp_rpc',
        fromAccountId: 'acc_a',
        toAccountId: 'acc_b',
        ejercicio: 2026
      })
    ).rejects.toThrow('PERIOD_LOCKED');

    rpcSpy.mockResolvedValueOnce({
      data: null,
      error: { code: '42883', message: 'function public.reclassify_account_movements_atomic does not exist' }
    } as never);
    fromSpy.mockRestore();
    fromSpy = spyOn(supabase, 'from').mockImplementation((table: string) => {
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        in: () => b,
        gte: () => b,
        lte: () => b,
        order: () => b,
        range: async () => ({ data: [], error: null }),
        then: (res: (v: unknown) => void) =>
          res({
            data:
              table === 'accounts'
                ? [
                    { id: 'acc_a', code: '601-01-001', name: 'A', is_affectable: true },
                    { id: 'acc_b', code: '601-01-002', name: 'B', is_affectable: true }
                  ]
                : [],
            error: null
          })
      };
      return b as never;
    });
    const recFallback = await supabasePolizasReclassify.reclassifyAccountMovements({
      companyId: 'comp_rpc',
      fromAccountId: 'acc_a',
      toAccountId: 'acc_b',
      ejercicio: 2026
    });
    expect(recFallback).toEqual({ updatedMovementsCount: 0, affectedPolizasCount: 0 });
  });

  test('3. [CR-01 SQLite] generateAutoPolizaFromCfdiId persiste business_segment_id en la columna correcta', () => {
    const comp = createCompanyRecord({
      name: 'R27 Segmentos SA',
      rfc: 'RSE260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 5
    });
    createdCompanyIds.push(comp.id);

    const xml = buildCfdi40Xml({
      uuid: '27272727-1111-4111-8111-111111111111',
      fecha: '2026-05-10T10:00:00',
      tipoComprobante: 'I',
      serie: 'F',
      folio: '27',
      emisorRfc: 'PROV010101AA1',
      emisorNombre: 'Proveedor Segmento SA',
      receptorRfc: comp.rfc,
      receptorNombre: comp.name,
      conceptoPrincipal: 'Servicio consultoría',
      claveProdServ: '80101500',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 1000,
      descuento: 0,
      ivaTrasladado: 160,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1160,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'G03'
    });
    const cfdi = insertParsedCfdiRecord(comp, parseCfdiXmlString(xml));
    const pol = generateAutoPolizaFromCfdiId(cfdi.id, { counterAccountCode: '102-01-001', businessSegmentId: 'seg_norte_27' } as never);
    const movRows = db
      .query('SELECT payment_method_sat, business_segment_id FROM poliza_movements WHERE poliza_id = ?')
      .all(pol.id) as Array<{ payment_method_sat: string | null; business_segment_id: string | null }>;

    expect(movRows.length).toBeGreaterThanOrEqual(2);
    expect(movRows.every((r) => r.payment_method_sat === null)).toBe(true);
    expect(movRows.every((r) => r.business_segment_id === 'seg_norte_27')).toBe(true);
  });

  test('4. [DDL / Migrations / Validators / polizas-write] Columnas nuevas, índices parciales, reversedPolizaId y systemJobKey', () => {
    const polCols = (db.query('PRAGMA table_info(polizas)').all() as Array<{ name: string }>).map((c) => c.name);
    const cfdiCols = (db.query('PRAGMA table_info(cfdi_documents)').all() as Array<{ name: string }>).map((c) => c.name);
    const tpCols = (db.query('PRAGMA table_info(third_parties)').all() as Array<{ name: string }>).map((c) => c.name);
    const taxCols = (db.query('PRAGMA table_info(tax_parameters)').all() as Array<{ name: string }>).map((c) => c.name);

    expect(polCols).toContain('reversed_poliza_id');
    expect(polCols).toContain('system_job_key');
    expect(cfdiCols).toContain('art5_iva_classification');
    expect(tpCols).toContain('art5_iva_classification');
    expect(taxCols).toContain('iva_retenido_enterado_mes_anterior');
    expect(taxCols).toContain('override_iva_retenido_enterado');

    const idxNames = (
      db.query("SELECT name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string }>
    ).map((r) => r.name);
    expect(idxNames).toContain('uq_polizas_reversed_poliza');
    expect(idxNames).toContain('uq_polizas_system_job');
    expect(idxNames).toContain('uq_polizas_auto_company_cfdi');

    // Migración incremental sobre SQLite legado en memoria
    const legacyDb = new Database(':memory:');
    legacyDb.exec(`
      CREATE TABLE companies (id TEXT PRIMARY KEY);
      CREATE TABLE polizas (
        id TEXT PRIMARY KEY, company_id TEXT NOT NULL, tipo TEXT NOT NULL, folio INTEGER NOT NULL,
        fecha TEXT NOT NULL, ejercicio INTEGER NOT NULL, periodo INTEGER NOT NULL,
        concepto TEXT NOT NULL, cfdi_uuid TEXT, origin TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE cfdi_documents (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, uuid TEXT NOT NULL);
      CREATE TABLE third_parties (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, rfc TEXT NOT NULL);
      CREATE TABLE tax_parameters (company_id TEXT NOT NULL, ejercicio INTEGER NOT NULL, periodo INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (company_id, ejercicio, periodo));
      CREATE TABLE admin_user_overrides (user_id TEXT PRIMARY KEY);
    `);
    ensureOptionalColumnMigrations(legacyDb);
    const legPolCols = (legacyDb.query('PRAGMA table_info(polizas)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(legPolCols).toContain('reversed_poliza_id');
    expect(legPolCols).toContain('system_job_key');
    legacyDb.close();

    // validatePolizaPayload + createPolizaTransaction
    const comp = createCompanyRecord({
      name: 'R27 Pol Keys SA',
      rfc: 'RPK260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6,
      userId: 'owner_r27'
    });
    createdCompanyIds.push(comp.id);
    const accs = getAccounts(comp.id);
    const a1 = accs.find((a) => a.isAffectable)!;
    const a2 = accs.find((a) => a.isAffectable && a.id !== a1.id)!;

    const validated = validatePolizaPayload({
      companyId: comp.id,
      tipo: 'DIARIO',
      fecha: '2026-06-15',
      concepto: 'Reversa con keys',
      reversedPolizaId: 'pol_orig_1',
      systemJobKey: 'REV_JOB:2026-06',
      movements: [
        { accountId: a1.id, cargo: 100, abono: 0 },
        { accountId: a2.id, cargo: 0, abono: 100 }
      ]
    });
    expect(validated.reversedPolizaId).toBe('pol_orig_1');
    expect(validated.systemJobKey).toBe('REV_JOB:2026-06');

    const created = createPolizaTransaction({
      ...validated,
      ejercicio: 2026,
      periodo: 6
    });
    const row = db
      .query('SELECT reversed_poliza_id, system_job_key FROM polizas WHERE id = ?')
      .get(created.id) as { reversed_poliza_id: string | null; system_job_key: string | null };
    expect(row.reversed_poliza_id).toBe('pol_orig_1');
    expect(row.system_job_key).toBe('REV_JOB:2026-06');

    // Índice único parcial impide duplicar system_job_key en la misma empresa
    expect(() =>
      createPolizaTransaction({
        ...validated,
        ejercicio: 2026,
        periodo: 6
      })
    ).toThrow();
  });

  test('5. [Bank / Reclassify / Baja EXENTO] Candados de póliza en conciliación 1:1, N:1, reclasificación y baja EXENTO', async () => {
    const comp = createCompanyRecord({
      name: 'R27 Bank & Baja SA',
      rfc: 'RBB260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 4
    });
    createdCompanyIds.push(comp.id);
    const accs = getAccounts(comp.id);
    const bankAcc = accs.find((a) => a.code.startsWith('102-') && a.isAffectable)!;
    const expAcc = accs.find((a) => a.code.startsWith('601-') && a.isAffectable)!;
    const altExpAcc = accs.find((a) => a.code.startsWith('601-') && a.isAffectable && a.id !== expAcc.id)!;

    // Póliza en periodo 1 (se cerrará) y póliza abierta en periodo 4
    const polClosed = createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 1,
      tipo: 'INGRESO',
      fecha: '2026-01-15',
      concepto: 'Ingreso Ene',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: bankAcc.id, cargo: 500, abono: 0 },
        { accountId: expAcc.id, cargo: 0, abono: 500 }
      ]
    });
    const polOpen = createPolizaTransaction({
      companyId: comp.id,
      ejercicio: 2026,
      periodo: 4,
      tipo: 'INGRESO',
      fecha: '2026-04-15',
      concepto: 'Ingreso Abr',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: bankAcc.id, cargo: 300, abono: 0 },
        { accountId: expAcc.id, cargo: 0, abono: 300 }
      ]
    });

    const recon = addBankStatementLinesTransaction(comp, bankAcc.id, [
      { fecha: '2026-04-16', referencia: 'L1-500', descripcion: 'Línea 500', cargoBanco: 0, abonoBanco: 500 },
      { fecha: '2026-04-17', referencia: 'L2-800', descripcion: 'Línea 800', cargoBanco: 0, abonoBanco: 800 },
      { fecha: '2026-02-10', referencia: 'L3-300', descripcion: 'Línea Feb 300', cargoBanco: 0, abonoBanco: 300 }
    ])!;
    const l1 = recon.statementLines.find((l) => l.referencia === 'L1-500')!;
    const l2 = recon.statementLines.find((l) => l.referencia === 'L2-800')!;
    const l3 = recon.statementLines.find((l) => l.referencia === 'L3-300')!;
    const movClosed = polClosed.movements.find((m) => m.accountId === bankAcc.id)!;
    const movOpen = polOpen.movements.find((m) => m.accountId === bankAcc.id)!;

    // 5a. executeManualBankMatchSqlite bloquea match de línea abierta (Abr) con póliza cerrada (Ene)
    setPeriodLock(comp.id, 2026, 1, true);
    expect(() => executeManualBankMatchSqlite(db, l1.id, movClosed.id)).toThrow(/CERRADO/i);

    // 5b. applyManyToOneMatchesRepo bloquea match de línea abierta (Abr) si alguno de los movimientos es de póliza cerrada (Ene)
    expect(() =>
      applyManyToOneMatchesRepo(
        comp.id,
        bankAcc.id,
        [{ bankLineId: l2.id, movementIds: [movClosed.id, movOpen.id] }],
        2026,
        4
      )
    ).toThrow(/CERRADO/i);

    // 5c. reclassifyAccountMovements valida candado en bank_statement_lines (L3 Feb cerrado) aunque la póliza esté abierta (Abr)
    setPeriodLock(comp.id, 2026, 1, false);
    executeManualBankMatchSqlite(db, l3.id, movOpen.id);
    setPeriodLock(comp.id, 2026, 2, true);
    expect(() =>
      reclassifyAccountMovements({
        companyId: comp.id,
        fromAccountId: bankAcc.id,
        toAccountId: altExpAcc.id,
        ejercicio: 2026,
        periodFrom: 4,
        periodTo: 4
      })
    ).toThrow(/CERRADO/i);
    // Verifica que no hubo mutación parcial
    const movStillBank = db.query('SELECT account_id FROM poliza_movements WHERE id = ?').get(movOpen.id) as { account_id: string };
    expect(movStillBank.account_id).toBe(bankAcc.id);

    // 5d. AL-08: POST /fixed-assets/:id/baja respeta ivaRatePct: 'EXENTO'
    const compAsset = createCompanyRecord({
      name: 'R27 Baja Exento SA',
      rfc: 'RBE260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 4,
      userId: 'owner_r27'
    });
    createdCompanyIds.push(compAsset.id);
    const assetsRes = createFixedAssetRecord(compAsset.id, {
      codigo: 'EQ-R27',
      nombre: 'Servidor Prueba',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-04-01',
      montoOriginalInversion: 20000,
      tasaAnualPct: 30,
      mesesDepreciadosPrevios: 0
    });
    const assetId = assetsRes.assets.find((a) => a.codigo === 'EQ-R27')!.id;

    const app = new Hono();
    app.route('/api', fiscalRoutes);
    const bajaRes = await app.request(`/api/fixed-assets/${assetId}/baja`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user-id': 'owner_r27' },
      body: JSON.stringify({
        fechaBaja: '2026-04-20',
        precioVenta: 10000,
        generatePoliza: true,
        ivaRatePct: 'EXENTO'
      })
    });
    expect(bajaRes.status).toBe(200);
    const bajaJson = (await bajaRes.json()) as { poliza: { movements: Array<{ accountCode: string; abono: number }> } };
    expect(bajaJson.poliza).toBeTruthy();
    const ivaMov = bajaJson.poliza.movements.find((m) => m.accountCode.startsWith('208-'));
    expect(ivaMov).toBeUndefined();
  });
});

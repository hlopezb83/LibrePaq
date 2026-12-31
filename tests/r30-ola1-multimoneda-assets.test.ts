import { entry } from './conciliacion-contexto-datos';
import { enrichBackupSupabasePoliza } from '../src/lib/supabase/supabase-backup-enrichment';
import { readComponent } from './componentes-codigo';
import { afterAll, describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { db } from '../src/server/connection';
import { ensureSegmentsTemplatesTablesAndMigrations } from '../src/server/db-ddl-segments-templates';
import { restoreSqlitePolizas } from '../src/server/repositories/backup-restore-helpers.repo';
import { revertAssetLinksForDeletedPolizaTx } from '../src/server/repositories/polizas-asset-links.repo';
import { generateExchangeFluctuationPoliza } from '../src/server/repositories/tax-provision.repo';
import { buildInversePolizaDraft } from '../src/shared/engine/poliza-productivity';
import { buildExchangeFluctuationMovements } from '../src/shared/accounting-engine';
import { parseDecimalDraft, sanitizeDecimalInput } from '../src/lib/decimal-input';
import { polizasAndCfdiApi } from '../src/lib/api/polizas-and-cfdi.api';
import {
  createPolizaSnapshot,
  isPolizaSnapshotDirty,
  mapPolizaMovementsToDraft
} from '../src/views/polizas/polizaDirtyCheck';
import type { Poliza } from '../src/shared/types';

ensureSegmentsTemplatesTablesAndMigrations(db);

const TEST_COMPANY_ID = `comp_r30_ola1_${Date.now()}`;

function seedCompanyForTest(companyId: string): void {
  db.prepare(
    `INSERT OR REPLACE INTO companies (id, user_id, rfc, name, regimen_fiscal, codigo_postal, current_year, current_period, created_at)
     VALUES (?, 'demo', 'AAA010101AAA', 'Empresa R30 Test SA de CV', '601', '06600', 2026, 10, datetime('now'))`
  ).run(companyId);

  const insAcc = db.prepare(
    `INSERT OR REPLACE INTO accounts (id, company_id, code, name, parent_code, type, nature, level, is_affectable, sat_group_code, currency, initial_balance)
     VALUES (?, ?, ?, ?, NULL, ?, ?, 3, 1, ?, ?, 0)`
  );
  insAcc.run(`${companyId}_102`, companyId, '102-02-001', 'Banco USD', 'ACTIVO', 'DEUDORA', '102.02', 'USD');
  insAcc.run(`${companyId}_201`, companyId, '201-02-001', 'Proveedores Extranjeros USD', 'PASIVO', 'ACREEDORA', '201.02', 'USD');
  insAcc.run(`${companyId}_702`, companyId, '702-01-001', 'Utilidad Cambiaria', 'INGRESOS', 'ACREEDORA', '702.01', 'MXN');
  insAcc.run(`${companyId}_701`, companyId, '701-01-001', 'Pérdida Cambiaria', 'GASTOS', 'DEUDORA', '701.01', 'MXN');
  insAcc.run(`${companyId}_301`, companyId, '301-01-001', 'Capital Social', 'CAPITAL', 'ACREEDORA', '301.01', 'MXN');
}

afterAll(() => {
  db.prepare('DELETE FROM fixed_assets WHERE company_id = ?').run(TEST_COMPANY_ID);
  db.prepare('DELETE FROM tax_parameters WHERE company_id = ?').run(TEST_COMPANY_ID);
  db.prepare('DELETE FROM polizas WHERE company_id = ?').run(TEST_COMPANY_ID);
  db.prepare('DELETE FROM accounts WHERE company_id = ?').run(TEST_COMPANY_ID);
  db.prepare('DELETE FROM companies WHERE id = ?').run(TEST_COMPANY_ID);
});

describe('Ronda 30 Ola 1 — Multimoneda, Activos Fijos e Inventario', () => {
  it('[AUD-CR-01] polizaDirtyCheck propaga y compara cargoMe, abonoMe y tipoCambio', () => {
    const pol: Poliza = {
      id: 'pol-usd-1',
      companyId: 'c1',
      tipo: 'DIARIO',
      folio: 1,
      fecha: '2026-10-15',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'Cobro USD',
      cfdiUuid: null,
      origin: 'MANUAL',
      totalCargos: 20123.45,
      totalAbonos: 20123.45,
      isBalanced: true,
      createdAt: '2026-10-15T00:00:00Z',
      movements: [
        {
          id: 'm1',
          polizaId: 'pol-usd-1',
          accountId: 'a1',
          accountCode: '102-02-001',
          accountName: 'Banco USD',
          referencia: 'REF-1',
          concepto: 'Depósito USD',
          cargo: 20123.45,
          abono: 0,
          cfdiUuid: null,
          cargoMe: 1000,
          abonoMe: 0,
          tipoCambio: 20.12345
        }
      ]
    };

    const draft = mapPolizaMovementsToDraft(pol, true);
    expect(draft[0]?.cargoMe).toBe(1000);
    expect(draft[0]?.abonoMe).toBe(0);
    expect(draft[0]?.tipoCambio).toBe(20.12345);

    const snap1 = createPolizaSnapshot({
      tipo: 'DIARIO',
      fecha: '2026-10-15',
      concepto: 'Cobro USD',
      cfdiUuids: [],
      movements: draft
    });
    const snap2 = createPolizaSnapshot({
      tipo: 'DIARIO',
      fecha: '2026-10-15',
      concepto: 'Cobro USD',
      cfdiUuids: [],
      movements: [{ ...draft[0]!, tipoCambio: 20.5 }]
    });
    expect(isPolizaSnapshotDirty(snap1, snap1)).toBe(false);
    expect(isPolizaSnapshotDirty(snap1, snap2)).toBe(true);
  });

  it('Conserva los datos bancarios y el segmento al editar, copiar, revertir o respaldar una póliza', () => {
    const [first, second] = entry.movements;
    const payment = {
      paymentMethodSat: '03', bankCodeOri: '012', accountOri: '00017', bankCodeDest: '002', accountDest: '00932',
      beneficiaryName: 'Fletes', beneficiaryRfc: 'FLA260101A11', chequeNum: '', businessSegmentId: 'norte'
    };
    const source = { ...entry, movements: [{ ...first!, ...payment }, second!] };
    const edit = mapPolizaMovementsToDraft(source, true);
    const copy = mapPolizaMovementsToDraft(source, false);
    const inverse = buildInversePolizaDraft(source);
    for (const rows of [edit, copy, inverse.movements]) {
      expect(rows[0]).toMatchObject(payment);
      expect(rows[1]).toMatchObject({ paymentMethodSat: null, chequeNum: null, businessSegmentId: null });
    }
    expect(edit[0]?._rowId).toBe(first!.id);
    expect(edit[0]?.cfdiUuid).toBe(entry.cfdiUuid);
    expect(copy[0]?._rowId).not.toBe(first!.id);
    expect(copy[0]).not.toHaveProperty('cfdiUuid');
    expect(inverse.movements[0]).toMatchObject({ cfdiUuid: null, cargo: 0, abono: 250 });
    expect([inverse.totalCargos, inverse.totalAbonos, inverse.isBalanced]).toEqual([250, 250, true]);

    const restored = enrichBackupSupabasePoliza(entry, [
      { id: first!.id, bank_code_ori: '001' },
      { id: first!.id, payment_method_sat: '03', bank_code_ori: '012', account_ori: '00017', bank_code_dest: '002',
        account_dest: '00932', beneficiary_name: 'Fletes', beneficiary_rfc: 'FLA260101A11', cheque_num: '', business_segment_id: 'norte' }
    ]);
    expect(restored.movements).toEqual([{ ...first!, ...payment, chequeNum: null }, second!]);
  });

  it('[AUD-AL-05] Tipo de Cambio DOF soporta hasta 6 decimales', () => {
    expect(sanitizeDecimalInput('20.12345678', 6)).toBe('20.123456');
    expect(parseDecimalDraft('20.12345678', 6)).toBe(20.123456);
    expect(parseDecimalDraft('19.8754', 6)).toBe(19.8754);

    const src = readComponent('src/views/polizas/PolizaMovementAmountCells.tsx');
    expect(src).toContain('parseDecimalDraft(tcDraft, 6)');
    expect(src).toContain('sanitizeDecimalInput(e.target.value, 6)');
    expect(src).toContain('parseDecimalDraft(s, 6)');
  });

  it('[AUD-AL-08] buildInversePolizaDraft intercambia cargoMe/abonoMe y conserva tipoCambio', () => {
    const source: Poliza = {
      id: 'pol-1',
      companyId: 'c1',
      tipo: 'EGRESO',
      folio: 5,
      fecha: '2026-10-10',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'Pago proveedor USD',
      cfdiUuid: null,
      origin: 'MANUAL',
      totalCargos: 20000,
      totalAbonos: 20000,
      isBalanced: true,
      createdAt: '2026-10-10T00:00:00Z',
      movements: [
        {
          id: 'm1',
          polizaId: 'pol-1',
          accountId: 'a201',
          accountCode: '201-02-001',
          accountName: 'Proveedores USD',
          referencia: 'P-1',
          concepto: 'Cargo proveedor',
          cargo: 20000,
          abono: 0,
          cfdiUuid: null,
          cargoMe: 1000,
          abonoMe: 0,
          tipoCambio: 20
        },
        {
          id: 'm2',
          polizaId: 'pol-1',
          accountId: 'a102',
          accountCode: '102-02-001',
          accountName: 'Banco USD',
          referencia: 'P-1',
          concepto: 'Salida banco',
          cargo: 0,
          abono: 20000,
          cfdiUuid: null,
          cargoMe: 0,
          abonoMe: 1000,
          tipoCambio: 20
        }
      ]
    };

    const inv = buildInversePolizaDraft(source);
    expect(inv.movements[0]?.cargo).toBe(0);
    expect(inv.movements[0]?.abono).toBe(20000);
    expect(inv.movements[0]?.cargoMe).toBe(0);
    expect(inv.movements[0]?.abonoMe).toBe(1000);
    expect(inv.movements[0]?.tipoCambio).toBe(20);

    expect(inv.movements[1]?.cargoMe).toBe(1000);
    expect(inv.movements[1]?.abonoMe).toBe(0);
    expect(inv.movements[1]?.tipoCambio).toBe(20);
  });

  it('[AUD-AL-08 + AUD-AL-04 + AUD-ME-08] SQLite restore, NIF B-15 exacto con 102 USD y reversión de baja', () => {
    seedCompanyForTest(TEST_COMPANY_ID);

    db.prepare(
      `INSERT OR REPLACE INTO tax_parameters (company_id, ejercicio, periodo, coeficiente_utilidad, perdidas_fiscales_pendientes, pagos_provisionales_anteriores, saldo_favor_iva_anterior, tipo_cambio_dof_cierre)
       VALUES (?, 2026, 10, 0.1, 0, 0, 0, 21)`
    ).run(TEST_COMPANY_ID);

    restoreSqlitePolizas(TEST_COMPANY_ID, [
      {
        id: `${TEST_COMPANY_ID}_pol_1`,
        companyId: TEST_COMPANY_ID,
        tipo: 'DIARIO',
        folio: 1,
        fecha: '2026-10-05',
        ejercicio: 2026,
        periodo: 10,
        concepto: 'Aportación USD a banco 102',
        cfdiUuid: null,
        origin: 'MANUAL',
        reversedPolizaId: `${TEST_COMPANY_ID}_pol_orig`,
        systemJobKey: 'CUSTOM_JOB_KEY_1',
        totalCargos: 20000,
        totalAbonos: 20000,
        isBalanced: true,
        createdAt: '2026-10-05T00:00:00Z',
        movements: [
          {
            id: `${TEST_COMPANY_ID}_mov_1`,
            polizaId: `${TEST_COMPANY_ID}_pol_1`,
            accountId: `${TEST_COMPANY_ID}_102`,
            accountCode: '102-02-001',
            accountName: 'Banco USD',
            referencia: 'DEP-USD',
            concepto: 'Banco USD 1000 @ 20',
            cargo: 20000,
            abono: 0,
            cfdiUuid: null,
            cargoMe: 1000,
            abonoMe: 0,
            tipoCambio: 20
          },
          {
            id: `${TEST_COMPANY_ID}_mov_2`,
            polizaId: `${TEST_COMPANY_ID}_pol_1`,
            accountId: `${TEST_COMPANY_ID}_301`,
            accountCode: '301-01-001',
            accountName: 'Capital Social',
            referencia: 'CAP',
            concepto: 'Capital',
            cargo: 0,
            abono: 20000,
            cfdiUuid: null
          }
        ]
      }
    ]);

    const restoredPol = db
      .query('SELECT reversed_poliza_id, system_job_key FROM polizas WHERE id = ?')
      .get(`${TEST_COMPANY_ID}_pol_1`) as { reversed_poliza_id: string | null; system_job_key: string | null };
    expect(restoredPol.reversed_poliza_id).toBe(`${TEST_COMPANY_ID}_pol_orig`);
    expect(restoredPol.system_job_key).toBe('CUSTOM_JOB_KEY_1');

    const restoredMov = db
      .query('SELECT cargo_me, abono_me, tipo_cambio FROM poliza_movements WHERE id = ?')
      .get(`${TEST_COMPANY_ID}_mov_1`) as { cargo_me: number | null; abono_me: number | null; tipo_cambio: number | null };
    expect(restoredMov.cargo_me).toBe(1000);
    expect(restoredMov.abono_me).toBe(0);
    expect(restoredMov.tipo_cambio).toBe(20);

    // AUD-AL-04: generateExchangeFluctuationPoliza usa meBalancesByAccountId exacto e incluye banco 102 USD
    const fxPol = generateExchangeFluctuationPoliza(TEST_COMPANY_ID, 2026, 10);
    expect(fxPol.movements.some((m) => m.accountCode === '102-02-001' && m.cargo === 1000)).toBe(true);
    expect(fxPol.movements.some((m) => m.accountCode === '702-01-001' && m.abono === 1000)).toBe(true);

    // AUD-ME-08: reversión de baja restaura TOTALMENTE_DEPRECIADO si meses >= vida útil, o ACTIVO si < vida útil
    const bajaPolId = `${TEST_COMPANY_ID}_pol_baja`;
    db.prepare(
      `INSERT INTO fixed_assets (id, company_id, codigo, nombre, categoria, fecha_adquisicion, monto_original_inversion, tasa_anual_pct, meses_depreciados_previos, inpc_adquisicion, inpc_medio_periodo, cuenta_activo_code, cuenta_dep_acum_code, cuenta_gasto_dep_code, estatus, fecha_baja, baja_poliza_id, created_at)
       VALUES (?, ?, 'AF-FULL', 'Laptop Depreciada', 'COMPUTO_30', '2020-01-01', 10000, 30, 40, 100, 100, '156-01-001', '171-01-001', '601-01-006', 'BAJA', '2026-10-15', ?, datetime('now'))`
    ).run(`${TEST_COMPANY_ID}_af_full`, TEST_COMPANY_ID, bajaPolId);
    db.prepare(
      `INSERT INTO fixed_assets (id, company_id, codigo, nombre, categoria, fecha_adquisicion, monto_original_inversion, tasa_anual_pct, meses_depreciados_previos, inpc_adquisicion, inpc_medio_periodo, cuenta_activo_code, cuenta_dep_acum_code, cuenta_gasto_dep_code, estatus, fecha_baja, baja_poliza_id, created_at)
       VALUES (?, ?, 'AF-ACT', 'Auto Vigente', 'TRANSPORTE_25', '2025-01-01', 100000, 25, 12, 100, 100, '154-01-001', '171-01-001', '601-01-006', 'BAJA', '2026-10-15', ?, datetime('now'))`
    ).run(`${TEST_COMPANY_ID}_af_act`, TEST_COMPANY_ID, bajaPolId);

    revertAssetLinksForDeletedPolizaTx(bajaPolId, TEST_COMPANY_ID, 'Baja de activo', 'MANUAL');

    const afFull = db
      .query('SELECT estatus, baja_poliza_id FROM fixed_assets WHERE id = ?')
      .get(`${TEST_COMPANY_ID}_af_full`) as { estatus: string; baja_poliza_id: string | null };
    const afAct = db
      .query('SELECT estatus, baja_poliza_id FROM fixed_assets WHERE id = ?')
      .get(`${TEST_COMPANY_ID}_af_act`) as { estatus: string; baja_poliza_id: string | null };
    expect(afFull.estatus).toBe('TOTALMENTE_DEPRECIADO');
    expect(afFull.baja_poliza_id).toBeNull();
    expect(afAct.estatus).toBe('ACTIVO');
    expect(afAct.baja_poliza_id).toBeNull();
  });

  it('[AUD-BA-02 + AUD-ME-08 + AUD-ME-09] Contratos API, rollback de inventario y cuadre ME', () => {
    expect(typeof polizasAndCfdiApi.createPoliza).toBe('function');
    expect(typeof polizasAndCfdiApi.updatePoliza).toBe('function');

    const invSrc = readFileSync(
      join(process.cwd(), 'src/views/fiscal-bancos/useInventarioCosto.ts'),
      'utf8'
    );
    expect(invSrc).toContain('effectiveFinalInventory');
    expect(invSrc).toContain('inventoryClient.saveInventoryPeriodWithPoliza(');
    expect(invSrc).toContain('previousPolizaId: data?.polizaId ?? null');

    const draftSrc = readComponent('src/views/polizas/useDraftPolizaMovements.ts');
    expect(draftSrc).toContain("acc?.currency === 'USD' && tc > 0");
    expect(draftSrc).toContain('cargoMe:');
    expect(draftSrc).toContain('abonoMe:');

    // Verifica que buildExchangeFluctuationMovements acepta meBalancesByAccountId con signo por naturaleza (PASIVO ACREEDORA)
    const fxPlan = buildExchangeFluctuationMovements(
      {
        fluctuacionCambiaria: {
          saldoMonedaExtranjeraUsd: -1000,
          tipoCambioPromedioRegistro: 20,
          tipoCambioDofCierre: 21,
          diferenciaCambiariaMxn: -1000
        }
      } as unknown as Parameters<typeof buildExchangeFluctuationMovements>[0],
      [
        {
          id: 'a201', companyId: 'c1', code: '201-02-001', name: 'Proveedores USD',
          parentCode: null, type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true,
          satGroupCode: '201.02', currency: 'USD', initialBalance: 0, finalBalance: 20000
        } as unknown as Parameters<typeof buildExchangeFluctuationMovements>[1][number],
        {
          id: 'a702', companyId: 'c1', code: '702-01-001', name: 'Utilidad Cambiaria',
          parentCode: null, type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true,
          satGroupCode: '702.01', currency: 'MXN', initialBalance: 0, finalBalance: 0
        } as unknown as Parameters<typeof buildExchangeFluctuationMovements>[1][number],
        {
          id: 'a701', companyId: 'c1', code: '701-01-001', name: 'Pérdida Cambiaria',
          parentCode: null, type: 'GASTOS', nature: 'DEUDORA', level: 3, isAffectable: true,
          satGroupCode: '701.01', currency: 'MXN', initialBalance: 0, finalBalance: 0
        } as unknown as Parameters<typeof buildExchangeFluctuationMovements>[1][number]
      ],
      { meBalancesByAccountId: new Map([['a201', 1000]]) }
    );
    expect(fxPlan.movements.some((m) => m.accountCode === '701-01-001' && m.cargo === 1000)).toBe(true);
    expect(fxPlan.movements.some((m) => m.accountCode === '201-02-001' && m.abono === 1000)).toBe(true);
  });
});

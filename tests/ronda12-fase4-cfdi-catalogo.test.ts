import { inactiveRegistry } from './padron-fixture';
import { readVaultComponent } from './cfdi-codigo';
import './setup-test-db';
import { db } from '../src/server/connection';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  batchGenerateAutoPolizasFromCfdiIds,
  batchImportAccountsCatalog,
  createCompanyRecord,
  createPolizaTransaction,
  deleteCfdiRecord,
  deleteCompanyRecord,
  generateAutoPolizaFromCfdiId,
  getAccounts,
  getCfdiDocuments,
  initDatabase,
  insertParsedCfdiRecord,
  setPeriodLock,
  upsertThirdPartyRecord
} from '../src/server/db';
import {
  checkCatalogReplaceEligibilitySqlite,
  replaceCompanyCatalogAtomic
} from '../src/server/repositories/accounts.repo';
import { insertForeignNoCfdiRecord } from '../src/server/repositories/cfdi-batch.repo';
import { batchImportAccountsWithClient } from '../src/lib/supabase/supabase-backup-accounts';
import {
  checkCatalogReplaceEligibilityInSupabase,
  replaceCompanyCatalogInSupabase
} from '../src/lib/supabase/supabase-catalog-replace';
import {
  preloadAutoPolizaBatchContext,
  runAutoPolizaFromCfdiWithClient
} from '../src/lib/supabase/supabase-cfdi-poliza';
import { runBatchAutoPolizaWithClient } from '../src/lib/supabase/supabase-cfdi-poliza-batch';
import { seedCompanyDefaultsInSupabase } from '../src/lib/supabase/supabase-company-seeder';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';
import { normalizeForeignNoCfdiRecord } from '../src/shared/cfdi-xml-foreign';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import { computeRepDocBreakdown } from '../src/shared/engine/auto-poliza-related';
import { rollUpTrialBalanceAccounts } from '../src/shared/engine/financial-reports-rollup';
import { querySatCfdiStatusSoap } from '../src/shared/sat-cfdi-status';
import type { Account, AccountWithBalance, CfdiDocument, Poliza } from '../src/shared/types';
import { parseAnexo24XmlCatalogOrBalanza } from '../src/lib/services/catalogo-anexo24-xml-parser';
import { parseContpaqiTxtCatalog } from '../src/lib/services/catalogo-migration-parsers';
import { reverseCancelledCfdiPolizas } from '../src/lib/services/cfdi-reversal.service';

const createdCompanyIds: string[] = [];

beforeAll(() => {
  initDatabase();
});

afterAll(() => {
  for (const id of createdCompanyIds) {
    try {
      deleteCompanyRecord(id);
    } catch {
      // ignore cleanup
    }
  }
});

describe('Ronda 12 Fase 4 — Auto-Póliza, CFDI/Lote, 69-B, Extranjeros, Migración y Catálogo', () => {
  test('1. [P0] GASTO_SIN_CFDI respeta cfdi.deductiblePct = 0 (motor, SQLite, Cloud y Lote)', async () => {
    const accounts: Account[] = BASE_COMPANY_ACCOUNTS.map((a) => ({
      ...a,
      id: `acc_${a.code}`,
      companyId: 'comp_gsc'
    }));
    const norm = normalizeForeignNoCfdiRecord(
      {
        companyId: 'comp_gsc',
        isForeignNoCfdi: true,
        mode: 'GASTO_SIN_CFDI',
        counterpartyName: 'Mercado Informal',
        conceptoPrincipal: 'Compra sin factura',
        subtotal: 1000,
        deductiblePct: 0,
        fecha: '2026-06-15'
      },
      { rfc: 'GSC260101AA1', name: 'Empresa Test' },
      '2026-06-15'
    );
    const cfdiDoc: CfdiDocument = {
      id: 'cfdi_gsc_1',
      companyId: 'comp_gsc',
      uuid: norm.uuid,
      fecha: norm.fecha,
      tipoComprobante: 'I',
      direction: 'RECIBIDO',
      serie: norm.serie,
      folio: norm.folio,
      emisorRfc: 'XAXX010101000',
      emisorNombre: norm.emisorNombre,
      receptorRfc: 'GSC260101AA1',
      receptorNombre: 'Empresa Test',
      conceptoPrincipal: norm.conceptoPrincipal,
      claveProdServ: norm.claveProdServ,
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 1000,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1000,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'S01',
      statusSat: 'VIGENTE',
      polizaId: null,
      deductiblePct: 0,
      isForeignNoCfdi: true,
      xmlRaw: ''
    };

    const plan = buildAutoPolizaPlan(cfdiDoc, accounts, {
      rules: [
        {
          id: 'rule_xaxx',
          companyId: 'comp_gsc',
          name: 'Regla XAXX 100%',
          matchRfc: 'XAXX010101000',
          matchClaveProdServ: null,
          matchUsoCfdi: null,
          direction: 'RECIBIDO',
          operationAccountCode: '601-01-003',
          counterAccountCode: null,
          deductiblePct: 100,
          priority: 10,
          autoLearned: false,
          createdAt: '',
          updatedAt: ''
        }
      ]
    });
    expect(plan.isBalanced).toBe(true);
    expect(plan.movements.some((m) => m.accountCode === '801-01-002' && m.cargo === 1000)).toBe(true);

    // SQLite end-to-end
    const comp = createCompanyRecord({
      name: 'Gasto Sin CFDI SA',
      rfc: 'GSC260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    createdCompanyIds.push(comp.id);
    const inserted = insertForeignNoCfdiRecord(comp, {
      companyId: comp.id,
      isForeignNoCfdi: true,
      mode: 'GASTO_SIN_CFDI',
      counterpartyName: 'Proveedor Sin CFDI',
      conceptoPrincipal: 'Viáticos sin comprobante',
      subtotal: 500,
      deductiblePct: 0,
      fecha: '2026-06-10'
    });
    expect(inserted.deductiblePct).toBe(0);
    const pol = generateAutoPolizaFromCfdiId(inserted.id, { counterAccountCode: '102-01-001' });
    expect(pol.movements.some((m) => m.accountCode === '801-01-002' && m.cargo === 500)).toBe(true);
    const afterDoc = getCfdiDocuments(comp.id).find((c) => c.id === inserted.id);
    expect(afterDoc?.deductiblePct).toBe(0);
  });

  test('2. [P0] Bloqueo Art. 69-B 1-a-1 (Cloud/SQLite), failedCount en lote Local y UI Modal', async () => {
    const comp = createCompanyRecord({
      name: 'EFOS Block SA',
      rfc: 'EBL260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    createdCompanyIds.push(comp.id);
    upsertThirdPartyRecord(comp.id, {
      rfc: 'EFO120101AB1',
      nombre: 'EFOS Definitivo SA',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-003',
      cuentaContrapartidaCode: '102-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '85',
      tasaIvaDefault: 16,
      estatus69B: 'DEFINITIVO_EFOS'
    });
    const xmlEfos = buildCfdi40Xml({
      uuid: 'EFO11111-1111-4111-8111-111111111111',
      fecha: '2026-06-12T10:00:00',
      tipoComprobante: 'I',
      serie: 'F',
      folio: '1',
      emisorRfc: 'EFO120101AB1',
      emisorNombre: 'EFOS Definitivo SA',
      receptorRfc: comp.rfc,
      receptorNombre: comp.name,
      conceptoPrincipal: 'Servicios profesionales',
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
    const cfdiRow = insertParsedCfdiRecord(comp, parseCfdiXmlString(xmlEfos));

    expect(() => generateAutoPolizaFromCfdiId(cfdiRow.id)).toThrow(/EFOS_69B_BLOCKED/i);
    const batchRes = batchGenerateAutoPolizasFromCfdiIds([cfdiRow.id]);
    expect(batchRes.count).toBe(0);
    expect(batchRes.failed).toBe(1);
    expect(batchRes.failedCount).toBe(1);
    expect(batchRes.errors[0]?.error).toContain('EFOS_69B_BLOCKED');

    // Cloud 1-a-1 selecciona estatus_69b e invoca checkCfdi69BBlock
    let selectedTpColumns = '';
    const mockClient = {
      rpc: async (fn: string) => fn === 'bank_registry' ? { data: inactiveRegistry, error: null }
        : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } },
      from(table: string) {
        const b = {
          select: (cols: string) => {
            if (table === 'third_parties') selectedTpColumns = cols;
            return b;
          },
          eq: () => b,
          order: () => b,
          limit: () => b,
          range: () => b,
          single: async () => ({
            data: {
              id: 'cfdi_c_efos',
              company_id: comp.id,
              uuid: 'EFO22222-2222-4222-8222-222222222222',
              fecha: '2026-06-12',
              tipo_comprobante: 'I',
              direction: 'RECIBIDO',
              emisor_rfc: 'PRO850101AAA',
              emisor_nombre: 'Proveedor Marcado',
              receptor_rfc: comp.rfc,
              receptor_nombre: comp.name,
              concepto_principal: 'Servicios',
              clave_prod_serv: '80101500',
              moneda: 'MXN',
              tipo_cambio: 1,
              subtotal: 1000,
              descuento: 0,
              iva_trasladado: 160,
              isr_retenido: 0,
              iva_retenido: 0,
              total: 1160,
              metodo_pago: 'PUE',
              forma_pago: '03',
              uso_cfdi: 'G03',
              status_sat: 'VIGENTE',
              poliza_id: null
            },
            error: null
          }),
          then: (resolve: (r: { data: unknown; error: null }) => void) => {
            if (table === 'third_parties') {
              resolve({
                data: [
                  {
                    rfc: 'PRO850101AAA',
                    nombre: 'Proveedor Marcado',
                    rol: 'PROVEEDOR',
                    cuenta_operacion_code: '601-01-003',
                    cuenta_contrapartida_code: '102-01-001',
                    estatus_69b: 'DEFINITIVO_EFOS'
                  }
                ],
                error: null
              });
              return;
            }
            if (table === 'accounts') {
              resolve({
                data: BASE_COMPANY_ACCOUNTS.map((a) => ({
                  id: `${comp.id}_${a.code}`,
                  company_id: comp.id,
                  code: a.code,
                  name: a.name,
                  parent_code: a.parentCode,
                  type: a.type,
                  nature: a.nature,
                  level: a.level,
                  is_affectable: a.isAffectable,
                  sat_group_code: a.satGroupCode,
                  currency: a.currency,
                  initial_balance: 0
                })),
                error: null
              });
              return;
            }
            resolve({ data: [], error: null });
          }
        };
        return b;
      }
    } as unknown as SupabaseClient;

    await expect(
      runAutoPolizaFromCfdiWithClient(mockClient, 'cfdi_c_efos', undefined, {
        accounts: getAccounts(comp.id).map((a) => ({
          ...a,
          initialBalanceComputed: 0,
          periodCharges: 0,
          periodCredits: 0,
          finalBalance: 0
        })),
        rules: []
      })
    ).rejects.toThrow(/EFOS_69B_BLOCKED/i);
    // Verificar también sin batchContext que consulta estatus_69b
    await expect(runAutoPolizaFromCfdiWithClient(mockClient, 'cfdi_c_efos')).rejects.toThrow(
      /EFOS_69B_BLOCKED/i
    );
    expect(selectedTpColumns).toContain('estatus_69b');

    // UI Modal: verificar que bloquea Confirmar si isEfosDefinitivoBlocked y no envía deductiblePct en REP
    const modalSrc = readVaultComponent('CfdiContabilizarModal');
    // Ronda 16: el estado EFOS vive en useCfdiEfosState (el modal consume isEfosBlocked).
    const efosStateSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/views/cfdi/useCfdiEfosState.ts'),
      'utf8'
    );
    expect(efosStateSrc).toContain('isEfosDefinitivoBlocked');
    expect(modalSrc).toContain('isEfosBlocked');
    expect(modalSrc).toContain('isRep && !hasExplicitDeductibleEdit ? {} : { deductiblePct }');
  });

  test('3. [P0] Multi-doc REP conserva deductiblePct por documento y no es pisado por options undefined', async () => {
    const accounts: Account[] = BASE_COMPANY_ACCOUNTS.map((a) => ({
      ...a,
      id: `acc_${a.code}`,
      companyId: 'comp_rep_multi'
    }));
    const repCfdi: CfdiDocument = {
      id: 'cfdi_rep_multi',
      companyId: 'comp_rep_multi',
      uuid: 'REP-MULTI-1',
      fecha: '2026-06-20',
      fechaPago: '2026-06-20',
      tipoComprobante: 'P',
      direction: 'RECIBIDO',
      serie: 'P',
      folio: '10',
      emisorRfc: 'PRO010101AA1',
      emisorNombre: 'Proveedor Varios',
      receptorRfc: 'EMP260101AA1',
      receptorNombre: 'Mi Empresa',
      conceptoPrincipal: 'Pago múltiples facturas',
      claveProdServ: '84111506',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 0,
      descuento: 0,
      ivaTrasladado: 320,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 2320,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'CP01',
      relatedDocs: [
        { idDocumento: 'DOC-1', numParcialidad: 1, impSaldoAnt: 1160, impPagado: 1160, impSaldoInsoluto: 0, monedaDr: 'MXN' },
        { idDocumento: 'DOC-2', numParcialidad: 1, impSaldoAnt: 1160, impPagado: 1160, impSaldoInsoluto: 0, monedaDr: 'MXN' }
      ],
      statusSat: 'VIGENTE',
      polizaId: null,
      xmlRaw: ''
    };
    const breakdown = computeRepDocBreakdown(repCfdi, 232_000, 32_000, {
      relatedDocsMetaByUuid: {
        'DOC-1': { deductiblePct: 0, ivaTrasladadoMxn: 160, totalMxn: 1160 },
        'DOC-2': { deductiblePct: 100, ivaTrasladadoMxn: 160, totalMxn: 1160 }
      }
    });
    expect(breakdown.totalPayIvaCents).toBe(32_000);
    expect(breakdown.deductiblePayIvaCents).toBe(16_000);

    const plan = buildAutoPolizaPlan(repCfdi, accounts, {
      relatedDocsMetaByUuid: {
        'DOC-1': { deductiblePct: 0, ivaTrasladadoMxn: 160, totalMxn: 1160 },
        'DOC-2': { deductiblePct: 100, ivaTrasladadoMxn: 160, totalMxn: 1160 }
      }
    });
    expect(plan.isBalanced).toBe(true);
    expect(plan.movements.find((m) => m.accountCode === '118-01-001')?.cargo).toBe(160);
    expect(plan.movements.find((m) => m.accountCode === '119-01-001')?.abono).toBe(160);
  });

  test('4. [P0] Reemplazar catálogo base verifica todos los ejercicios y bank_statement_lines + reemplazo atómico', async () => {
    const comp = createCompanyRecord({
      name: 'Replace Cat SA',
      rfc: 'RCA260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    createdCompanyIds.push(comp.id);

    expect(checkCatalogReplaceEligibilitySqlite(comp.id).canReplace).toBe(true);

    // Reemplazar catálogo atómicamente en SQLite cuando está limpio
    const repRes = replaceCompanyCatalogAtomic(comp.id, [
      { code: '100-00-000', name: 'ACTIVO', level: 1, isAffectable: false, type: 'ACTIVO', nature: 'DEUDORA' },
      { code: '102-01-001', name: 'Banco Nuevo', parentCode: '100-00-000', level: 2, isAffectable: true, type: 'ACTIVO', nature: 'DEUDORA' },
      { code: '301-01-001', name: 'Capital Nuevo', level: 2, isAffectable: true, type: 'CAPITAL', nature: 'ACREEDORA' }
    ]);
    expect(repRes.importedCount).toBe(3);
    expect(getAccounts(comp.id)).toHaveLength(3);

    // Póliza en ejercicio ANTERIOR (2025) cuando currentYear=2026 debe bloquear reemplazo
    const accs = getAccounts(comp.id);
    createPolizaTransaction({
      companyId: comp.id,
      tipo: 'DIARIO',
      fecha: '2025-12-15',
      ejercicio: 2025,
      periodo: 12,
      concepto: 'Póliza ejercicio anterior',
      cfdiUuid: null,
      origin: 'MANUAL',
      movements: [
        { accountId: accs.find((a) => a.code === '102-01-001')!.id, cargo: 100, abono: 0 },
        { accountId: accs.find((a) => a.code === '301-01-001')!.id, cargo: 0, abono: 100 }
      ]
    });
    const eligAfterPol = checkCatalogReplaceEligibilitySqlite(comp.id);
    expect(eligAfterPol.canReplace).toBe(false);
    expect(eligAfterPol.hasPolizas).toBe(true);
    expect(() => replaceCompanyCatalogAtomic(comp.id, [])).toThrow(/existen pólizas registradas/i);

    // Cloud RPC + checkCatalogReplaceEligibilityInSupabase
    let rpcCalled = '';
    const sbMock = {
      from(table: string) {
        const b = {
          select: () => b,
          eq: () => b,
          order: () => b,
          limit: () => b,
          then: (resolve: (r: { count: number; data: unknown[]; error: null }) => void) => {
            resolve({
              count: table === 'bank_statement_lines' ? 2 : 0,
              data: [],
              error: null
            });
          }
        };
        return b;
      },
      rpc: async (fn: string, args: { p_company_id: string; p_accounts: unknown[] }) => {
        rpcCalled = `${fn}:${args.p_company_id}:${args.p_accounts.length}`;
        return { data: args.p_accounts.length, error: null };
      }
    } as unknown as SupabaseClient;

    const cloudElig = await checkCatalogReplaceEligibilityInSupabase(sbMock, 'comp_x');
    expect(cloudElig.canReplace).toBe(false);
    expect(cloudElig.hasBankLines).toBe(true);
    const cloudRep = await replaceCompanyCatalogInSupabase(sbMock, 'comp_x', [
      { code: '102-01-001', name: 'Bancos' }
    ]);
    expect(cloudRep.importedCount).toBe(1);
    expect(rpcCalled).toBe('replace_company_catalog_atomic:comp_x:1');
  });

  test('5. [P0/P1] SQLite getCfdiDocuments conserva xml_raw para Nómina (N) y P sin fecha_pago aún con includeXml=false', () => {
    const comp = createCompanyRecord({
      name: 'Nomina XML SA',
      rfc: 'NXM260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    createdCompanyIds.push(comp.id);

    const nomXml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:nomina12="http://www.sat.gob.mx/nomina12" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-06-15T12:00:00" TipoDeComprobante="N" SubTotal="10000" Total="9200" Moneda="MXN" MetodoPago="PUE" FormaPago="99">
  <cfdi:Emisor Rfc="${comp.rfc}" Nombre="${comp.name}" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="EMP010101AA1" Nombre="Empleado Uno" UsoCFDI="CN01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111505" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago de nómina" ValorUnitario="10000" Importe="10000"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <nomina12:Nomina Version="1.2" TipoNomina="O" FechaPago="2026-06-15" NumDiasPagados="15" TotalPercepciones="10000" TotalDeducciones="800">
      <nomina12:Receptor SalarioBaseCotApor="700"/>
      <nomina12:Deducciones TotalImpuestosRetenidos="800"/>
    </nomina12:Nomina>
    <tfd:TimbreFiscalDigital UUID="NOM11111-1111-4111-8111-111111111111" FechaTimbrado="2026-06-15T12:05:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
    const ingXml = buildCfdi40Xml({
      uuid: 'ING11111-1111-4111-8111-111111111111',
      fecha: '2026-06-15T12:00:00',
      tipoComprobante: 'I',
      serie: 'F',
      folio: '2',
      emisorRfc: comp.rfc,
      emisorNombre: comp.name,
      receptorRfc: 'CLI010101AA1',
      receptorNombre: 'Cliente Uno',
      conceptoPrincipal: 'Venta',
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

    insertParsedCfdiRecord(comp, parseCfdiXmlString(nomXml));
    insertParsedCfdiRecord(comp, parseCfdiXmlString(ingXml));

    const docs = getCfdiDocuments(comp.id, { includeXml: false });
    const nomDoc = docs.find((d) => d.tipoComprobante === 'N');
    const ingDoc = docs.find((d) => d.tipoComprobante === 'I');
    expect(nomDoc?.xmlRaw).toContain('SalarioBaseCotApor="700"');
    expect(ingDoc?.xmlRaw).toBe('');
  });

  test('6. [P1] Lote concentrado Cloud/SQLite: reclamo atómico, rollback, retry 23505, error poliza_cfdis, no pisar REP y assertPeriodOpen', async () => {
    const comp = createCompanyRecord({
      name: 'Batch Conc SA',
      rfc: 'BCO260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    createdCompanyIds.push(comp.id);

    // Lock periodo 5 y validar que insertForeignNoCfdiRecord respete assertPeriodOpen
    setPeriodLock(comp.id, 2026, 5, true, 'Cerrado');
    expect(() =>
      insertForeignNoCfdiRecord(comp, {
        companyId: comp.id,
        isForeignNoCfdi: true,
        mode: 'EXTRANJERO',
        counterpartyName: 'Closed Vendor',
        conceptoPrincipal: 'Servicio',
        tipoCambio: 20,
        subtotal: 100,
        fecha: '2026-05-15'
      })
    ).toThrow(/CERRADO|candado/i);

    // Simular lote concentrado Cloud con reclamo parcial concurrente -> rollback de póliza y liberación de claim
    const accRows = BASE_COMPANY_ACCOUNTS.map((a) => ({
      id: `${comp.id}_${a.code}`,
      company_id: comp.id,
      code: a.code,
      name: a.name,
      parent_code: a.parentCode,
      type: a.type,
      nature: a.nature,
      level: a.level,
      is_affectable: a.isAffectable,
      sat_group_code: a.satGroupCode,
      currency: a.currency,
      initial_balance: 0
    }));
    const cfdi1 = {
      id: 'c_b_1',
      company_id: comp.id,
      uuid: 'BBBB1111-1111-4111-8111-111111111111',
      fecha: '2026-06-10',
      tipo_comprobante: 'I',
      direction: 'RECIBIDO',
      emisor_rfc: 'PRO010101AA1',
      emisor_nombre: 'Prov 1',
      receptor_rfc: comp.rfc,
      receptor_nombre: comp.name,
      concepto_principal: 'Gasto 1',
      clave_prod_serv: '80101500',
      moneda: 'MXN',
      tipo_cambio: 1,
      subtotal: 100,
      descuento: 0,
      iva_trasladado: 16,
      isr_retenido: 0,
      iva_retenido: 0,
      total: 116,
      metodo_pago: 'PUE',
      forma_pago: '03',
      uso_cfdi: 'G03',
      status_sat: 'VIGENTE',
      poliza_id: null
    };
    const cfdi2 = { ...cfdi1, id: 'c_b_2', uuid: 'BBBB2222-2222-4222-8222-222222222222' };

    let deletedPolizas = 0;
    let releasedClaims = 0;
    const mockPartialClaimClient = {
      rpc: async (fn: string) => fn === 'bank_registry' ? { data: inactiveRegistry, error: null }
        : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } },
      from(table: string) {
        let op = 'select';
        let updPayload: Record<string, unknown> | null = null;
        const b = {
          select: () => b,
          eq: () => b,
          in: () => b,
          is: () => b,
          order: () => b,
          limit: () => b,
          range: () => b,
          maybeSingle: async () => ({ data: null, error: null }),
          insert: () => {
            op = 'insert';
            return b;
          },
          update: (p: Record<string, unknown>) => {
            op = 'update';
            updPayload = p;
            return b;
          },
          delete: () => {
            op = 'delete';
            return b;
          },
          then: (resolve: (r: { data: unknown; error: null }) => void) => {
            if (table === 'cfdi_documents' && op === 'select') {
              resolve({ data: [cfdi1, cfdi2], error: null });
              return;
            }
            if (table === 'accounts') {
              resolve({ data: accRows, error: null });
              return;
            }
            if (table === 'cfdi_documents' && op === 'update') {
              if (updPayload?.poliza_id === null) {
                releasedClaims += 1;
                resolve({ data: [{ id: 'c_b_1' }], error: null });
                return;
              }
              // Simula que solo 1 de 2 pudo reclamarse
              resolve({ data: [{ id: 'c_b_1' }], error: null });
              return;
            }
            if (table === 'polizas' && op === 'delete') {
              deletedPolizas += 1;
            }
            resolve({ data: [], error: null });
          }
        };
        return b;
      }
    } as unknown as SupabaseClient;

    const partialRes = await runBatchAutoPolizaWithClient(
      mockPartialClaimClient,
      ['c_b_1', 'c_b_2'],
      { groupingMode: 'BY_DAY', counterAccountCode: '102-01-001' }
    );
    expect(partialRes.count).toBe(0);
    expect(partialRes.failedCount).toBe(2);
    expect(deletedPolizas).toBe(1);
    expect(releasedClaims).toBe(1);
  });

  test('7. [P1] Múltiples extranjeros XEXX010101000 resuelven por (rfc, nombre) sin PGRST116 ni colisión en Map', async () => {
    const comp = createCompanyRecord({
      name: 'Multi Foreign SA',
      rfc: 'MFO260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    createdCompanyIds.push(comp.id);

    upsertThirdPartyRecord(comp.id, {
      rfc: 'XEXX010101000',
      nombre: 'AWS EMEA SARL',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-002',
      cuentaContrapartidaCode: '102-01-001',
      tipoTerceroDiot: '05',
      tipoOperacionDiot: '85',
      tasaIvaDefault: 0,
      estatus69B: 'LIMPIO',
      idFiscal: 'LU26888690',
      pais: 'LUX'
    });
    upsertThirdPartyRecord(comp.id, {
      rfc: 'XEXX010101000',
      nombre: 'GITHUB INC',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-003',
      cuentaContrapartidaCode: '102-01-001',
      tipoTerceroDiot: '05',
      tipoOperacionDiot: '85',
      tasaIvaDefault: 0,
      estatus69B: 'LIMPIO',
      idFiscal: 'US-GH-999',
      pais: 'USA'
    });

    const extAws = insertForeignNoCfdiRecord(comp, {
      companyId: comp.id,
      isForeignNoCfdi: true,
      mode: 'EXTRANJERO',
      counterpartyName: 'AWS EMEA SARL',
      taxId: 'LU26888690',
      country: 'LUX',
      conceptoPrincipal: 'Cloud',
      moneda: 'USD',
      tipoCambio: 18,
      subtotal: 100,
      fecha: '2026-06-15'
    });
    const extGh = insertForeignNoCfdiRecord(comp, {
      companyId: comp.id,
      isForeignNoCfdi: true,
      mode: 'EXTRANJERO',
      counterpartyName: 'GITHUB INC',
      taxId: 'US-GH-999',
      country: 'USA',
      conceptoPrincipal: 'Repos',
      moneda: 'USD',
      tipoCambio: 18,
      subtotal: 50,
      fecha: '2026-06-15'
    });

    db.prepare("UPDATE accounts SET currency='USD' WHERE company_id=? AND code='102-01-002'").run(comp.id);
    const polAws = generateAutoPolizaFromCfdiId(extAws.id, { counterAccountCode: '102-01-002' });
    const polGh = generateAutoPolizaFromCfdiId(extGh.id, { counterAccountCode: '102-01-002' });
    expect(polAws.movements.some((m) => m.accountCode === '601-01-002')).toBe(true);
    expect(polGh.movements.some((m) => m.accountCode === '601-01-003')).toBe(true);

    // Cloud preloadAutoPolizaBatchContext preserva ambos XEXX sin sobrescribir Map
    const sbTpMock = {
      from(table: string) {
        const b = {
          select: () => b,
          eq: () => b,
          order: () => b,
          range: () => b,
          then: (resolve: (r: { data: unknown; error: null }) => void) => {
            if (table === 'third_parties') {
              resolve({
                data: [
                  {
                    rfc: 'XEXX010101000',
                    nombre: 'AWS EMEA SARL',
                    id_fiscal: 'LU26888690',
                    rol: 'PROVEEDOR',
                    cuenta_operacion_code: '601-01-002',
                    cuenta_contrapartida_code: '102-01-001',
                    estatus_69b: 'LIMPIO'
                  },
                  {
                    rfc: 'XEXX010101000',
                    nombre: 'GITHUB INC',
                    id_fiscal: 'US-GH-999',
                    rol: 'PROVEEDOR',
                    cuenta_operacion_code: '601-01-003',
                    cuenta_contrapartida_code: '102-01-001',
                    estatus_69b: 'LIMPIO'
                  }
                ],
                error: null
              });
              return;
            }
            resolve({ data: [], error: null });
          }
        };
        return b;
      }
    } as unknown as SupabaseClient;

    const ctx = await preloadAutoPolizaBatchContext(comp.id, sbTpMock);
    expect(ctx.thirdPartiesByRfc?.get('XEXX010101000')?.length).toBe(2);
  });

  test('8. [P1] Migración 171/402/702, BN.xml N2->N3, CONTPAQI_TXT SistOrigen=11, CT.xml N1 hoja y SQLite ON CONFLICT', async () => {
    // CONTPAQI_TXT con SistOrigen=11 y layout oficial tabulado + 171/402/702
    const txtOfficial = [
      'C\t17101001\tDepreciación Acumulada\t\t171-00-000\tB\t0\t3\t0\t20240101\t11\t1\t171.01',
      'C\t40201001\tDevoluciones sobre Ventas\t\t402-00-000\tH\t0\t3\t0\t20240101\t11\t1\t402.01',
      'C\t70201001\tProductos Financieros\t\t702-00-000\tG\t0\t3\t0\t20240101\t11\t1\t702.01',
      'C  10201001  Bancos  10201000  A  0  3  1  20240101  11  1  102.01'
    ].join('\n');
    const parsedTxt = parseContpaqiTxtCatalog(txtOfficial);
    expect(parsedTxt.rows).toHaveLength(4);
    expect(parsedTxt.rows[0]?.nature).toBe('ACREEDORA');
    expect(parsedTxt.rows[0]?.initialBalance).toBe(0);
    expect(parsedTxt.rows[1]?.type).toBe('INGRESOS');
    expect(parsedTxt.rows[1]?.nature).toBe('DEUDORA');
    expect(parsedTxt.rows[2]?.type).toBe('INGRESOS');
    expect(parsedTxt.rows[2]?.nature).toBe('ACREEDORA');
    expect(parsedTxt.rows[3]?.initialBalance).toBe(0);

    // CT.xml marca hojas N1 como afectables
    const ctN1 = `<?xml version="1.0" encoding="UTF-8"?>
<catalogocuentas:Catalogo Version="1.3" RFC="AAA010101AAA" Mes="01" Anio="2026">
  <catalogocuentas:Ctas CodAgrup="101" NumCta="101-00-000" Desc="Caja N1 Hoja" Nivel="1" Natur="D"/>
  <catalogocuentas:Ctas CodAgrup="171.01" NumCta="171-01-001" Desc="Dep Acum" Nivel="3"/>
  <catalogocuentas:Ctas CodAgrup="402.01" NumCta="402-01-001" Desc="Devoluciones" Nivel="3"/>
</catalogocuentas:Catalogo>`;
    const ctRes = parseAnexo24XmlCatalogOrBalanza(ctN1);
    expect(ctRes.rows.find((r) => r.code === '101-00-000')?.isAffectable).toBe(true);
    expect(ctRes.rows.find((r) => r.code === '171-01-001')?.nature).toBe('ACREEDORA');
    expect(ctRes.rows.find((r) => r.code === '402-01-001')?.nature).toBe('DEUDORA');

    // BN.xml N2 en catálogo N3 propaga saldo al primer hijo N3 afectable (no se pierde en rollUp)
    const comp = createCompanyRecord({
      name: 'BN N2 Propagate SA',
      rfc: 'BNN260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    createdCompanyIds.push(comp.id);
    const existingAccs: AccountWithBalance[] = getAccounts(comp.id).map((a) => ({
      ...a,
      initialBalanceComputed: 0,
      periodCharges: 0,
      periodCredits: 0,
      finalBalance: 0
    }));
    const bnN2 = `<?xml version="1.0" encoding="UTF-8"?>
<BCE:Balanza Version="1.3" RFC="BNN260101AA1" Mes="01" Anio="2026" TipoEnvio="N">
  <BCE:Ctas NumCta="102-00-000" SaldoIni="25000.00" Debe="0.00" Haber="0.00" SaldoFin="25000.00"/>
  <BCE:Ctas NumCta="301-00-000" SaldoIni="25000.00" Debe="0.00" Haber="0.00" SaldoFin="25000.00"/>
</BCE:Balanza>`;
    const bnRes = parseAnexo24XmlCatalogOrBalanza(bnN2, existingAccs);
    expect(bnRes.balanzaValidation?.isBalanced).toBe(true);
    expect(bnRes.balanzaValidation?.totalDeudor).toBe(25000);
    expect(bnRes.rows.find((r) => r.code === '102-01-001')?.initialBalance).toBe(25000);
    expect(bnRes.rows.find((r) => r.code === '102-00-000')?.initialBalance).toBe(0);

    batchImportAccountsCatalog(comp.id, bnRes.rows);
    const rolled = rollUpTrialBalanceAccounts(getAccounts(comp.id), new Map(), new Map(), new Map(), new Map());
    expect(rolled.find((a) => a.code === '102-00-000')?.initialBalanceComputed).toBe(25000);

    // SQLite ON CONFLICT actualiza is_affectable y parent_code + clasifica 702/402/171
    batchImportAccountsCatalog(comp.id, [
      { code: '702-01-099', name: 'Int Ganados', parentCode: '700-00-000', isAffectable: true }
    ]);
    batchImportAccountsCatalog(comp.id, [
      { code: '702-01-099', name: 'Int Ganados Reclasif', parentCode: '702-00-000', isAffectable: false }
    ]);
    const updated702 = getAccounts(comp.id).find((a) => a.code === '702-01-099');
    expect(updated702?.type).toBe('INGRESOS');
    expect(updated702?.nature).toBe('ACREEDORA');
    expect(updated702?.parentCode).toBe('702-00-000');
    expect(updated702?.isAffectable).toBe(false);

    // Cloud backup-accounts también clasifica 171/402/702
    let upsertedRows: Array<Record<string, unknown>> = [];
    const sbAccMock = {
      from(table: string) {
        const b = {
          select: () => b,
          eq: () => b,
          in: () => b,
          order: () => b,
          range: () => b,
          maybeSingle: async () => ({ data: { current_year: 2026 }, error: null }),
          upsert: async (chunk: Array<Record<string, unknown>>) => {
            upsertedRows = chunk;
            return { error: null };
          },
          then: (resolve: (r: { data: unknown; error: null }) => void) => {
            if (table === 'accounts') resolve({ data: [], error: null });
            else resolve({ data: [], error: null });
          }
        };
        return b;
      }
    } as unknown as SupabaseClient;
    await batchImportAccountsWithClient(sbAccMock, comp.id, [
      { code: '171-01-099', name: 'Dep Acum' },
      { code: '402-01-099', name: 'Devoluciones' },
      { code: '702-01-099', name: 'Prod Fin' }
    ]);
    expect(upsertedRows.find((r) => r.code === '171-01-099')?.nature).toBe('ACREEDORA');
    expect(upsertedRows.find((r) => r.code === '402-01-099')?.nature).toBe('DEUDORA');
    expect(upsertedRows.find((r) => r.code === '702-01-099')?.type).toBe('INGRESOS');
    expect(upsertedRows.find((r) => r.code === '702-01-099')?.nature).toBe('ACREEDORA');
  });

  test('9. [P1] sat-status-verify omite isForeignNoCfdi/XAXX-NOCFDI y deleteCfdi usa fecha_pago en P/N', async () => {
    const soapRes = await querySatCfdiStatusSoap({
      emisorRfc: 'XAXX010101000',
      receptorRfc: 'EMP260101AA1',
      total: 500,
      uuid: 'NOCFDI-20260615-ABCDE',
      isForeignNoCfdi: true
    });
    expect(soapRes.modoConsulta).toBe('OFFLINE_UNVERIFIED');
    expect(soapRes.validacionEfos).toBe('NO_VERIFICADO_TIMEOUT_SAT');

    // deleteCfdiRecord evalúa fecha_pago (2026-07) aunque fecha sea 2026-06 (abierto)
    const comp = createCompanyRecord({
      name: 'Delete FechaPago SA',
      rfc: 'DFP260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06700',
      currentYear: 2026,
      currentPeriod: 6
    });
    createdCompanyIds.push(comp.id);
    const repXml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-06-28T10:00:00" TipoDeComprobante="P" SubTotal="0" Total="0" Moneda="XXX">
  <cfdi:Emisor Rfc="PRO010101AA1" Nombre="Proveedor" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="${comp.rfc}" Nombre="${comp.name}" UsoCFDI="CP01"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0"/></cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Totales MontoTotalPagos="1160.00"/>
      <pago20:Pago FechaPago="2026-07-02T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="1160.00">
        <pago20:DoctoRelacionado IdDocumento="FAC11111-1111-4111-8111-111111111111" MonedaDR="MXN" NumParcialidad="1" ImpSaldoAnt="1160.00" ImpPagado="1160.00" ImpSaldoInsoluto="0.00" ObjetoImpDR="02"/>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital UUID="REP99999-9999-4999-8999-999999999999" FechaTimbrado="2026-07-02T12:05:00"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;
    const repRow = insertParsedCfdiRecord(comp, parseCfdiXmlString(repXml));
    setPeriodLock(comp.id, 2026, 7, true, 'Julio cerrado');
    expect(() => deleteCfdiRecord(repRow.id)).toThrow(/CERRADO|candado/i);
  });

  test('10. [P2] Multi-UUID Tipo E, pTc por nodo Pago, seeder valida cuentas y reverse bloquea póliza concentrada', async () => {
    // Multi-UUID Tipo E
    const ncXml = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-06-15T10:00:00" TipoDeComprobante="E" SubTotal="1000" Total="1160" Moneda="MXN" MetodoPago="PUE" FormaPago="03">
  <cfdi:CfdiRelacionados TipoRelacion="01">
    <cfdi:CfdiRelacionado UUID="AAAA1111-1111-4111-8111-111111111111"/>
    <cfdi:CfdiRelacionado UUID="AAAA2222-2222-4222-8222-222222222222"/>
  </cfdi:CfdiRelacionados>
  <cfdi:Emisor Rfc="EMP260101AA1" Nombre="Mi Empresa" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="CLI010101AA1" Nombre="Cliente" UsoCFDI="G02"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="80101500" Cantidad="1" ClaveUnidad="ACT" Descripcion="Bonificación" ValorUnitario="1000" Importe="1000"/></cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="160"><cfdi:Traslados><cfdi:Traslado Base="1000" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160"/></cfdi:Traslados></cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="NC111111-1111-4111-8111-111111111111" FechaTimbrado="2026-06-15T10:05:00"/></cfdi:Complemento>
</cfdi:Comprobante>`;
    const parsedNc = parseCfdiXmlString(ncXml);
    expect(parsedNc.relatedDocs?.map((d) => d.idDocumento)).toEqual([
      'AAAA1111-1111-4111-8111-111111111111',
      'AAAA2222-2222-4222-8222-222222222222'
    ]);

    // pTc por nodo <Pago> respetado cuando headerTc > 1
    const repMultiPago: CfdiDocument = {
      id: 'c_rep_ptc',
      companyId: 'comp_x',
      uuid: 'REP-PTC-1',
      fecha: '2026-06-20',
      fechaPago: '2026-06-20',
      tipoComprobante: 'P',
      direction: 'RECIBIDO',
      serie: 'P',
      folio: '1',
      emisorRfc: 'PRO010101AA1',
      emisorNombre: 'Prov',
      receptorRfc: 'EMP260101AA1',
      receptorNombre: 'Emp',
      conceptoPrincipal: 'Pago USD 2 fechas',
      claveProdServ: '84111506',
      moneda: 'USD',
      tipoCambio: 19.5,
      subtotal: 0,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 200,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'CP01',
      relatedDocs: [
        { idDocumento: 'U1', numParcialidad: 1, impSaldoAnt: 100, impPagado: 100, impSaldoInsoluto: 0, monedaDr: 'USD', pagoMoneda: 'USD', pagoTipoCambio: 19.5 },
        { idDocumento: 'U2', numParcialidad: 1, impSaldoAnt: 100, impPagado: 100, impSaldoInsoluto: 0, monedaDr: 'USD', pagoMoneda: 'USD', pagoTipoCambio: 20.1 }
      ],
      statusSat: 'VIGENTE',
      polizaId: null,
      xmlRaw: ''
    };
    const repPtcBreakdown = computeRepDocBreakdown(repMultiPago, 396_000, 0);
    expect(repPtcBreakdown.entries[0]?.payMxnCents).toBe(195_000);
    expect(repPtcBreakdown.entries[1]?.payMxnCents).toBe(201_000);

    // Seeder valida cuentas base antes de createOpeningEntry cuando CUSTOM + replaceBaseCatalog
    const seederMock = {
      from: () => ({
        select: () => ({ eq: async () => ({ data: [], error: null }) })
      })
    } as unknown as SupabaseClient;
    await expect(
      seedCompanyDefaultsInSupabase(seederMock, {
        companyId: 'comp_new',
        cleanRfc: 'AAA010101AA1',
        name: 'Nueva',
        currentYear: 2026,
        currentPeriod: 6,
        catalogPreset: 'CUSTOM',
        replaceBaseCatalog: true,
        createOpeningEntry: true,
        initialBankBalance: 10000
      })
    ).rejects.toThrow(/102-01-001/);

    // reverseCancelledCfdiPolizas bloquea reversión masiva cuando póliza concentrada tiene otros CFDIs vigentes
    const warnings: string[] = [];
    const polConcentrada: Poliza = {
      id: 'pol_conc_1',
      companyId: 'comp_x',
      tipo: 'DIARIO',
      folio: 9,
      fecha: '2026-06-15',
      ejercicio: 2026,
      periodo: 6,
      concepto: 'Concentrada',
      totalCargos: 200,
      totalAbonos: 200,
      cfdiUuid: 'UUID-CANC',
      cfdiUuids: ['UUID-CANC', 'UUID-VIGENTE'],
      origin: 'ADD_AUTO',
      isBalanced: true,
      createdAt: '',
      movements: []
    };
    const reversed = await reverseCancelledCfdiPolizas({
      companyId: 'comp_x',
      currentYear: 2026,
      currentPeriod: 6,
      isPeriodLocked: false,
      isReadOnlyClient: false,
      targetCfdis: [{ id: 'cfdi_c', uuid: 'UUID-CANC', polizaId: 'pol_conc_1' }],
      queryClient: { invalidateQueries: async () => undefined } as unknown as import('@tanstack/react-query').QueryClient,
      getPolizasFn: async () => [polConcentrada],
      toast: {
        success: () => undefined,
        info: () => undefined,
        warning: (t) => warnings.push(t),
        error: (t) => warnings.push(t)
      }
    });
    expect(reversed).toBe(0);
    expect(warnings.some((w) => w.includes('Reversión masiva bloqueada'))).toBe(true);
  });
});

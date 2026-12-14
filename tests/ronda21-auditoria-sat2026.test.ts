import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';
import {
  checkSubsidioCausadoTope2026,
  parseNominaCfdiMetrics,
  SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026
} from '../src/shared/engine/payroll-summary-helpers';
import { computeThreeWayTieout } from '../src/shared/engine/three-way-tieout.engine';
import type { AccountWithBalance, CfdiDocument, Company, Poliza } from '../src/shared/types';
import { CFDI_FORMA_PAGO_FILTERS } from '../src/lib/services/cfdi-filter';

const ROOT = join(import.meta.dir, '..');

function makeResicoCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r21_resico',
    rfc: 'RES260101AA1',
    name: 'Empresa RESICO R21',
    regimenFiscal: '626',
    codigoPostal: '06700',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 5,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi_r21',
    companyId: 'comp_r21_resico',
    uuid: 'AAAA1111-1111-4111-8111-111111111111',
    fecha: '2026-05-15',
    tipoComprobante: 'I',
    direction: 'EMITIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'RES260101AA1',
    emisorNombre: 'Empresa RESICO R21',
    receptorRfc: 'CLI010101AA1',
    receptorNombre: 'Cliente SA',
    conceptoPrincipal: 'Servicios',
    claveProdServ: '81112100',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 10_000,
    descuento: 0,
    ivaTrasladado: 1_600,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 11_600,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    uuidRelacionado: null,
    statusSat: 'VIGENTE',
    polizaId: 'pol_1',
    xmlRaw: '',
    ...overrides
  };
}

function makeAcc(code: string, charges: number, credits: number): AccountWithBalance {
  return {
    id: `acc_${code}`,
    companyId: 'comp_r21_resico',
    code,
    name: code,
    isAffectable: true,
    periodCharges: charges,
    periodCredits: credits,
    initialBalanceComputed: 0,
    finalBalance: 0
  } as unknown as AccountWithBalance;
}

describe('Ronda 21 — Auditoría Integral SAT 2026, Bancos, Idempotencia y Catálogos', () => {
  it('1. 3-Vías RESICO (626) y PF: PPD emitido/recibido en mes M cobrado en M+1 no genera falso ROJO', () => {
    const company = makeResicoCompany();
    const ppdUuid = 'BBBB2222-2222-4222-8222-222222222222';
    const ppdMayo = makeCfdi({
      id: 'cfdi_ppd_m5',
      uuid: ppdUuid,
      fecha: '2026-05-20',
      metodoPago: 'PPD',
      formaPago: '99',
      polizaId: 'pol_m5'
    });
    const repJunio = makeCfdi({
      id: 'cfdi_rep_m6',
      uuid: 'CCCC3333-3333-4333-8333-333333333333',
      fecha: '2026-06-05',
      fechaPago: '2026-06-05',
      tipoComprobante: 'P',
      subtotal: 10_000,
      ivaTrasladado: 1_600,
      total: 11_600,
      uuidRelacionado: ppdUuid,
      relatedDocs: [{ idDocumento: ppdUuid, numParcialidad: 1, impSaldoAnt: 11_600, impPagado: 11_600, impSaldoInsoluto: 0 }],
      polizaId: 'pol_m6'
    });

    const polM5: Poliza = {
      id: 'pol_m5', companyId: company.id, tipo: 'DIARIO', folio: 1, fecha: '2026-05-20',
      ejercicio: 2026, periodo: 5, concepto: 'Venta PPD', cfdiUuid: ppdUuid, origin: 'ADD_AUTO',
      totalCargos: 11_600, totalAbonos: 11_600, isBalanced: true, createdAt: '2026-05-20', movements: []
    };
    const polM6: Poliza = {
      id: 'pol_m6', companyId: company.id, tipo: 'INGRESO', folio: 1, fecha: '2026-06-05',
      ejercicio: 2026, periodo: 6, concepto: 'Cobro REP', cfdiUuid: repJunio.uuid, origin: 'ADD_AUTO',
      totalCargos: 11_600, totalAbonos: 11_600, isBalanced: true, createdAt: '2026-06-05', movements: []
    };

    const tieM5 = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 5,
      cfdis: [ppdMayo, repJunio],
      polizas: [polM5],
      trialBalance: [makeAcc('401-01-001', 0, 10_000)]
    });
    expect(tieM5.deltas.deltaIngresos).toBe(0);
    expect(tieM5.deltas.deltaIvaTrasladado).toBe(0);
    expect(tieM5.status).toBe('VERDE');

    const tieM6 = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis: [ppdMayo, repJunio],
      polizas: [polM6],
      trialBalance: [makeAcc('208-01-001', 0, 1_600)]
    });
    expect(tieM6.deltas.deltaIngresos).toBe(0);
    expect(tieM6.deltas.deltaIvaTrasladado).toBe(0);
    expect(tieM6.status).toBe('VERDE');
  });

  it('2. Nómina 2026: SubsidioCausado > 0 con Importe="0.00" y alerta si excede tope mensual UMA 2026', () => {
    const xmlOk = `<cfdi:Comprobante><cfdi:Complemento><nomina12:Nomina TotalPercepciones="8000.00" TotalGravado="8000.00" TotalExento="0.00" NumDiasPagados="15"><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Importe="0.00"><nomina12:SubsidioAlEmpleo SubsidioCausado="450.00"/></nomina12:OtroPago></nomina12:OtrosPagos></nomina12:Nomina></cfdi:Complemento></cfdi:Comprobante>`;
    const metricsOk = parseNominaCfdiMetrics(makeCfdi({ tipoComprobante: 'N', subtotal: 8_000, total: 8_000, xmlRaw: xmlOk }));
    expect(metricsOk.subsidioEfectivo).toBe(0);
    expect(metricsOk.subsidioCausado).toBe(450);
    expect(metricsOk.subsidioAlert).toBeNull();

    const xmlExcede = xmlOk.replace('SubsidioCausado="450.00"', 'SubsidioCausado="700.00"');
    const metricsExcede = parseNominaCfdiMetrics(makeCfdi({ tipoComprobante: 'N', subtotal: 8_000, total: 8_000, xmlRaw: xmlExcede }));
    expect(metricsExcede.subsidioCausado).toBe(700);
    expect(metricsExcede.subsidioAlert).toContain('excede el tope mensual UMA 2026');
    expect(checkSubsidioCausadoTope2026(SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026, 2026).exceedsCap).toBe(false);
    expect(checkSubsidioCausadoTope2026(SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026 + 0.01, 2026).exceedsCap).toBe(true);
  });

  it('3. buildCfdi40Xml usa TasaOCuota="0.000000" cuando ivaTrasladado === 0', () => {
    const baseInput = {
      uuid: '11111111-1111-4111-8111-111111111111',
      fecha: '2026-06-01',
      tipoComprobante: 'I' as const,
      serie: 'A',
      folio: '10',
      emisorRfc: 'AAA010101AAA',
      emisorNombre: 'Emisor SA',
      receptorRfc: 'BBB010101BBB',
      receptorNombre: 'Receptor SA',
      conceptoPrincipal: 'Producto tasa 0',
      claveProdServ: '01010101',
      moneda: 'MXN',
      tipoCambio: 1,
      subtotal: 1_000,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1_000,
      metodoPago: 'PUE' as const,
      formaPago: '03',
      usoCfdi: 'G01'
    };
    const xmlZero = buildCfdi40Xml(baseInput);
    expect(xmlZero).toContain('TasaOCuota="0.000000"');
    expect(xmlZero).not.toContain('TasaOCuota="0.160000"');

    const xml16 = buildCfdi40Xml({ ...baseInput, ivaTrasladado: 160, total: 1_160 });
    expect(xml16).toContain('TasaOCuota="0.160000"');
  });

  it('4. CFDI_FORMA_PAGO_FILTERS incluye todas las claves oficiales de c_FormaPago', () => {
    const keys = new Set(CFDI_FORMA_PAGO_FILTERS.map((f) => f.id));
    for (const k of ['ALL', '01', '02', '03', '04', '05', '06', '08', '12', '13', '14', '15', '17', '23', '24', '25', '26', '27', '28', '29', '30', '31', '99']) {
      expect(keys.has(k as never)).toBe(true);
    }
  });

  it('5. Supabase unmatch N:M fallback limpia transitivamente todo el componente conexo', async () => {
    const deletedMatchLines: string[][] = [];
    const deletedMatchMovs: string[][] = [];
    const clearedLines: string[][] = [];

    const mockSupabase = {
      rpc: async () => ({ data: null, error: { code: '42883', message: 'function does not exist' } }),
      from: (table: string) => {
        const state: { op?: string; inCol?: string; inVals?: string[] } = {};
        const builder = {
          select: () => builder,
          delete: () => {
            state.op = 'delete';
            return builder;
          },
          update: () => {
            state.op = 'update';
            return builder;
          },
          eq: () => builder,
          not: () => builder,
          in: (col: string, vals: string[]) => {
            state.inCol = col;
            state.inVals = vals;
            return builder;
          },
          maybeSingle: async () => ({
            data: { company_id: 'c1', account_id: 'acc1', ejercicio: 2026, periodo: 5 },
            error: null
          }),
          then: (resolve: (v: unknown) => void) => {
            if (state.op === 'delete' && table === 'bank_statement_matches') {
              if (state.inCol === 'bank_line_id') deletedMatchLines.push(state.inVals ?? []);
              if (state.inCol === 'movement_id') deletedMatchMovs.push(state.inVals ?? []);
              return resolve({ error: null });
            }
            if (state.op === 'update' && table === 'bank_statement_lines') {
              clearedLines.push(state.inVals ?? []);
              return resolve({ error: null });
            }
            if (table === 'bank_statement_lines' && state.inCol === 'id') {
              const rows = (state.inVals ?? []).map((id) =>
                id === 'line-1' ? { id, matched_movement_id: 'mov-1', ejercicio: 2026, periodo: 5 } : { id, matched_movement_id: null, ejercicio: 2026, periodo: 5 }
              );
              return resolve({ data: rows, error: null });
            }
            if (table === 'bank_statement_matches' && state.inCol === 'bank_line_id') {
              const rows = (state.inVals ?? []).includes('line-2') ? [{ movement_id: 'mov-2' }] : [];
              return resolve({ data: rows, error: null });
            }
            if (table === 'bank_statement_lines' && state.inCol === 'matched_movement_id') {
              return resolve({ data: [], error: null });
            }
            if (table === 'bank_statement_matches' && state.inCol === 'movement_id') {
              const rows = (state.inVals ?? []).includes('mov-1') ? [{ bank_line_id: 'line-2' }] : [];
              return resolve({ data: rows, error: null });
            }
            return resolve({ data: [], error: null });
          }
        };
        return builder;
      }
    };

    const { executeUnmatchBankLine } = await import('../src/lib/supabase/supabase-bank-unmatch');
    const res = await executeUnmatchBankLine('line-1', {
      client: mockSupabase as never,
      assertPeriodOpen: async () => {}
    });

    expect(res.companyId).toBe('c1');
    expect(deletedMatchLines[0]?.sort()).toEqual(['line-1', 'line-2']);
    expect(deletedMatchMovs[0]?.sort()).toEqual(['mov-1', 'mov-2']);
    expect(clearedLines[0]?.sort()).toEqual(['line-1', 'line-2']);
  });

  it('6. Contratos de concurrencia, idempotencia, inventario y SUPPORT_READONLY en código fuente', () => {
    const bankPolizaRepo = readFileSync(join(ROOT, 'src/server/repositories/bank-poliza.repo.ts'), 'utf8');
    expect(bankPolizaRepo).toContain('AND matched_movement_id IS NULL');
    expect(bankPolizaRepo).toContain('updRes.changes === 1');

    const bankRepo = readFileSync(join(ROOT, 'src/server/repositories/bank.repo.ts'), 'utf8');
    expect(bankRepo).toContain('SELECT DISTINCT p.ejercicio, p.periodo FROM poliza_movements pm');
    expect(bankRepo).toContain('assertPeriodOpen(companyId, Number(r.ejercicio), Number(r.periodo))');

    const polizasMut = readFileSync(join(ROOT, 'src/views/polizas/usePolizasMutations.ts'), 'utf8');
    expect(polizasMut).toContain('reversedPolizaId: poliza.id');
    expect(polizasMut).toContain('systemJobKey: `REVERSE:${poliza.id}`');

    const invHook = readFileSync(join(ROOT, 'src/views/fiscal-bancos/useInventarioCosto.ts'), 'utf8');
    expect(invHook).toContain('inventoryClient.saveInventoryPeriodWithPoliza(');
    expect(invHook).toContain('previousPolizaId: data?.polizaId ?? null');
    const supaInv = readFileSync(join(ROOT, 'src/lib/supabase/supabase-inventory.ts'), 'utf8');
    expect(supaInv).toContain('save_inventory_period_with_poliza_atomic');

    const adminRoutes = readFileSync(join(ROOT, 'src/server/routes/admin.routes.ts'), 'utf8');
    expect(adminRoutes).toContain('registrarAdministracionDespachos(adminRoutes)');
    const enterprise = readFileSync(join(ROOT, 'src/server/routes/admin-enterprise.routes.ts'), 'utf8');
    expect(enterprise).toContain("c.get('callerRole') === 'SUPPORT_READONLY'");
  });
});

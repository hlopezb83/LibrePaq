import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initDatabase } from '../schema';
import { createCompanyRecord, deleteCompanyRecord } from '../repositories/companies.repo';
import { getAccounts } from '../repositories/accounts.repo';
import { restoreSqliteAccounts, restoreSqlitePolizas } from '../repositories/backup-restore-helpers.repo';
import { normalizeForeignNoCfdiRecord } from '../../shared/cfdi-xml-foreign';
import { parseCfdiXmlString } from '../../shared/cfdi-xml';
import { buildAutoPolizaPlan } from '../../shared/engine/auto-poliza.engine';
import type { Account, CfdiDocument, Company, Poliza } from '../../shared/types';

describe('Round 6 Audit Fixes: RLS Parity, Restore Integrity, FX & Discount Guards', () => {
  const ownerId = 'usr_r6_owner_101';
  let company!: Company;
  let accounts: Account[] = [];

  beforeAll(() => {
    initDatabase();
    company = createCompanyRecord({
      name: 'Auditoría R6 S.A. de C.V.',
      rfc: 'AAA010101AAA',
      regimenFiscal: '601 - General de Ley Personas Morales',
      codigoPostal: '64000',
      currentYear: 2026,
      currentPeriod: 12,
      userId: ownerId,
      catalogPreset: 'SAT_STANDARD'
    });
    accounts = getAccounts(company.id);
  });

  afterAll(() => {
    if (company?.id) deleteCompanyRecord(company.id, ownerId);
  });

  test('1. restoreSqliteAccounts enforces Option B (rejects < 0 on ACTIVO/PASIVO, allows < 0 on CAPITAL)', () => {
    const bank = accounts.find((a) => a.type === 'ACTIVO')!;
    const cap = accounts.find((a) => a.type === 'CAPITAL')!;
    expect(() =>
      restoreSqliteAccounts(company.id, [{ ...bank, id: `${company.id}_neg_act`, code: '102-99-001', initialBalance: -500 }])
    ).toThrow(/no permite saldo inicial negativo/i);

    restoreSqliteAccounts(company.id, [{ ...cap, id: `${company.id}_neg_cap`, code: '301-99-001', initialBalance: -250 }]);
    const saved = getAccounts(company.id).find((a) => a.id === `${company.id}_neg_cap`);
    expect(saved?.initialBalance).toBe(-250);
  });

  test('2. restoreSqlitePolizas rejects unbalanced polizas and negative movement amounts', () => {
    const a1 = accounts.find((a) => a.isAffectable && a.code.startsWith('102'))!;
    const a2 = accounts.find((a) => a.isAffectable && a.code.startsWith('601'))!;
    const basePol: Poliza = {
      id: `${company.id}_pol_bad`, companyId: company.id, tipo: 'DIARIO', folio: 99,
      fecha: '2026-12-10', concepto: 'Backup', cfdiUuid: null, totalCargos: 100, totalAbonos: 50,
      ejercicio: 2026, periodo: 12, origin: 'MANUAL', isBalanced: false, createdAt: '2026-12-10',
      movements: [
        { id: `${company.id}_m1`, polizaId: `${company.id}_pol_bad`, accountId: a1.id, accountCode: a1.code, accountName: a1.name, referencia: '', concepto: 'C', cargo: 100, abono: 0, cfdiUuid: null },
        { id: `${company.id}_m2`, polizaId: `${company.id}_pol_bad`, accountId: a2.id, accountCode: a2.code, accountName: a2.name, referencia: '', concepto: 'A', cargo: 0, abono: 50, cfdiUuid: null }
      ]
    };
    expect(() => restoreSqlitePolizas(company.id, [basePol])).toThrow();

    const negPol: Poliza = {
      ...basePol,
      id: `${company.id}_pol_neg`,
      movements: [
        { ...basePol.movements[0]!, id: `${company.id}_mn1`, cargo: -100, abono: 0 },
        { ...basePol.movements[1]!, id: `${company.id}_mn2`, cargo: 0, abono: -100 }
      ]
    };
    expect(() => restoreSqlitePolizas(company.id, [negPol])).toThrow(/negativos/i);
  });

  test('3. Foreign no-CFDI & buildAutoPolizaPlan reject tipoCambio <= 0 / NaN on foreign currency', () => {
    expect(() =>
      normalizeForeignNoCfdiRecord(
        { companyId: company.id, isForeignNoCfdi: true, counterpartyName: 'AWS', conceptoPrincipal: 'Cloud', moneda: 'USD', tipoCambio: 0, subtotal: 100 },
        company
      )
    ).toThrow(/mayor a cero/i);

    expect(() =>
      normalizeForeignNoCfdiRecord(
        { companyId: company.id, isForeignNoCfdi: true, counterpartyName: 'AWS', conceptoPrincipal: 'Cloud', moneda: 'EUR', tipoCambio: Number.NaN, subtotal: 100 },
        company
      )
    ).toThrow(/mayor a cero/i);

    const badCfdi: CfdiDocument = {
      id: 'cfdi_bad_tc', companyId: company.id, uuid: 'DE301099-2026-412F-9A11-434500000988',
      serie: 'F', folio: '1', fecha: '2026-12-10', direction: 'RECIBIDO', tipoComprobante: 'I',
      emisorRfc: 'XEXX010101000', emisorNombre: 'Foreign', receptorRfc: company.rfc, receptorNombre: company.name,
      conceptoPrincipal: 'USD Bad TC', claveProdServ: '80101500', moneda: 'USD', tipoCambio: 0,
      subtotal: 100, descuento: 0, ivaTrasladado: 0, isrRetenido: 0, ivaRetenido: 0, total: 100,
      metodoPago: 'PUE', formaPago: '03', usoCfdi: 'G03', uuidRelacionado: null, xmlRaw: '',
      statusSat: 'VIGENTE', polizaId: null, polizaFolio: null, createdAt: '2026-12-10'
    };
    expect(() => buildAutoPolizaPlan(badCfdi, accounts)).toThrow(/tipo de cambio/i);
  });

  test('4. parseCfdiXmlString and buildAutoPolizaPlan reject descuento > subtotal', () => {
    const badXml = `<?xml version="1.0" encoding="utf-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-12-10T10:00:00" SubTotal="100.00" Descuento="120.00" Total="0.00" TipoDeComprobante="I" Moneda="MXN" MetodoPago="PUE" FormaPago="03">
  <cfdi:Emisor Rfc="SNM1908124L9" Nombre="Prov" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="AAA010101AAA" Nombre="Emp" UsoCFDI="G03"/>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="DE301099-2026-412F-9A11-434500000977"/></cfdi:Complemento>
</cfdi:Comprobante>`;
    expect(() => parseCfdiXmlString(badXml)).toThrow(/Descuento/i);

    const badDoc: CfdiDocument = {
      id: 'cfdi_bad_desc', companyId: company.id, uuid: 'DE301099-2026-412F-9A11-434500000977',
      serie: 'F', folio: '1', fecha: '2026-12-10', direction: 'RECIBIDO', tipoComprobante: 'I',
      emisorRfc: 'SNM1908124L9', emisorNombre: 'Prov', receptorRfc: company.rfc, receptorNombre: company.name,
      conceptoPrincipal: 'Descuento mayor', claveProdServ: '80101500', moneda: 'MXN', tipoCambio: 1,
      subtotal: 100, descuento: 120, ivaTrasladado: 0, isrRetenido: 0, ivaRetenido: 0, total: 0,
      metodoPago: 'PUE', formaPago: '03', usoCfdi: 'G03', uuidRelacionado: null, xmlRaw: '',
      statusSat: 'VIGENTE', polizaId: null, polizaFolio: null, createdAt: '2026-12-10'
    };
    expect(() => buildAutoPolizaPlan(badDoc, accounts)).toThrow(/descuento/i);
  });

  test('5. Migration 20261220000001 tightens RLS + N:M RPC to CONTADOR and validates restore polizas', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/20261220000001_money_audit_r6_rls_and_restore.sql'),
      'utf8'
    );
    expect(sql).toContain('rls_third_parties_member_insert');
    expect(sql).toContain('rls_cfdi_documents_member_insert');
    expect(sql).toContain('rls_poliza_templates_member_write');
    expect(sql).toContain('rls_business_segments_member_write');
    expect(sql).toContain('rls_bank_statement_matches_member_write');
    expect(sql).toContain('rls_sat_download_requests_member_insert');
    expect(sql).toContain('apply_bank_nm_matches_atomic');
    expect(sql).toContain("has_company_role(p_company_id, 'CONTADOR')");
    expect(sql).toContain('POLIZA_UNBALANCED');
  });
});

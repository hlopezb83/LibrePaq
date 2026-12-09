import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initDatabase } from '../schema';
import { createCompanyRecord, deleteCompanyRecord } from '../repositories/companies.repo';
import { getAccounts } from '../repositories/accounts.repo';
import { batchImportAccountsCatalog, replaceCompanyCatalogAtomic } from '../repositories/accounts.repo';
import { upsertFiscalLossRepo } from '../repositories/annual-tax.repo';
import { computeAnnualTaxSummary } from '../../shared/engine/annual-tax.engine';
import { buildPolizaImportPreview } from '../../lib/services/poliza-import-parser';
import { parseStrictImportAmount } from '../../lib/services/poliza-import-formats';
import type { AccountWithBalance, Company } from '../../shared/types';

describe('Round 5 Audit Fixes: Cloud RLS, Catalog Option B, Losses, PF RESICO & Importers', () => {
  const ownerId = 'usr_r5_owner_101';
  let company!: Company;
  let accounts: AccountWithBalance[] = [];

  beforeAll(() => {
    initDatabase();
    company = createCompanyRecord({
      name: 'Auditoría R5 S.A. de C.V.',
      rfc: 'AAA010101AAA',
      regimenFiscal: '625 - Régimen de las Actividades Empresariales con ingresos a través de Plataformas Tecnológicas',
      codigoPostal: '64000',
      currentYear: 2026,
      currentPeriod: 12,
      userId: ownerId,
      catalogPreset: 'SAT_STANDARD'
    });
    accounts = getAccounts(company.id).map((a) => ({
      ...a, initialBalanceComputed: a.initialBalance, periodCharges: 0, periodCredits: 0, finalBalance: a.initialBalance
    }));
  });

  afterAll(() => {
    if (company?.id) deleteCompanyRecord(company.id, ownerId);
  });

  test('1. Batch catalog import & atomic replace enforce Option B (reject < 0 on ACTIVO, allow < 0 on CAPITAL)', () => {
    expect(() =>
      batchImportAccountsCatalog(company.id, [
        { code: '102-01-001', name: 'Bancos Negativo', type: 'ACTIVO', nature: 'DEUDORA', initialBalance: -100 }
      ])
    ).toThrow(/no permite saldo inicial negativo/i);

    expect(() =>
      replaceCompanyCatalogAtomic(company.id, [
        { code: '100', name: 'ACTIVO', type: 'ACTIVO', nature: 'DEUDORA', level: 1, isAffectable: false, satGroupCode: '100', initialBalance: 0 },
        { code: '102', name: 'Bancos', parentCode: '100', type: 'ACTIVO', nature: 'DEUDORA', level: 2, isAffectable: true, satGroupCode: '102', initialBalance: -50 }
      ])
    ).toThrow(/no permite saldo inicial negativo/i);

    const okRes = batchImportAccountsCatalog(company.id, [
      { code: '301-01-001', name: 'Capital Social', type: 'CAPITAL', nature: 'ACREEDORA', initialBalance: -250 }
    ]);
    expect(okRes.updatedCount + okRes.importedCount).toBeGreaterThan(0);
  });

  test('2. upsertFiscalLossRepo (SQLite) rejects remainingAmount > originalAmount and negative amounts', () => {
    expect(() =>
      upsertFiscalLossRepo(company.id, { lossYear: 2024, originalAmount: -100, appliedAmount: 0, remainingAmount: 0 }, ownerId, 2026)
    ).toThrow(/no pueden ser negativos/i);

    expect(() =>
      upsertFiscalLossRepo(company.id, { lossYear: 2024, originalAmount: 1000, appliedAmount: 0, remainingAmount: 500000 }, ownerId, 2026)
    ).toThrow(/entre 0 y el monto original/i);
  });

  test('3. PF_RESICO without CFDI cash activity does NOT deduct PTU or Art. 57 fiscal losses', () => {
    const pfResicoCompany: Company = {
      ...company,
      rfc: 'AAAA010101AAA',
      regimenFiscal: '626 - Régimen Simplificado de Confianza (PF)'
    };
    const tb = accounts.map((a) =>
      a.code === '401-01-001'
        ? { ...a, initialBalance: 0, initialBalanceComputed: 0, periodCredits: 100_000, finalBalance: 100_000 }
        : a
    );
    const summary = computeAnnualTaxSummary({
      company: pfResicoCompany,
      ejercicio: 2026,
      trialBalance: tb,
      monthlyBalancesByPeriod: [],
      fixedAssetsFiscalDeduction: 0,
      paymentsProvisioned: 0,
      cfdis: [],
      inputs: {
        ptuPagadaAnterior: 20_000,
        deduccionesPersonales: 0,
        noDeduciblesManual: 0
      },
      perdidasFiscalesPendientes: 50_000
    });
    expect(summary.reconciliation.perdidasFiscalesAplicadas).toBe(0);
    expect(summary.reconciliation.utilidadFiscal).toBeGreaterThanOrEqual(100_000);
  });

  test('4. Poliza import parser rejects corrupted amounts and flags (1,000.00) as negative', () => {
    expect(Number.isNaN(parseStrictImportAmount('N/A'))).toBe(true);
    expect(Number.isNaN(parseStrictImportAmount('100.50.25'))).toBe(true);
    expect(parseStrictImportAmount('(1,000.00)')).toBe(-1000);

    const badCsv = [
      'Fecha,Tipo,Concepto,Cuenta,Cargo,Abono',
      '2026-12-10,DIARIO,Corrupto,102-01-001,N/A,0',
      '2026-12-10,DIARIO,Corrupto,601-01-001,0,100'
    ].join('\n');
    const previewBad = buildPolizaImportPreview({
      fileName: 'bad.csv', textContent: badCsv, affectableAccounts: accounts, lockedPeriods: new Set()
    });
    expect(previewBad.polizas[0]?.canImport).toBe(false);
    expect(previewBad.polizas[0]?.errors.some((e) => e.includes('inválidos'))).toBe(true);

    const negCsv = [
      'Fecha,Tipo,Concepto,Cuenta,Cargo,Abono',
      '2026-12-10,DIARIO,NegParen,102-01-001,"(1,000.00)",0',
      '2026-12-10,DIARIO,NegParen,601-01-001,0,1000'
    ].join('\n');
    const previewNeg = buildPolizaImportPreview({
      fileName: 'neg.csv', textContent: negCsv, affectableAccounts: accounts, lockedPeriods: new Set()
    });
    expect(previewNeg.polizas[0]?.canImport).toBe(false);
    expect(previewNeg.polizas[0]?.errors.some((e) => e.includes('negativos'))).toBe(true);
  });

  test('5. Migration 20261219000001 tightens RLS to CONTADOR, adds Option B CHECK, and enforces exact cent balance', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/20261219000001_money_audit_r5_rls_and_checks.sql'),
      'utf8'
    );
    expect(sql).toContain('rls_accounts_member_insert');
    expect(sql).toContain('rls_inventory_periods_member_write');
    expect(sql).toContain('rls_accounting_rules_member_write');
    expect(sql).toContain("has_company_role(company_id, 'CONTADOR')");
    expect(sql).toContain('chk_accounts_initial_balance_non_negative_asset_liab');
    expect(sql).toContain('v_cargos <> v_abonos');
    expect(sql).toContain("round(coalesce((m ->> 'cargo')::numeric, 0), 2)");
  });
});

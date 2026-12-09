import './setup-test-db';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createCompanyRecord, deleteCompanyRecord, getAccounts, initDatabase } from '../src/server/db';
import {
  deactivateOrphanAccountingRules,
  listAccountingRulesRepo,
  upsertAccountingRuleRepo
} from '../src/server/repositories/accounting-rules.repo';
import {
  batchImportAccountsCatalogHelper,
  replaceCompanyCatalogAtomic
} from '../src/server/repositories/accounts-catalog-replace';
import { buildAtomicReplaceCatalogPayload } from '../src/lib/supabase/supabase-catalog-replace';
import {
  inferAccountNatureFromCode,
  inferAccountTypeFromCode,
  normalizeParentCode,
  parseSignedAmount,
  validateAccountParentGraph
} from '../src/shared/catalogs/account-classification';
import { parseAnexo24XmlCatalogOrBalanza } from '../src/lib/services/catalogo-anexo24-xml-parser';

const companyIds: string[] = [];

function newCompany(name: string): string {
  const comp = createCompanyRecord({
    name,
    rfc: 'OLA260101AA1',
    regimenFiscal: '601',
    codigoPostal: '06700',
    currentYear: 2026,
    currentPeriod: 6
  });
  companyIds.push(comp.id);
  return comp.id;
}

beforeAll(() => {
  initDatabase();
});

afterAll(() => {
  for (const id of companyIds) deleteCompanyRecord(id);
});

describe('P0-17 jerarquÃ­a de cuentas', () => {
  test('normalizeParentCode elimina auto-padre', () => {
    expect(normalizeParentCode('100-01', '100-01')).toBeNull();
    expect(normalizeParentCode('100-01', ' 100 ')).toBe('100');
    expect(normalizeParentCode('100-01', undefined)).toBeNull();
  });

  test('validateAccountParentGraph detecta ciclos, padres faltantes y niveles incoherentes', () => {
    const cycle = validateAccountParentGraph([
      { code: 'A', parentCode: 'B' },
      { code: 'B', parentCode: 'C' },
      { code: 'C', parentCode: 'A' }
    ]);
    expect(cycle.filter((i) => i.reason === 'CYCLE').length).toBe(3);

    const missing = validateAccountParentGraph([{ code: 'A', parentCode: 'Z' }], { requireKnownParent: true });
    expect(missing[0]?.reason).toBe('MISSING_PARENT');

    const levels = validateAccountParentGraph([
      { code: 'P', level: 2 },
      { code: 'C', parentCode: 'P', level: 2 }
    ]);
    expect(levels[0]?.reason).toBe('LEVEL_INCOHERENT');

    expect(
      validateAccountParentGraph([
        { code: 'P', level: 1 },
        { code: 'C', parentCode: 'P', level: 2 },
        { code: 'S', parentCode: 'S', level: 1 }
      ])
    ).toEqual([]);
  });

  test('reemplazo atÃ³mico: auto-padre se vuelve null y ciclos se rechazan', () => {
    const cid = newCompany('Replace Self Parent');
    replaceCompanyCatalogAtomic(cid, [
      { code: '100-00-000', name: 'Activo', parentCode: '100-00-000', level: 1 },
      { code: '100-01-000', name: 'Caja', parentCode: '100-00-000', level: 2 }
    ]);
    const acc = getAccounts(cid);
    expect(acc.find((a) => a.code === '100-00-000')?.parentCode).toBeNull();
    expect(acc.find((a) => a.code === '100-00-000')?.isAffectable).toBe(false);

    expect(() =>
      replaceCompanyCatalogAtomic(cid, [
        { code: 'X-1', name: 'X', parentCode: 'Y-1', level: 2 },
        { code: 'Y-1', name: 'Y', parentCode: 'X-1', level: 3 }
      ])
    ).toThrow();
    expect(getAccounts(cid).length).toBe(2);

    expect(() =>
      replaceCompanyCatalogAtomic(cid, [
        { code: '200-00-000', name: 'P', level: 2 },
        { code: '200-01-000', name: 'H', parentCode: '200-00-000', level: 1 }
      ])
    ).toThrow();
  });

  test('payload Supabase normaliza auto-padre y valida jerarquÃ­a', () => {
    const payload = buildAtomicReplaceCatalogPayload('c1', [
      { code: '100', name: 'Activo', parentCode: '100', level: 1 }
    ]);
    expect((payload[0] as { parentCode: string | null }).parentCode).toBeNull();
    expect(() =>
      buildAtomicReplaceCatalogPayload('c1', [
        { code: 'A', name: 'A', parentCode: 'B' },
        { code: 'B', name: 'B', parentCode: 'A' }
      ])
    ).toThrow();
  });

  test('importaciÃ³n bloquea hijos nuevos bajo cuenta con saldo inicial, permite bajo cuenta limpia', () => {
    const cid = newCompany('Import Block Children');
    replaceCompanyCatalogAtomic(cid, [
      { code: '110-00-000', name: 'Con saldo', level: 1, isAffectable: true, initialBalance: 500 },
      { code: '120-00-000', name: 'Limpia', level: 1, isAffectable: true }
    ]);
    expect(() =>
      batchImportAccountsCatalogHelper(cid, getAccounts(cid), [
        { code: '110-01-000', name: 'Hijo', parentCode: '110-00-000', level: 2 }
      ])
    ).toThrow(/saldo inicial/);
    const ok = batchImportAccountsCatalogHelper(cid, getAccounts(cid), [
      { code: '120-01-000', name: 'Hijo', parentCode: '120-00-000', level: 2 }
    ]);
    expect(ok.importedCount).toBe(1);
    expect(() =>
      batchImportAccountsCatalogHelper(cid, getAccounts(cid), [
        { code: '120-02-000', name: 'Hijo nivel malo', parentCode: '120-01-000', level: 2 }
      ])
    ).toThrow(/nivel/);
  });
});

describe('P1-05 clasificaciÃ³n SAT', () => {
  test('801-* se clasifica por satGroupCode', () => {
    expect(inferAccountTypeFromCode('801-01-001', undefined, '102.01')).toBe('ACTIVO');
    expect(inferAccountTypeFromCode('801-01-001', undefined, '205.01')).toBe('PASIVO');
    expect(inferAccountTypeFromCode('801-01-001', undefined, '801.01')).toBe('ORDEN');
    expect(inferAccountTypeFromCode('801-01-001')).toBe('ORDEN');
  });

  test('excepciones de naturaleza 108/172/173/183/503/304.02/305.02', () => {
    for (const code of ['108-01-001', '172-01-001', '173-01-001', '183-01-001', '503-01-001']) {
      expect(inferAccountNatureFromCode(inferAccountTypeFromCode(code), undefined, code)).toBe('ACREEDORA');
    }
    expect(inferAccountNatureFromCode('CAPITAL', undefined, '304-02-001')).toBe('DEUDORA');
    expect(inferAccountNatureFromCode('CAPITAL', undefined, '305.02')).toBe('DEUDORA');
    expect(inferAccountNatureFromCode('CAPITAL', undefined, '304-01-001')).toBe('ACREEDORA');
    expect(inferAccountNatureFromCode('ACTIVO', undefined, '999-01', '172.01')).toBe('ACREEDORA');
  });

  test('parseSignedAmount normaliza signos', () => {
    expect(parseSignedAmount('-1,234.50')).toBe(-1234.5);
    expect(parseSignedAmount('(100.00)')).toBe(-100);
    expect(parseSignedAmount('100.00-')).toBe(-100);
    expect(parseSignedAmount('-0')).toBe(0);
    expect(Object.is(parseSignedAmount('-0'), 0)).toBe(true);
    expect(parseSignedAmount('abc')).toBe(0);
  });

  test('BN.xml deduce naturaleza del catÃ¡logo SAT y normaliza saldos negativos', () => {
    const xml = `<?xml version="1.0"?>
<BCE:Balanza xmlns:BCE="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion" Version="1.3" Anio="2026" Mes="01">
  <BCE:Ctas NumCta="102-01-001" SaldoIni="1000.00" Debe="0" Haber="0" SaldoFin="1000.00"/>
  <BCE:Ctas NumCta="172-01-001" SaldoIni="300.00" Debe="0" Haber="0" SaldoFin="300.00"/>
  <BCE:Ctas NumCta="304-02-001" SaldoIni="-100.00" Debe="-0" Haber="0" SaldoFin="-100.00"/>
  <BCE:Ctas NumCta="301-01-001" SaldoIni="800.00" Debe="0" Haber="0" SaldoFin="800.00"/>
</BCE:Balanza>`;
    const res = parseAnexo24XmlCatalogOrBalanza(xml);
    const byCode = new Map(res.rows.map((r) => [r.code, r]));
    expect(byCode.get('172-01-001')?.nature).toBe('ACREEDORA');
    expect(byCode.get('304-02-001')?.nature).toBe('DEUDORA');
    expect(byCode.get('304-02-001')?.initialBalance).toBe(-100);
    // 304.02 deudora con saldo negativo => lado acreedor: 300 + 800 + 100
    expect(res.balanzaValidation?.totalDeudor).toBe(1000);
    expect(res.balanzaValidation?.totalAcreedor).toBe(1200);
  });

  test('CT.xml con SubCtaDe igual a NumCta no produce auto-padre', () => {
    const xml = `<?xml version="1.0"?>
<catalogocuentas:Catalogo xmlns:catalogocuentas="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas" Version="1.3" Anio="2026" Mes="01">
  <catalogocuentas:Ctas CodAgrup="100" NumCta="100" Desc="Activo" SubCtaDe="100" Nivel="1" Natur="D"/>
</catalogocuentas:Catalogo>`;
    const res = parseAnexo24XmlCatalogOrBalanza(xml);
    expect(res.rows[0]?.parentCode ?? null).toBeNull();
  });
});

describe('P2-05 reglas huÃ©rfanas', () => {
  test('el reemplazo de catÃ¡logo desactiva reglas cuyas cuentas ya no existen', () => {
    const cid = newCompany('Rules Orphan');
    replaceCompanyCatalogAtomic(cid, [
      { code: '600-01-001', name: 'Gasto', level: 3 },
      { code: '210-01-001', name: 'Proveedores', level: 3 }
    ]);
    const good = upsertAccountingRuleRepo({
      companyId: cid,
      matchRfc: 'AAA010101AAA',
      operationAccountCode: '600-01-001',
      counterAccountCode: '210-01-001'
    });
    const badOp = upsertAccountingRuleRepo({
      companyId: cid,
      matchRfc: 'BBB010101AAA',
      operationAccountCode: '999-99-999'
    });
    const badCounter = upsertAccountingRuleRepo({
      companyId: cid,
      matchRfc: 'CCC010101AAA',
      operationAccountCode: '600-01-001',
      counterAccountCode: '888-88-888'
    });
    expect(listAccountingRulesRepo(cid).length).toBe(3);

    replaceCompanyCatalogAtomic(cid, [
      { code: '600-01-001', name: 'Gasto', level: 3 },
      { code: '210-01-001', name: 'Proveedores', level: 3 }
    ]);
    const active = listAccountingRulesRepo(cid).map((r) => r.id);
    expect(active).toEqual([good.id]);
    const all = listAccountingRulesRepo(cid, { includeInactive: true }).map((r) => r.id);
    expect(all.sort()).toEqual([good.id, badOp.id, badCounter.id].sort());

    replaceCompanyCatalogAtomic(cid, [{ code: '600-01-001', name: 'Gasto', level: 3 }]);
    expect(listAccountingRulesRepo(cid).length).toBe(0);
    expect(deactivateOrphanAccountingRules(cid).deactivated).toEqual([]);

    // Re-guardar una regla con cuenta existente la reactiva.
    upsertAccountingRuleRepo({ id: badCounter.id, companyId: cid, matchRfc: 'CCC010101AAA', operationAccountCode: '600-01-001' });
    expect(listAccountingRulesRepo(cid).map((r) => r.id)).toEqual([badCounter.id]);
  });
});

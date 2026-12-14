import { expect, test } from 'bun:test';
import { api } from '../src/server/api';
import { db } from '../src/server/connection';
import { initDatabase } from '../src/server/schema';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { exportCompanyBackupBundle } from '../src/server/repositories/backup-restore.repo';
import { getAnnualTaxInputsRepo, saveAnnualTaxInputsRepo } from '../src/server/repositories/annual-tax-inputs';
import { exportSqlitePolizaPedimentos, restoreSqlitePolizaPedimentos } from '../src/server/repositories/backup-restore-pedimentos.repo';
import { batchGenerateAutoPolizasFromCfdiIds, insertForeignNoCfdiRecord } from '../src/server/repositories/cfdi-batch.repo';
import { revertAssetLinksForDeletedPolizaTx } from '../src/server/repositories/polizas-asset-links.repo';
import { parseCompanyBackup, readCompanyBackup } from '../src/shared/backup-input';
import { readTemplateMovements } from '../src/shared/accounting-json';
import { account, book, withBooks } from './repositorios-escenarios';

initDatabase();

test('Un respaldo con pólizas y movimientos reales exige empresa, partida doble e identidad únicas', () => {
  withBooks(company => {
    book(company, '102', '401', 123.45);
    const source = exportCompanyBackupBundle(company.id);
    const serialized = JSON.stringify(source);
    const bundle = readCompanyBackup(serialized);
    expect(bundle.polizas[0]?.totalCargos).toBe(123.45);
    const first = bundle.polizas[0]!;
    const check = (row: object) => parseCompanyBackup({ ...bundle, polizas: [{ ...first, ...row }] });
    expect(check({ companyId: 'otra' })).toBeNull();
    expect(check({ totalCargos: 500 })).toBeNull();
    const [debit, credit] = first.movements;
    for (const data of [{ accountId: 'ajena' }, { cargo: true }, { cargo: 123.44 }, { polizaId: 'otra' }, { id: credit?.id }]) {
      expect(check({ movements: [{ ...debit, ...data }, credit] })).toBeNull();
    }
    const tampered = { ...bundle, accounts: [...bundle.accounts, ...bundle.accounts] };
    expect(parseCompanyBackup(tampered)).toBeNull();
    expect(parseCompanyBackup({ ...bundle, version: '99.0' })).toBeNull();
    expect(() => readCompanyBackup('{')).toThrow(SyntaxError);
    expect(readTemplateMovements('[{"accountCode":"102","cargoFixed":true}]')).toEqual([]);
    expect(readTemplateMovements('[{"accountCode":"102","cargoFixed":4.5}]')).toEqual([{ accountCode: '102', cargoFixed: 4.5 }]);
    expect(readTemplateMovements('{')).toEqual([]);
  });
});

test('El SAT 605 recupera importes y omite un registro JSON inválido sin convertirlo a número', () => {
  withBooks(company => {
    const inputs = { interesesHipotecariosD05: 50.12, interesesBancarios614: 40.23, isrRetenidoBancos614: 2.5,
      nivelColegiaturaD10: 'PRIMARIA' as const };
    saveAnnualTaxInputsRepo(company.id, 2026, { sueldos605Inputs: inputs });
    expect(getAnnualTaxInputsRepo(company.id, 2026).sueldos605Inputs).toEqual(inputs);
    for (const value of ['{', JSON.stringify({ ...inputs, interesesBancarios614: true })]) {
      db.prepare('UPDATE annual_tax_snapshots SET sueldos_605_inputs = ? WHERE company_id = ?').run(value, company.id);
      expect(getAnnualTaxInputsRepo(company.id, 2026).sueldos605Inputs).toBeUndefined();
    }
  });
});

test('La tabla opcional del pedimento conserva sólo las relaciones de pólizas de la empresa', () => {
  withBooks(company => {
    const row = book(company, '102', '401', 10.5);
    db.exec('SAVEPOINT pedimentos_test');
    try {
      db.exec('CREATE TABLE poliza_pedimentos (id TEXT PRIMARY KEY, poliza_id TEXT, company_id TEXT, numero TEXT)');
      restoreSqlitePolizaPedimentos(company.id, [
        { id: '1', poliza_id: row.id, company_id: 'ajena', numero: '0001' },
        { id: '2', poliza_id: 'otra', numero: '0002' },
      ]);
      expect(exportSqlitePolizaPedimentos(company.id)).toEqual([{ id: '1', company_id: company.id, poliza_id: row.id, numero: '0001' }]);
      db.prepare("UPDATE poliza_movements SET referencia = 'DEP-CAMION' WHERE poliza_id = ?").run(row.id);
      revertAssetLinksForDeletedPolizaTx(row.id, company.id, 'Depreciación de ejemplo', 'DEPRECIACION');
      expect(exportSqlitePolizaPedimentos(company.id)).toHaveLength(1);
    } finally { db.exec('ROLLBACK TO pedimentos_test; RELEASE pedimentos_test'); }
  });
});

const foreign = {
  isForeignNoCfdi: true as const, numFactExt: 'R-998', country: 'USA', taxId: 'TEST-9',
  counterpartyName: 'Example Freight', conceptoPrincipal: 'Flete', subtotal: 100.45,
  moneda: 'USD', tipoCambio: 18, fecha: '2026-10-11',
};

test('La generación agrupada conserva la validación de una nota relacionada con una factura cancelada', () => {
  withBooks(company => {
    const original = insertForeignNoCfdiRecord(company, { companyId: company.id, ...foreign });
    const credit = insertForeignNoCfdiRecord(company, { companyId: company.id, ...foreign, numFactExt: 'NC-1', subtotal: 10 });
    db.prepare("UPDATE cfdi_documents SET status_sat = 'CANCELADO' WHERE id = ?").run(original.id);
    db.prepare("UPDATE cfdi_documents SET tipo_comprobante = 'E', uuid_relacionado = ? WHERE id = ?").run(original.uuid, credit.id);
    const result = batchGenerateAutoPolizasFromCfdiIds([credit.id], { groupingMode: 'BY_DAY' });
    expect(result.count).toBe(0);
    expect(result.errors[0]?.error).toMatch(/cancelad/i);
  });
});

test('La API descarta lotes dañados antes de escribir y permite respaldar una factura extranjera sin XML', async () => {
  const userId = crypto.randomUUID();
  const company = createCompanyRecord({ name: 'Compañía de ejemplo', rfc: 'PRS260101AAA', regimenFiscal: '601',
    codigoPostal: '06600', currentYear: 2026, currentPeriod: 10, catalogPreset: 'SAT_STANDARD', userId });
  const companyId = company.id;
  const headers = { 'Content-Type': 'application/json', 'X-User-Id': userId, 'X-User-Email': userId + '@example.invalid' };
  const post = (path: string, data: object) => api.request('/api/' + path, {
    method: 'POST', headers, body: JSON.stringify({ companyId, ...data }),
  });
  try {
    const before = exportCompanyBackupBundle(companyId, userId);
    const fake = { ...before, accounts: [null] };
    expect((await post('companies/restore', fake)).status).toBe(400);
    expect((await post('accounts/batch-import', { rows: [{ code: '10', name: 'A' }, { code: [] }] })).status).toBe(400);
    const accountId = account(company, '102').id;
    expect((await post('bank-reconciliation/lines', { accountId, lines: [{ cargoBanco: 3 }, { cargoBanco: true }] })).status).toBe(400);
    expect((await post('poliza-templates', { name: 'Fletes', movementsJson: [{ accountCode: 1 }] })).status).toBe(400);
    for (const changes of [{ subtotal: [] }, { subtotal: -1 }, { tipoCambio: 0 }, { fecha: '2026-02-30' }, { exento: 'false' }]) {
      expect((await post('cfdis/upload', { ...foreign, ...changes })).status).toBe(400);
    }
    const after = exportCompanyBackupBundle(companyId, userId);
    expect(after.accounts).toEqual(before.accounts);
    expect(after.bankStatementLines).toEqual(before.bankStatementLines);
    expect(after.cfdis).toHaveLength(0);
    expect((await post('cfdis/upload', foreign)).status).toBe(201);
    const restored = readCompanyBackup(JSON.stringify(exportCompanyBackupBundle(companyId, userId)));
    expect(restored.cfdis[0]).toMatchObject({ moneda: 'USD', total: 100.45, tipoCambio: 18, isForeignNoCfdi: true });
  } finally { deleteCompanyRecord(companyId, userId); }
});

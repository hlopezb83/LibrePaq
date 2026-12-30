import { db, mapFixedAssetRow, type BankLineDbRow, type FixedAssetDbRow, type PeriodLockDbRow } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import type { PeriodLock, TaxParametersRecord } from '../../shared/types';
import { getAccounts } from './accounts.repo';
import { getCompanyById } from './companies.repo';
import { getCfdiDocuments } from './cfdi.repo';
import { getPolizas } from './polizas.repo';
import { syncThirdPartyRows } from './third-parties.repo';
import { mapThirdPartyFullRow } from './third-parties-queries';
import { getTaxParameters } from './fiscal.repo';
import type { ExtendedBackupBundle } from '../../shared/backup-tables';
import { exportOptionalSqliteBackupTables } from './backup-export-optional';
import { thirdPartyPercentage } from '../../shared/third-party-percentage';
import { mapTaxSnapshot } from '../../shared/engine/fiscal-parameter-snapshot';
import { ensureBackupSqliteColumns } from './backup-restore-helpers.repo';
import { exportSqlitePolizaPedimentos } from './backup-restore-pedimentos.repo';

export function exportCompanyBackupBundle(
  companyId: string,
  userId?: string | null
): ExtendedBackupBundle {
  ensureBackupSqliteColumns();
  const company = getCompanyById(companyId, userId);
  assertAccountingInvariant(company !== null, 'COMPANY_NOT_FOUND', 'Empresa no encontrada.');

  const accounts = getAccounts(company.id);
  const cfdis = getCfdiDocuments(company.id, { includeXml: true, backup: true });
  const polizas = getPolizas(company.id);
  const suppliersAndCustomers = syncThirdPartyRows(company.id);
  const fixedAssets = (
    db.query<FixedAssetDbRow, [string]>('SELECT * FROM fixed_assets WHERE company_id = ?').all(company.id)
  ).map(r => ({
    ...mapFixedAssetRow(r),
    fechaBaja: r.fecha_baja ? String(r.fecha_baja) : null,
    bajaPolizaId: r.baja_poliza_id ? String(r.baja_poliza_id) : null,
    vehicleCapType: r.vehicle_cap_type ? String(r.vehicle_cap_type) : null
  }));
  const lockRows = db
    .query<PeriodLockDbRow, [string]>('SELECT * FROM period_locks WHERE company_id = ?')
    .all(company.id);
  const periodLocks: PeriodLock[] = lockRows.map((r) => ({
    companyId: r.company_id,
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    isLocked: Boolean(r.is_locked),
    lockedAt: r.locked_at,
    notes: r.notes
  }));

  const rawTaxRows = db
    .query<Record<string, unknown>, [string]>('SELECT * FROM tax_parameters WHERE company_id = ? ORDER BY ejercicio ASC, periodo ASC')
    .all(company.id);
  const taxParameters: TaxParametersRecord[] =
    rawTaxRows.length > 0
      ? rawTaxRows.map(mapTaxSnapshot)
      : [getTaxParameters(company.id, company.currentYear, 0)];

  const bankRows = db
    .query<BankLineDbRow, [string]>('SELECT * FROM bank_statement_lines WHERE company_id = ?')
    .all(company.id);
  const bankStatementLines = bankRows.map((r) => ({
    id: r.id,
    companyId: r.company_id,
    accountId: r.account_id,
    fecha: r.fecha,
    ejercicio: Number(r.ejercicio),
    periodo: Number(r.periodo),
    referencia: r.referencia,
    descripcion: r.descripcion,
    cargoBanco: Number(r.cargo_banco || 0),
    abonoBanco: Number(r.abono_banco || 0),
    matchedMovementId: r.matched_movement_id,
    matchedPolizaFolio: null
  }));

  const optionalTables = exportOptionalSqliteBackupTables(company.id);
  const thirdParties = suppliersAndCustomers.map(row => ({
    ...mapThirdPartyFullRow(row),
    // Validar el dato original antes de que una cadena vacía se convierta en cero.
    deductiblePct: thirdPartyPercentage(row.deductible_pct ?? 100)
  }));

  return {
    version: '2.1',
    exportedAt: new Date().toISOString(),
    company,
    accounts,
    cfdis,
    polizas,
    thirdParties,
    fixedAssets,
    periodLocks,
    taxParameters,
    bankStatementLines,
    polizaPedimentos: exportSqlitePolizaPedimentos(company.id),
    ...optionalTables
  };
}

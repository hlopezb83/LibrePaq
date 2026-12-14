import { db } from '../connection';
import type { CompanyBackupBundle } from '../../shared/types';
import { assertNoCrossTenantRowId, sqliteTableExists } from './backup-restore-helpers.repo';
export { exportExtraSqliteBackupTables, enrichExtraSqliteExport } from './backup-export-extras';

export function clearExtraSqliteBackupTables(companyId: string): void {
  const tables = [
    'poliza_templates',
    'business_segments',
    'custom_inpc_entries',
    'fiscal_loss_carryforwards'
  ];
  for (const table of tables) {
    if (sqliteTableExists(table)) {
      db.prepare(`DELETE FROM ${table} WHERE company_id = ?`).run(companyId);
    }
  }
}

export function restoreExtraSqliteBackupTables(
  companyId: string,
  bundle: CompanyBackupBundle
): void {
  if (Array.isArray(bundle.businessSegments) && bundle.businessSegments.length > 0 && sqliteTableExists('business_segments')) {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO business_segments (
        id, company_id, code, name, parent_id, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    for (const bs of bundle.businessSegments) {
      assertNoCrossTenantRowId('business_segments', bs.id, companyId);
      stmt.run(
        bs.id,
        companyId,
        bs.code,
        bs.name,
        bs.parentId ?? null,
        bs.isActive === false ? 0 : 1,
        bs.createdAt || now,
        bs.updatedAt || now
      );
    }
  }

  if (Array.isArray(bundle.polizaTemplates) && bundle.polizaTemplates.length > 0 && sqliteTableExists('poliza_templates')) {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO poliza_templates (
        id, company_id, name, tipo, concepto_default, movements_json, is_active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    for (const pt of bundle.polizaTemplates) {
      assertNoCrossTenantRowId('poliza_templates', pt.id, companyId);
      stmt.run(
        pt.id,
        companyId,
        pt.name,
        pt.tipo || 'DIARIO',
        pt.conceptoDefault || '',
        JSON.stringify(Array.isArray(pt.movementsJson) ? pt.movementsJson : []),
        pt.isActive === false ? 0 : 1,
        pt.createdAt || now,
        pt.updatedAt || now
      );
    }
  }

  if (Array.isArray(bundle.customInpcEntries) && bundle.customInpcEntries.length > 0 && sqliteTableExists('custom_inpc_entries')) {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO custom_inpc_entries (
        company_id, year, month, inpc_value, source, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    for (const ci of bundle.customInpcEntries) {
      stmt.run(
        companyId,
        Number(ci.year),
        Number(ci.month),
        Number(ci.inpcValue),
        ci.source || 'MANUAL',
        ci.updatedAt || now
      );
    }
  }

  if (Array.isArray(bundle.fiscalLossCarryforwards) && bundle.fiscalLossCarryforwards.length > 0 && sqliteTableExists('fiscal_loss_carryforwards')) {
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO fiscal_loss_carryforwards (
        id, company_id, loss_year, original_amount, applied_amount, remaining_amount,
        inpc_first_update_month, inpc_last_applied, notes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    for (const fl of bundle.fiscalLossCarryforwards) {
      const flId = fl.id || `flc_${companyId}_${fl.lossYear}`;
      assertNoCrossTenantRowId('fiscal_loss_carryforwards', flId, companyId);
      stmt.run(
        flId,
        companyId,
        Number(fl.lossYear),
        Number(fl.originalAmount ?? 0),
        Number(fl.appliedAmount ?? 0),
        Number(fl.remainingAmount ?? 0),
        fl.inpcFirstUpdateMonth ?? null,
        fl.inpcLastApplied ?? null,
        fl.notes || '',
        fl.updatedAt || now
      );
    }
  }
}

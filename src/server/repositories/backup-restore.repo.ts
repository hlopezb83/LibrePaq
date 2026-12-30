import { db } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import type { Company, CompanyBackupBundle } from '../../shared/types';
import { getCompanyById } from './companies.repo';
import { saveTaxParameters } from './fiscal.repo';
import { OPTIONAL_BACKUP_TABLES, type ExtendedBackupBundle } from '../../shared/backup-tables';
import { restoreOptionalSqliteBackupTables } from './backup-restore-optional.repo';
import { restoreExtraSqliteBackupTables } from './backup-restore-extras.repo';
import { assertNoCrossTenantRowId, sqliteTableExists } from './backup-restore-guards';
import { restoreSqliteCfdis, restoreSqliteThirdPartiesAndBank } from './backup-restore-documents';
import { ensureBackupSqliteColumns, restoreSqliteAccounts, restoreSqlitePolizas } from './backup-restore-helpers.repo';
import { clearSqlitePolizaPedimentos, restoreSqlitePolizaPedimentos } from './backup-restore-pedimentos.repo';
export { exportCompanyBackupBundle } from './backup-export';

export function restoreCompanyBackupBundle(bundle: CompanyBackupBundle, actorUserId?: string | null): Company {
  assertAccountingInvariant(Boolean(bundle && bundle.company && bundle.company.rfc), 'INVALID_BACKUP_BUNDLE', 'El archivo de respaldo JSON no tiene una estructura válida de LibrePaq.');

  const comp = bundle.company;
  let resolvedOwner: string | null = null;
  const tx = db.transaction(() => {
    ensureBackupSqliteColumns();
    const existingCompany = db.query('SELECT user_id FROM companies WHERE id = ?').get(comp.id) as { user_id?: string } | null;
    assertAccountingInvariant(!existingCompany || getCompanyById(comp.id, actorUserId) !== null, 'FORBIDDEN_RESTORE', 'No tienes autorización para restaurar esta empresa.');
    const resolvedUserId = existingCompany?.user_id || actorUserId || comp.userId || 'demo';
    resolvedOwner = resolvedUserId;

    db.prepare(`
      INSERT INTO companies (id, name, rfc, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at, user_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        rfc = excluded.rfc,
        regimen_fiscal = excluded.regimen_fiscal,
        codigo_postal = excluded.codigo_postal,
        current_year = excluded.current_year,
        current_period = excluded.current_period,
        user_id = COALESCE(excluded.user_id, companies.user_id)
    `).run(
      comp.id,
      comp.name,
      comp.rfc,
      comp.regimenFiscal,
      comp.codigoPostal,
      comp.maskFormat || 'XXX-XX-XXX',
      comp.currentYear || 2026,
      comp.currentPeriod || 10,
      comp.createdAt || new Date().toISOString(),
      resolvedUserId
    );

    for (const table of OPTIONAL_BACKUP_TABLES) {
      if (sqliteTableExists(table)) db.prepare(`DELETE FROM ${table} WHERE company_id = ?`).run(comp.id);
    }
    clearSqlitePolizaPedimentos(comp.id);
    db.prepare('DELETE FROM polizas WHERE company_id = ?').run(comp.id);
    db.prepare('DELETE FROM cfdi_documents WHERE company_id = ?').run(comp.id);
    db.prepare('DELETE FROM bank_statement_lines WHERE company_id = ?').run(comp.id);
    db.prepare('DELETE FROM fixed_assets WHERE company_id = ?').run(comp.id);
    db.prepare('DELETE FROM third_parties WHERE company_id = ?').run(comp.id);
    db.prepare('DELETE FROM period_locks WHERE company_id = ?').run(comp.id);
    db.prepare('DELETE FROM tax_parameters WHERE company_id = ?').run(comp.id);
    db.prepare('DELETE FROM accounts WHERE company_id = ?').run(comp.id);

    if (Array.isArray(bundle.accounts) && bundle.accounts.length > 0) {
      // Restaurar en otro equipo conserva la selección obligatoria, nunca acredita bancos del respaldo.
      if (!existingCompany && bundle.accounts.some(a => a.bankChoiceRequired === true)) {
        db.prepare('INSERT INTO local_bank_choice(company_id) VALUES (?)').run(comp.id);
      }
      restoreSqliteAccounts(comp.id, bundle.accounts);
    }

    if (Array.isArray(bundle.taxParameters)) {
      for (const tp of bundle.taxParameters) {
        if (tp) {
          saveTaxParameters(comp.id, tp.ejercicio || comp.currentYear, tp);
        }
      }
    }

    if (Array.isArray(bundle.polizas) && bundle.polizas.length > 0) {
      restoreSqlitePolizas(comp.id, bundle.polizas);
    }

    restoreSqlitePolizaPedimentos(comp.id, (bundle as ExtendedBackupBundle).polizaPedimentos);

    if (Array.isArray(bundle.cfdis) && bundle.cfdis.length > 0) {
      restoreSqliteCfdis(comp.id, bundle.cfdis);
    }

    if (Array.isArray(bundle.fixedAssets) && bundle.fixedAssets.length > 0) {
      const insertFa = db.prepare(`
        INSERT OR REPLACE INTO fixed_assets (
          id, company_id, codigo, nombre, categoria, fecha_adquisicion, cfdi_uuid,
          monto_original_inversion, tasa_anual_pct, meses_depreciados_previos,
          inpc_adquisicion, inpc_medio_periodo, cuenta_activo_code, cuenta_dep_acum_code, cuenta_gasto_dep_code,
          estatus, fecha_baja, precio_venta, baja_poliza_id, vehicle_cap_type, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const fa of bundle.fixedAssets) {
        assertNoCrossTenantRowId('fixed_assets', fa.id, comp.id);
        insertFa.run(
          fa.id, comp.id, fa.codigo, fa.nombre, fa.categoria, fa.fechaAdquisicion,
          fa.cfdiUuid || null, fa.montoOriginalInversion, fa.tasaAnualPct,
          fa.mesesDepreciadosPrevios || 0, fa.inpcAdquisicion || 1, fa.inpcMedioPeriodo || 1,
          fa.cuentaActivoCode || '', fa.cuentaDepAcumCode || '', fa.cuentaGastoDepCode || '',
          fa.estatus || 'ACTIVO', fa.fechaBaja || null, fa.precioVenta ?? null,
          fa.bajaPolizaId || null, fa.vehicleCapType || null, fa.createdAt || new Date().toISOString()
        );
      }
    }

    if (Array.isArray(bundle.periodLocks) && bundle.periodLocks.length > 0) {
      const insertLock = db.prepare(`
        INSERT OR REPLACE INTO period_locks (company_id, ejercicio, periodo, is_locked, locked_at, notes)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const pl of bundle.periodLocks) {
        insertLock.run(
          comp.id,
          pl.ejercicio,
          pl.periodo,
          pl.isLocked ? 1 : 0,
          pl.lockedAt || null,
          pl.notes || ''
        );
      }
    }

    restoreSqliteThirdPartiesAndBank(comp.id, bundle);
    restoreOptionalSqliteBackupTables(comp.id, bundle);
    restoreExtraSqliteBackupTables(comp.id, bundle);
  });

  tx();
  const restored = getCompanyById(comp.id, resolvedOwner);
  assertAccountingInvariant(restored !== null, 'RESTORE_FAILED', 'No se pudo restaurar la empresa.');
  return restored;
}

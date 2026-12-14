import { db } from '../connection';
import { assertAccountingInvariant } from '../../shared/accounting-engine';

export function sqliteTableExists(tableName: string): boolean {
  const row = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName) as { name?: string } | null;
  return Boolean(row?.name);
}

export function assertNoCrossTenantRowId(
  table: string,
  rowId: string,
  companyId: string
): void {
  if (!rowId || !sqliteTableExists(table)) return;
  const existing = db
    .query(`SELECT company_id FROM ${table} WHERE id = ?`)
    .get(rowId) as { company_id?: string } | null;
  assertAccountingInvariant(
    !existing || existing.company_id === companyId,
    'CROSS_TENANT_BACKUP_ID',
    `Colisión de ID multi-tenant en tabla ${table}: el ID ${rowId} pertenece a otra empresa.`
  );
}

export function assertNoCrossTenantMovementId(
  movementId: string,
  companyId: string
): void {
  if (!movementId) return;
  const existing = db
    .query(
      'SELECT p.company_id FROM poliza_movements m INNER JOIN polizas p ON m.poliza_id = p.id WHERE m.id = ?'
    )
    .get(movementId) as { company_id?: string } | null;
  assertAccountingInvariant(
    !existing || existing.company_id === companyId,
    'CROSS_TENANT_BACKUP_ID',
    `Colisión de ID multi-tenant en poliza_movements: el ID ${movementId} pertenece a otra empresa.`
  );
}

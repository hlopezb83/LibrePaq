import { db } from '../connection';
import { sqliteTableExists } from './backup-restore-helpers.repo';

const TABLE = 'poliza_pedimentos';

type PedimentoRow = Record<string, unknown>;
type SqlBinding = string | number | bigint | boolean | null;

function toBinding(value: unknown): SqlBinding {
  if (value === undefined || value === null) return null;
  if (typeof value === 'object') return JSON.stringify(value);
  return value as SqlBinding;
}

/** Exporta filas crudas de `poliza_pedimentos` (solo si la tabla existe en SQLite). */
export function exportSqlitePolizaPedimentos(companyId: string): PedimentoRow[] {
  if (!sqliteTableExists(TABLE)) return [];
  return db
    .query(`SELECT * FROM ${TABLE} WHERE poliza_id IN (SELECT id FROM polizas WHERE company_id = ?)`)
    .all(companyId) as PedimentoRow[];
}

export function clearSqlitePolizaPedimentos(companyId: string): void {
  if (!sqliteTableExists(TABLE)) return;
  db.prepare(`DELETE FROM ${TABLE} WHERE poliza_id IN (SELECT id FROM polizas WHERE company_id = ?)`).run(companyId);
}

/** Restaura pedimentos sólo para pólizas de la empresa y sólo columnas existentes (paridad con RPC Cloud). */
export function restoreSqlitePolizaPedimentos(companyId: string, rows: PedimentoRow[] | undefined): void {
  if (!Array.isArray(rows) || rows.length === 0 || !sqliteTableExists(TABLE)) return;
  const columns = (db.query(`PRAGMA table_info(${TABLE})`).all() as Array<{ name: string }>).map((c) => c.name);
  const polizaIds = new Set(
    (db.query('SELECT id FROM polizas WHERE company_id = ?').all(companyId) as Array<{ id: string }>).map((r) => r.id)
  );
  for (const row of rows) {
    if (typeof row.poliza_id !== 'string' || !polizaIds.has(row.poliza_id)) continue;
    const entry: PedimentoRow = columns.includes('company_id') ? { ...row, company_id: companyId } : row;
    const cols = columns.filter((c) => c in entry);
    if (cols.length === 0) continue;
    db.prepare(`INSERT OR REPLACE INTO ${TABLE} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(
      ...cols.map((c) => toBinding(entry[c]))
    );
  }
}

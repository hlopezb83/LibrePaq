import { db } from '../connection';
import type { CustomInpcEntry } from '../../shared/types';

export function listCustomInpcEntriesSqlite(companyId: string): CustomInpcEntry[] {
  const rows = db
    .query<Record<string, unknown>, [string]>('SELECT * FROM custom_inpc_entries WHERE company_id = ? ORDER BY year DESC, month ASC')
    .all(companyId);
  return rows.map((r) => ({
    companyId: String(r.company_id),
    year: Number(r.year),
    month: Number(r.month),
    inpcValue: Number(r.inpc_value),
    source: String(r.source ?? 'MANUAL'),
    updatedAt: String(r.updated_at ?? '')
  }));
}

export function upsertCustomInpcEntrySqlite(input: {
  companyId: string;
  year: number;
  month: number;
  inpcValue: number;
  source?: string;
}): CustomInpcEntry {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO custom_inpc_entries (company_id, year, month, inpc_value, source, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(company_id, year, month) DO UPDATE SET inpc_value = excluded.inpc_value, source = excluded.source, updated_at = excluded.updated_at
  `).run(input.companyId, input.year, input.month, input.inpcValue, input.source ?? 'MANUAL', now);
  return {
    companyId: input.companyId,
    year: input.year,
    month: input.month,
    inpcValue: input.inpcValue,
    source: input.source ?? 'MANUAL',
    updatedAt: now
  };
}

export function deleteCustomInpcEntrySqlite(companyId: string, year: number, month: number): boolean {
  const res = db
    .prepare('DELETE FROM custom_inpc_entries WHERE company_id = ? AND year = ? AND month = ?')
    .run(companyId, year, month);
  return res.changes > 0;
}

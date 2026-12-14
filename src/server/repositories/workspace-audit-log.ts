import { db } from '../connection';
import { type CompanyAuditLogRecord, type RecordCompanyAuditPayload } from '../../shared/types/despacho-rbac.types';
import { mapAuditRow, type AuditDbRow } from './workspace-members.helpers';
import { ensureDespachoRbacTables } from './workspace-permissions';

export function recordCompanyAuditLogRepo(payload: RecordCompanyAuditPayload): CompanyAuditLogRecord {
  ensureDespachoRbacTables(db);
  const id = `aud_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO company_audit_logs (id, company_id, actor_user_id, actor_email, action, entity_type, entity_id, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, payload.companyId, payload.actorUserId ?? null, (payload.actorEmail || 'sistema@librepaq.local').trim(),
    payload.action.trim(), payload.entityType.trim(), payload.entityId ?? null, JSON.stringify(payload.metadata ?? {}), now
  );
  const row = db.query('SELECT * FROM company_audit_logs WHERE id = ?').get(id) as AuditDbRow;
  return mapAuditRow(row);
}

export function listCompanyAuditLogsRepo(companyId: string, limit = 50): CompanyAuditLogRecord[] {
  ensureDespachoRbacTables(db);
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limit || 50)));
  const rows = db
    .query<AuditDbRow, [string, number]>('SELECT * FROM company_audit_logs WHERE company_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(companyId, safeLimit);
  return rows.map(mapAuditRow);
}

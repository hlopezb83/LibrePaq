import { db } from '../connection';
import type { AdminAuditLogEntry } from '../../shared/admin-types';
import { parseMetadataJson } from './admin-enterprise.helpers';

interface AuditLogDbRow {
  id: string; actor_user_id: string | null; actor_email: string; action: string;
  target_type: string; target_id: string | null; metadata_json: string; created_at: string;
}

export interface RecordAuditLogInput {
  actorUserId?: string | null;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}

export function recordAdminAuditLogRepo(input: RecordAuditLogInput): AdminAuditLogEntry {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const metadata = input.metadata ?? {};
  const actorUserId = input.actorUserId ?? null;
  const targetId = input.targetId ?? null;

  db.prepare(
    'INSERT INTO admin_audit_logs (id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(id, actorUserId, input.actorEmail, input.action, input.targetType, targetId, JSON.stringify(metadata), createdAt);

  return { id, actorUserId, actorEmail: input.actorEmail, action: input.action, targetType: input.targetType, targetId, metadata, createdAt };
}

export function getAdminAuditLogsRepo(limit = 100): AdminAuditLogEntry[] {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit || 100)));
  const rows = db
    .query<AuditLogDbRow, [number]>('SELECT id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at FROM admin_audit_logs ORDER BY created_at DESC LIMIT ?')
    .all(safeLimit);

  return rows.map((row) => ({
    id: row.id,
    actorUserId: row.actor_user_id,
    actorEmail: row.actor_email,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    metadata: parseMetadataJson(row.metadata_json),
    createdAt: row.created_at
  }));
}

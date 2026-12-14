import { db } from '../connection';
import type { AdminBroadcastMessage } from '../../shared/admin-types';
import { recordAdminAuditLogRepo } from './admin-audit-log';

interface BroadcastDbRow {
  id: string; title: string; message: string; type: string; active: number;
  starts_at: string | null; expires_at: string | null; created_by: string | null;
  created_at: string; updated_at: string;
}

export interface SaveBroadcastInput {
  title: string;
  message: string;
  type?: 'info' | 'warning' | 'success';
  startsAt?: string | null;
  expiresAt?: string | null;
}

function mapBroadcastRow(row: BroadcastDbRow): AdminBroadcastMessage {
  const type: AdminBroadcastMessage['type'] =
    row.type === 'warning' || row.type === 'success' ? row.type : 'info';
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    type,
    active: Boolean(row.active),
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function getActiveBroadcastRepo(): AdminBroadcastMessage | null {
  const rows = db
    .query<BroadcastDbRow, []>('SELECT * FROM platform_broadcasts WHERE active = 1 ORDER BY created_at DESC LIMIT 20')
    .all();

  const nowMs = Date.now();
  for (const row of rows) {
    if (row.starts_at) {
      const startMs = new Date(row.starts_at).getTime();
      if (Number.isNaN(startMs) || startMs > nowMs) continue;
    }
    if (row.expires_at) {
      const expMs = new Date(row.expires_at).getTime();
      if (Number.isNaN(expMs) || expMs <= nowMs) continue;
    }
    return mapBroadcastRow(row);
  }
  return null;
}

export function saveBroadcastRepo(
  input: SaveBroadcastInput,
  actorEmail: string,
  actorUserId?: string | null
): AdminBroadcastMessage {
  return db.transaction(() => {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const type = input.type ?? 'info';
    const startsAt = input.startsAt ?? null;
    const expiresAt = input.expiresAt ?? null;

    db.prepare('UPDATE platform_broadcasts SET active = 0, updated_at = ? WHERE active = 1').run(now);
    db.prepare(
      'INSERT INTO platform_broadcasts (id, title, message, type, active, starts_at, expires_at, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)'
    ).run(id, input.title.trim(), input.message.trim(), type, startsAt, expiresAt, actorEmail, now, now);

    recordAdminAuditLogRepo({
      actorUserId,
      actorEmail,
      action: 'PUBLISH_BROADCAST',
      targetType: 'broadcast',
      targetId: id,
      metadata: { title: input.title.trim(), type, expiresAt }
    });

    const created = db.query('SELECT * FROM platform_broadcasts WHERE id = ?').get(id) as BroadcastDbRow;
    return mapBroadcastRow(created);
  })();
}

export function clearBroadcastRepo(
  actorEmail: string,
  actorUserId?: string | null
): { cleared: boolean; clearedCount: number } {
  return db.transaction(() => {
    const now = new Date().toISOString();
    const result = db.prepare('UPDATE platform_broadcasts SET active = 0, updated_at = ? WHERE active = 1').run(now);
    recordAdminAuditLogRepo({
      actorUserId,
      actorEmail,
      action: 'CLEAR_BROADCAST',
      targetType: 'broadcast',
      targetId: null,
      metadata: { clearedCount: result.changes }
    });
    return { cleared: result.changes > 0, clearedCount: result.changes };
  })();
}

import { db } from '../connection';
import type { AdminUserSummary } from '../../shared/admin-types';

const SUPERADMIN_ID = 'usr_owner_hlopez';

const SUPERADMIN_CREATED = '2026-10-23T00:11:55.952Z';

export function getAdminUsersRepo(): AdminUserSummary[] {
  const ovRows = db.query('SELECT user_id, status, updated_at FROM admin_user_overrides').all() as Array<{
    user_id: string; status: string; updated_at: string;
  }>;
  const overrides = new Map(ovRows.map((r) => [r.user_id, { status: (r.status === 'SUSPENDIDO' ? 'SUSPENDIDO' : 'ACTIVO') as 'ACTIVO' | 'SUSPENDIDO', updatedAt: r.updated_at }]));

  const compRows = db
    .query("SELECT user_id, COUNT(*) as c, MIN(created_at) as first_at FROM companies WHERE user_id IS NOT NULL AND user_id != 'demo' GROUP BY user_id")
    .all() as Array<{ user_id: string; c: number; first_at: string }>;
  const countsMap = new Map(compRows.map((r) => [r.user_id, { count: Number(r.c), firstAt: r.first_at }]));

  const users: AdminUserSummary[] = [{
    id: SUPERADMIN_ID,
    email: 'hlopezb@gmail.com',
    fullName: 'Hector Lopez',
    provider: 'google',
    isSuperAdmin: true,
    createdAt: SUPERADMIN_CREATED,
    lastSignInAt: new Date().toISOString(),
    companiesCount: countsMap.get(SUPERADMIN_ID)?.count ?? 0,
    status: overrides.get(SUPERADMIN_ID)?.status ?? 'ACTIVO'
  }];

  const extraIds = new Set<string>([...countsMap.keys(), ...overrides.keys()]);
  extraIds.delete(SUPERADMIN_ID);
  for (const uid of extraIds) {
    const ov = overrides.get(uid);
    const comp = countsMap.get(uid);
    users.push({
      id: uid,
      email: uid.includes('@') ? uid : `${uid}@librepaq.local`,
      fullName: 'Usuario Registrado',
      provider: 'email',
      isSuperAdmin: false,
      createdAt: comp?.firstAt ?? ov?.updatedAt ?? new Date().toISOString(),
      companiesCount: comp?.count ?? 0,
      status: ov?.status ?? 'ACTIVO'
    });
  }
  return users;
}

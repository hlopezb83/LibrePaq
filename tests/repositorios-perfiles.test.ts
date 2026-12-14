import { expect, test } from 'bun:test';
import { db } from '../src/server/connection';
import { resolveCallerPlatformRoleRepo, collectHealthCandidates, type AlertCandidate } from '../src/server/repositories/admin-enterprise.helpers';
import { withBooks } from './repositorios-escenarios';
import { getAdminSatHealthRepo } from '../src/server/repositories/admin.repo';
import { hasOnlyReadOnlyMembershipsRepo, inviteWorkspaceMemberRepo, acceptPendingInvitesRepo }
  from '../src/server/repositories/workspace-members.repo';
import { adminUserExistsRepo, setAdminUserStatusRepo, saveBroadcastRepo, getActiveBroadcastRepo,
  recordAdminAuditLogRepo, type SaveBroadcastInput, type RecordAuditLogInput } from '../src/server/repositories/admin-ops.repo';

test('Usuarios de plataforma conservan el rol de soporte y solo un perfil permitido se puede suspender', () => {
  db.exec('SAVEPOINT perfiles_prueba');
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS user_profiles (
      id TEXT PRIMARY KEY, email TEXT, platform_role TEXT, is_superadmin INTEGER DEFAULT 0, status TEXT
    )`);
    const profile = db.prepare('INSERT INTO user_profiles (id,email,platform_role,status) VALUES (?,?,?,?)');
    profile.run('perfil-revision', 'revision@example.invalid', 'SUPPORT_READONLY', 'ACTIVO');
    profile.run('perfil-plataforma', 'plataforma@example.invalid', 'SUPERADMIN', 'ACTIVO');
    const resolve = () => resolveCallerPlatformRoleRepo('perfil-revision', 'revision@example.invalid');
    expect(adminUserExistsRepo('perfil-revision')).toBe(true);
    expect(resolve()).toBe('SUPPORT_READONLY');
    expect(resolveCallerPlatformRoleRepo('', 'REVISION@example.invalid')).toBe('SUPPORT_READONLY');
    expect(() => setAdminUserStatusRepo('perfil-plataforma', 'SUSPENDIDO', 'operador@example.invalid')).toThrow('SuperAdmin');
    setAdminUserStatusRepo('perfil-revision', 'SUSPENDIDO', 'operador@example.invalid');
    expect(resolve()).toBe('NONE');
    setAdminUserStatusRepo('perfil-revision', 'ACTIVO', 'operador@example.invalid');
    expect(resolve()).toBe('SUPPORT_READONLY');
  } finally {
    db.exec('ROLLBACK TO perfiles_prueba');
    db.exec('RELEASE perfiles_prueba');
  }
});
test('Un permiso de consulta sólo tiene efecto al aceptar la invitación, sin heredar otro despacho', () => {
  db.exec('SAVEPOINT membresias_prueba');
  try {
    const id = 'lector-' + crypto.randomUUID();
    const email = id + '@example.invalid';
    withBooks(company => {
      inviteWorkspaceMemberRepo({ workspaceId: 'ws_demo', email, role: 'CLIENTE_LECTURA', companyIds: [company.id] });
      expect(hasOnlyReadOnlyMembershipsRepo(id, email)).toBe(false);
      expect(acceptPendingInvitesRepo(id, email).acceptedCount).toBe(1);
      expect(hasOnlyReadOnlyMembershipsRepo(id, email)).toBe(true);
      inviteWorkspaceMemberRepo({ workspaceId: 'contable-' + id, email, role: 'CONTADOR' });
      expect(acceptPendingInvitesRepo(id, email).acceptedCount).toBe(1);
      expect(hasOnlyReadOnlyMembershipsRepo(id, email)).toBe(false);
    });
  } finally {
    db.exec('ROLLBACK TO membresias_prueba');
    db.exec('RELEASE membresias_prueba');
  }
});

test('El aviso interno y su acuse conservan título, destinatario y autor en SQLite', () => {
  db.exec('SAVEPOINT aviso_prueba');
  try {
    const notice: SaveBroadcastInput = { title: ' Laboratorio ', message: ' Sólo datos de prueba ', type: 'info' };
    const actorEmail = 'equipo@example.invalid';
    const item = saveBroadcastRepo(notice, actorEmail);
    expect(getActiveBroadcastRepo()).toMatchObject({ id: item.id, title: 'Laboratorio', message: 'Sólo datos de prueba' });
    const entry: RecordAuditLogInput = { actorEmail, targetId: item.id, action: 'READ_BROADCAST', targetType: 'broadcast' };
    expect(recordAdminAuditLogRepo(entry)).toMatchObject(entry);
  } finally {
    db.exec('ROLLBACK TO aviso_prueba');
    db.exec('RELEASE aviso_prueba');
  }
});

test('El panel y las alertas de vigencia concuerdan sin exponer los archivos del certificado', () => {
  withBooks(company => {
    const now = Date.now();
    const expiration = new Date(now + 7 * 86400000).toISOString();
    db.prepare(`INSERT INTO fiel_credentials (
      company_id,rfc_titular,nombre_titular,numero_serie,valid_from,valid_to,
      sha1_fingerprint,cer_base64,key_base64,private_key_pem,updated_at
    ) VALUES (?,?,?,?,?,?,'','','','',?)`).run(
      company.id, company.rfc, company.name, '123', '2025-01-01', expiration, new Date(now).toISOString());
    const upcoming: AlertCandidate[] = collectHealthCandidates(now);
    const alert = upcoming.find(row => row.category === 'fiel_expiry' && row.targetId === company.id);
    const detail = getAdminSatHealthRepo().expiringFiels.find(item => item.companyId === company.id);
    expect(alert?.metadata.daysRemaining).toBe(7);
    expect(detail).toMatchObject({ daysRemaining: 7, rfcTitular: company.rfc });
    expect(detail).not.toHaveProperty('private_key_pem');
  });
});

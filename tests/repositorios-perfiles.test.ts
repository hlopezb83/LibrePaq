import { expect, test } from 'bun:test';
import { db } from '../src/server/connection';
import { resolveCallerPlatformRoleRepo } from '../src/server/repositories/admin-enterprise.helpers';
import { adminUserExistsRepo, setAdminUserStatusRepo } from '../src/server/repositories/admin-ops.repo';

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

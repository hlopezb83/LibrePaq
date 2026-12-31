import { expect, test } from 'bun:test';
import { api } from '../src/server/api';
import { db, ensureDatabaseInitialized } from '../src/server/db';
import { createCompanyRecord } from '../src/server/repositories/companies.repo';
import { addBankStatementLinesTransaction } from '../src/server/repositories/bank.repo';
import { insertForeignNoCfdiRecord } from '../src/server/repositories/cfdi-batch.repo';
import { createFixedAssetRecord } from '../src/server/repositories/fixed-assets.repo';
import { getThirdPartiesByCompany } from '../src/server/repositories/third-parties.repo';
import { inviteWorkspaceMemberRepo } from '../src/server/repositories/workspace-members.repo';
import { companiesRoutes } from '../src/server/routes/companies.routes';
import { workspaceMembersRoutes } from '../src/server/routes/workspace-members.routes';
import { account, book } from './repositorios-escenarios';

function escenario() {
  const userId = 'titular-por-registro';
  const company = createCompanyRecord({
    userId, name: 'Operación local', rfc: 'EPL260101A11', regimenFiscal: '601', codigoPostal: '06600',
    currentYear: 2026, currentPeriod: 10, catalogPreset: 'SAT_STANDARD'
  });
  const member = inviteWorkspaceMemberRepo({
    workspaceId: userId, email: 'auxiliar@example.invalid', role: 'AUXILIAR', invitedBy: userId
  });
  db.prepare("UPDATE workspace_members SET user_id = 'aux-local', status = 'ACTIVO' WHERE id = ?").run(member.id);
  const bank = account(company, '102');
  const entry = book(company, '102', '401', 116);
  const line = addBankStatementLinesTransaction(company, bank.id, [
    { fecha: '2026-10-08', referencia: 'SPEI', descripcion: 'Servicio', abonoBanco: 116 }
  ])!.statementLines[0]!;
  const invoice = insertForeignNoCfdiRecord(company, {
    companyId: company.id, isForeignNoCfdi: true, country: 'USA', taxId: 'TEST-73', numFactExt: '001',
    counterpartyName: 'Carga', conceptoPrincipal: 'Flete', subtotal: 100, moneda: 'USD', tipoCambio: 18, fecha: '2026-10-08'
  });
  const thirdParty = getThirdPartiesByCompany(company.id).find(row => row.nombre === 'Carga')!;
  const asset = createFixedAssetRecord(company.id, {
    codigo: 'EQ-10', nombre: 'Equipo', categoria: 'COMPUTO_30', fechaAdquisicion: '2026-10-01',
    montoOriginalInversion: 1234, tasaAnualPct: 30
  }, { userId }).assets[0]!;
  return [
    ['accounts', bank.id, 'Cuenta no encontrada.', ['PUT', 'DELETE']],
    ['cfdis', invoice.id, 'CFDI no encontrado en el ADD.', ['DELETE', 'POST /auto-poliza', 'POST /verify-sat']],
    ['fixed-assets', asset.id, 'Activo fijo no encontrado.', ['PUT', 'POST /baja', 'DELETE']],
    ['third-parties', thirdParty.id, 'Tercero no encontrado.', ['DELETE']],
    ['polizas', entry.id, 'Póliza no encontrada', ['PUT', 'PATCH /review-status', 'DELETE']],
    ['bank-reconciliation', line.id, 'Línea bancaria no encontrada',
      ['POST /create-poliza', 'POST /unmatch', 'POST /manual-match', 'DELETE']]
  ] as const;
}

test('Las escrituras locales respetan la empresa del registro, el nivel de acceso y el error de cada recurso', async () => {
  ensureDatabaseInitialized();
  db.exec('SAVEPOINT permisos_locales');
  try {
    const rows = escenario();
    const changes = db.prepare('SELECT total_changes() AS n');
    const before = changes.get();
    for (const [path, id, missing, operations] of rows) {
      for (const operation of operations) {
        const [method, action = ''] = operation.split(' ');
        async function rejected(record: string, actor: string, status: number, error: string) {
          const response = await api.request('/api/' + path + '/' + record + action, {
            method, headers: { 'Content-Type': 'application/json', 'X-User-Id': actor }, body: '{}'
          });
          expect([response.status, await response.json()]).toEqual([status, { error }]);
          expect(changes.get()).toEqual(before);
        }
        await rejected('ausente', 'titular-por-registro', 404, missing);
        await rejected(id, 'sin-acceso-local', 403, 'No tienes autorización sobre esta empresa');
        if (path !== 'bank-reconciliation' && path !== 'polizas') {
          await rejected(id, 'aux-local', 403, 'Tu rol (AUXILIAR) requiere nivel mínimo CONTADOR.');
        }
      }
    }
    for (const [path, id] of rows) {
      if (path !== 'polizas' && path !== 'bank-reconciliation') continue;
      const remove = () => api.request('/api/' + path + '/' + id, {
        method: 'DELETE', headers: { 'X-User-Id': 'aux-local' }
      });
      if (path === 'polizas') {
        const locked = await remove();
        expect(locked.status).toBe(400);
        expect(await locked.json()).toEqual({
          error: 'POLIZA_APPROVED_LOCKED: Una póliza APROBADA no puede ser editada ni eliminada por un Auxiliar.'
        });
        expect(changes.get()).toEqual(before);
        db.prepare("UPDATE polizas SET review_status='BORRADOR' WHERE id=?").run(id);
      }
      const first = await remove();
      expect(await first.json()).toMatchObject({ deleted: true });
      expect(first.status).toBe(200);
      expect((await remove()).status).toBe(404);
    }
  } finally {
    db.exec('ROLLBACK TO permisos_locales; RELEASE permisos_locales');
  }
});

test('Una suspensión detiene la consulta y el soporte de lectura no modifica empresas ni membresías', async () => {
  ensureDatabaseInitialized();
  db.exec('SAVEPOINT niveles_locales');
  try {
    const add = db.prepare(`INSERT INTO admin_user_overrides (user_id, status, platform_role, updated_at, updated_by)
      VALUES (?, ?, ?, '2026-10-01', 'prueba')`);
    add.run('suspendido-local', 'SUSPENDIDO', null);
    add.run('consulta-local', 'ACTIVO', 'SUPPORT_READONLY');
    const changes = db.prepare('SELECT total_changes() AS n');
    const before = changes.get();
    const headers = { 'X-User-Id': 'suspendido-local' };
    for (const [router, path] of [
      [api, '/api/companies'], [companiesRoutes, '/companies'], [workspaceMembersRoutes, '/workspaces/empresa/members']
    ] as const) {
      const response = await router.request(path, { headers });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: 'USER_SUSPENDED: Tu cuenta ha sido suspendida por un administrador.' });
    }
    headers['X-User-Id'] = 'consulta-local';
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await api.request('/api/companies/empresa', { method, headers });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: 'Tu rol SUPPORT_READONLY es de solo lectura y no permite realizar modificaciones.'
      });
    }
    const invite = await workspaceMembersRoutes.request('/workspaces/empresa/members/invite', { method: 'POST', headers });
    expect(invite.status).toBe(403);
    expect(await invite.json()).toEqual({
      error: 'Tu rol SUPPORT_READONLY es de solo lectura y no permite modificar membresías ni bitácora.'
    });
    expect(changes.get()).toEqual(before);
  } finally {
    db.exec('ROLLBACK TO niveles_locales; RELEASE niveles_locales');
  }
});

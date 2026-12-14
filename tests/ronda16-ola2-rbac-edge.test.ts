import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  assignCompanyAccess,
  escapeLikePattern,
  guardSocioSelfChange,
  isReadOnlySupport,
  MUTATING_ACTIONS,
  normalizeCompanyIds,
  resolveRoleOverride
} from '../supabase/functions/workspace-invites/member-guards';
import { resolveEffectiveCompanyRole } from '../supabase/functions/_shared/admin-edge-auth';

type SupabaseClient = Parameters<typeof assignCompanyAccess>[0];

const ROOT = path.resolve(import.meta.dir, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

interface RpcCall {
  fn: string;
  args: Record<string, unknown>;
}

function makeRpcClient(rpcError: { code?: string; message: string } | null) {
  const calls: RpcCall[] = [];
  const ops: string[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return { data: rpcError ? null : 2, error: rpcError };
    },
    from: (table: string) => ({
      delete: () => ({
        eq: async () => {
          ops.push(`delete:${table}`);
          return { error: null };
        }
      }),
      insert: async (rows: unknown[]) => {
        ops.push(`insert:${table}:${rows.length}`);
        return { error: null };
      }
    })
  } as unknown as SupabaseClient;
  return { client, calls, ops };
}

describe('Ronda 16 Ola 2 — RBAC edge (workspace-invites, extract-*)', () => {
  test('1. SUPPORT_READONLY queda bloqueado en todas las acciones mutantes', () => {
    expect(isReadOnlySupport({ isSupport: true, isSuper: false })).toBe(true);
    expect(isReadOnlySupport({ isSupport: true, isSuper: true })).toBe(false);
    expect(isReadOnlySupport({ isSupport: false, isSuper: false })).toBe(false);
    for (const a of [
      'INVITE_MEMBER',
      'UPDATE_MEMBER_ROLE',
      'REVOKE_MEMBER',
      'ASSIGN_COMPANY_ACCESS',
      'ACCEPT_PENDING_INVITES',
      'RECORD_COMPANY_AUDIT'
    ]) {
      expect(MUTATING_ACTIONS.has(a)).toBe(true);
    }
    expect(MUTATING_ACTIONS.has('LIST_MEMBERS')).toBe(false);
    const idx = read('supabase/functions/workspace-invites/index.ts');
    expect(idx).toContain('MUTATING_ACTIONS.has(action) && isReadOnlySupport(ctx)');
    expect(read('supabase/functions/workspace-invites/helpers.ts')).toContain('if (ctx.isSupport) return false;');
  });

  test('2. roleOverride es null para CLIENTE_LECTURA y válido solo para roles conocidos', () => {
    expect(resolveRoleOverride('CLIENTE_LECTURA', 'SOCIO')).toBeNull();
    expect(resolveRoleOverride('cliente_lectura', 'CONTADOR')).toBeNull();
    expect(resolveRoleOverride('AUXILIAR', 'contador')).toBe('CONTADOR');
    expect(resolveRoleOverride('AUXILIAR', 'ROOT')).toBeNull();
    expect(resolveRoleOverride('AUXILIAR', undefined)).toBeNull();
  });

  test('3. escapeLikePattern neutraliza %, _ y \\ y normalizeCompanyIds deduplica', () => {
    expect(escapeLikePattern('a_b%c\\d@x.mx')).toBe('a\\_b\\%c\\\\d@x.mx');
    expect(normalizeCompanyIds([' c1 ', 'c1', '', 5, 'c2'])).toEqual(['c1', 'c2']);
    expect(normalizeCompanyIds('c1')).toEqual([]);
    const auditSrc = read('supabase/functions/workspace-invites/audit-handlers.ts');
    const handlersSrc = read('supabase/functions/workspace-invites/handlers.ts');
    expect(auditSrc).toContain(".ilike('email', escapeLikePattern(ctx.email))");
    expect(handlersSrc).toContain(".ilike('email', escapeLikePattern(email))");
  });

  test('4. SOCIO no puede auto-revocarse, auto-degradarse ni auto-restringirse', () => {
    const ctx = { userId: 'u1', email: 'socio@x.mx' };
    const self = { user_id: 'u1', email: 'socio@x.mx', role: 'SOCIO' };
    const selfByEmail = { user_id: null, email: 'SOCIO@x.mx', role: 'SOCIO' };
    const other = { user_id: 'u2', email: 'otro@x.mx', role: 'SOCIO' };
    expect(guardSocioSelfChange(self, ctx, 'REVOKE')).toContain('revocar');
    expect(guardSocioSelfChange(self, ctx, 'DEMOTE')).toContain('degradar');
    expect(guardSocioSelfChange(selfByEmail, ctx, 'RESTRICT')).toContain('restringir');
    expect(guardSocioSelfChange(other, ctx, 'REVOKE')).toBeNull();
    expect(guardSocioSelfChange({ ...self, role: 'CONTADOR' }, ctx, 'REVOKE')).toBeNull();
  });

  test('5. assignCompanyAccess usa la RPC atómica y propaga errores mapeados', async () => {
    const ok = makeRpcClient(null);
    const res = await assignCompanyAccess(ok.client, {
      workspaceId: 'ws1',
      member: { id: 'mem1', user_id: 'u9' },
      companyIds: ['c1'],
      roleOverride: null,
      nowIso: '2026-01-01T00:00:00Z'
    });
    expect(res).toEqual({ ok: true });
    expect(ok.calls[0]?.fn).toBe('assign_company_access_atomic');
    expect(ok.calls[0]?.args).toEqual({
      p_workspace_id: 'ws1',
      p_member_id: 'mem1',
      p_company_ids: ['c1'],
      p_role_override: null
    });
    expect(ok.ops).toEqual([]);

    const mismatch = makeRpcClient({ message: 'COMPANY_WORKSPACE_MISMATCH: 1 empresa(s)' });
    const bad = await assignCompanyAccess(mismatch.client, {
      workspaceId: 'ws1',
      member: { id: 'mem1' },
      companyIds: ['c1'],
      roleOverride: null,
      nowIso: 'x'
    });
    expect(bad).toMatchObject({ ok: false, status: 403 });
    expect(mismatch.ops).toEqual([]);
  });

  test('6. assignCompanyAccess cae al flujo delete+insert si la RPC aún no existe', async () => {
    const missing = makeRpcClient({ code: 'PGRST202', message: 'Could not find the function public.assign_company_access_atomic' });
    const res = await assignCompanyAccess(missing.client, {
      workspaceId: 'ws1',
      member: { id: 'mem1', user_id: null },
      companyIds: ['c1', 'c2'],
      roleOverride: 'CONTADOR',
      nowIso: '2026-01-01T00:00:00Z'
    });
    expect(res).toEqual({ ok: true });
    expect(missing.ops).toEqual(['delete:company_member_access', 'insert:company_member_access:2']);
  });

  test('7. resolveEffectiveCompanyRole exige mismo workspace y CLIENTE_LECTURA ignora role_override', async () => {
    const companies = [{ id: 'comp1', user_id: 'owner', organization_id: 'ws_a' }];
    const members = [
      { id: 'm_ok', workspace_id: 'ws_a', user_id: 'u_cl', email: 'cl@x.mx', role: 'CLIENTE_LECTURA', status: 'ACTIVO', access_scope: 'RESTRICTED' },
      { id: 'm_other', workspace_id: 'ws_b', user_id: 'u_x', email: 'x@x.mx', role: 'CONTADOR', status: 'ACTIVO', access_scope: 'RESTRICTED' }
    ];
    const access = [
      { id: 'a1', company_id: 'comp1', member_id: 'm_ok', role_override: 'SOCIO' },
      { id: 'a2', company_id: 'comp1', member_id: 'm_other', role_override: null }
    ];
    const sb = {
      from(table: string) {
        const filters: Array<[string, unknown]> = [];
        const b = {
          select: () => b,
          eq: (c: string, v: unknown) => (filters.push([c, v]), b),
          in: () => b,
          maybeSingle: async () => ({ data: table === 'companies' ? companies[0] : null, error: null }),
          then: (resolve: (v: { data: unknown[]; error: null }) => void) => {
            const src = table === 'workspace_members' ? members : table === 'company_member_access' ? access : [];
            resolve({
              data: src.filter((r) => filters.every(([c, v]) => (r as Record<string, unknown>)[c] === v)),
              error: null
            });
          }
        };
        return b;
      }
    } as unknown as SupabaseClient;

    const cl = await resolveEffectiveCompanyRole(sb, 'comp1', 'u_cl', 'cl@x.mx');
    expect(cl.role).toBe('CLIENTE_LECTURA');
    expect(cl.canWrite).toBe(false);
    const cross = await resolveEffectiveCompanyRole(sb, 'comp1', 'u_x', 'x@x.mx');
    expect(cross.role).toBeNull();
  });

  test('8. extract-bank-statement y extract-csf bloquean SUPPORT_READONLY / solo lectura y el cliente envía companyId', () => {
    const bank = read('supabase/functions/extract-bank-statement/index.ts');
    expect(bank).toContain('authenticateActiveUser');
    expect(bank).toContain("authorizeCompanyRole(adminClient, auth, companyId, 'AUXILIAR')");
    expect(bank).toContain("fail('INVALID_INPUT', 'companyId requerido')");
    const csf = read('supabase/functions/extract-csf/index.ts');
    expect(csf).toContain("auth.platformRole === 'SUPPORT_READONLY'");
    expect(csf).toContain('hasOnlyReadOnlyMemberships');
    expect(read('src/lib/supabase/supabase-bank-n1.ts')).toContain("from './supabase-bank-pdf'");
    const client = read('src/lib/supabase/supabase-bank-pdf.ts');
    expect(client).toContain('{ body: { companyId, data, mimeType } }');
    expect(client).not.toContain('_companyId');
  });
});

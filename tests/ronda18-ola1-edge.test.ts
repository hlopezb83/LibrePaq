import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { handleCheck69B, type Check69BPayload } from '../supabase/functions/sat-status-verify/handlers';
import {
  assertCompaniesBelongToWorkspace,
  type CallerContext
} from '../supabase/functions/workspace-invites/helpers';

const ROOT = path.resolve(import.meta.dir, '..');
const readRepoFile = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeCheck69BSupabase(efosRows: Array<Record<string, unknown>> = []) {
  const updatedThirdParties: Array<{ companyId: unknown; rfcs: unknown }> = [];
  const client = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let mode: 'select' | 'update' = 'select';
      const builder = {
        select: () => builder,
        update: () => {
          mode = 'update';
          return builder;
        },
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          return builder;
        },
        in: (col: string, val: unknown) => {
          filters.push([col, val]);
          return builder;
        },
        then: (resolve: (res: { data: Array<Record<string, unknown>>; error: null }) => unknown) => {
          if (mode === 'update' && table === 'third_parties') {
            const companyId = filters.find(([c]) => c === 'company_id')?.[1];
            const rfcs = filters.find(([c]) => c === 'rfc')?.[1];
            updatedThirdParties.push({ companyId, rfcs });
            return Promise.resolve({
              data: [{ id: 'tp-1', rfc: 'AAA010101AAA', estatus_69b: 'DEFINITIVO_EFOS' }],
              error: null
            }).then(resolve);
          }
          return Promise.resolve({
            data: table === 'sat_efos_69b' ? efosRows : [],
            error: null
          }).then(resolve);
        }
      };
      return builder;
    }
  } as unknown as SupabaseClient;

  return { client, updatedThirdParties };
}

function makeCompaniesSupabase(companies: Array<{ id: string; user_id: string | null; organization_id: string | null }>) {
  return {
    from(table: string) {
      let inIds: string[] = [];
      const builder = {
        select: () => builder,
        in: (_col: string, ids: string[]) => {
          inIds = ids;
          return builder;
        },
        then: (resolve: (res: { data: unknown[]; error: null }) => unknown) => {
          const data = table === 'companies' ? companies.filter((c) => inIds.includes(c.id)) : [];
          return Promise.resolve({ data, error: null }).then(resolve);
        }
      };
      return builder;
    }
  } as unknown as SupabaseClient;
}

describe('Ronda 18 Ola 1 — Security Edge Functions (CR-01, ME-06)', () => {
  test('1. [CR-01] sat-status-verify rechaza companyId como arreglo (400) y normaliza string válido', async () => {
    const { client, updatedThirdParties } = makeCheck69BSupabase([
      { rfc: 'AAA010101AAA', nombre: 'EFOS SA', situacion: 'DEFINITIVO' }
    ]);

    const resArray = await handleCheck69B(
      client,
      { action: 'CHECK_69B', companyId: ['comp-1'] as unknown as string, rfcs: ['AAA010101AAA'] },
      { 'Content-Type': 'application/json' }
    );
    expect(resArray.status).toBe(400);
    const bodyArray = (await resArray.json()) as { ok: boolean; error: string };
    expect(bodyArray).toEqual({ ok: false, error: 'companyId inválido' });
    expect(updatedThirdParties).toHaveLength(0);

    const resNumber = await handleCheck69B(
      client,
      { action: 'CHECK_69B', companyId: 123 as unknown as string, rfcs: ['AAA010101AAA'] },
      { 'Content-Type': 'application/json' }
    );
    expect(resNumber.status).toBe(400);
    expect(updatedThirdParties).toHaveLength(0);

    const resValid = await handleCheck69B(
      client,
      { action: 'CHECK_69B', companyId: '  comp-1  ', rfcs: ['AAA010101AAA'] } as Check69BPayload,
      { 'Content-Type': 'application/json' }
    );
    expect(resValid.status).toBe(200);
    expect(updatedThirdParties).toEqual([{ companyId: 'comp-1', rfcs: ['AAA010101AAA'] }]);

    const indexSrc = readRepoFile('supabase/functions/sat-status-verify/index.ts');
    expect(indexSrc).toContain("if (payload?.companyId !== undefined && typeof payload.companyId !== 'string')");
    expect(indexSrc).toContain("return jsonResponse({ ok: false, error: 'companyId inválido' }, 400, headers)");
    expect(indexSrc).toContain("const normalizedCompanyId = typeof payload?.companyId === 'string' ? payload.companyId.trim() : ''");
    expect(indexSrc).toContain("authorizeCompanyRole(supabase, auth, normalizedCompanyId, 'AUXILIAR')");
    expect(indexSrc).toContain('companyId: normalizedCompanyId || undefined');
  });

  test('2. [ME-06] assertCompaniesBelongToWorkspace bloquea empresas cross-workspace aunque uid === ctx.userId', async () => {
    const sb = makeCompaniesSupabase([
      { id: 'c_other_org', user_id: 'usr_socio', organization_id: 'ws_other' },
      { id: 'c_orphan_personal', user_id: 'usr_socio', organization_id: null },
      { id: 'c_target_org', user_id: 'usr_owner', organization_id: 'ws_target' },
      { id: 'c_owner_legacy', user_id: 'owner123456', organization_id: null }
    ]);

    const socioCtx: CallerContext = {
      userId: 'usr_socio',
      email: 'socio@despacho.mx',
      suspended: false,
      isSuper: false,
      isSupport: false,
      profileWorkspaceId: 'ws_target',
      defaultWsId: 'ws_usr_soci'
    };

    const errOtherOrg = await assertCompaniesBelongToWorkspace(sb, 'ws_target', ['c_other_org'], socioCtx);
    expect(errOtherOrg).toContain('No tienes autorización');

    const errOrphanPersonal = await assertCompaniesBelongToWorkspace(sb, 'ws_target', ['c_orphan_personal'], socioCtx);
    expect(errOrphanPersonal).toContain('No tienes autorización');

    expect(await assertCompaniesBelongToWorkspace(sb, 'ws_target', ['c_target_org'], socioCtx)).toBeNull();
    expect(await assertCompaniesBelongToWorkspace(sb, 'ws_owner123', ['c_owner_legacy'], socioCtx)).toBeNull();
  });

  test('3. [ME-06] workspace-invites INVITE_MEMBER usa assignCompanyAccess (assign_company_access_atomic)', () => {
    const invitesSrc = readRepoFile('supabase/functions/workspace-invites/handlers.ts');
    const inviteSection = invitesSrc.slice(
      invitesSrc.indexOf('async function handleInviteMember('),
      invitesSrc.indexOf('async function handleUpdateMemberRole(')
    );
    expect(inviteSection).toContain('assignCompanyAccess(supabase,');
    expect(inviteSection).not.toContain(".from('company_member_access').delete()");
    expect(inviteSection).not.toContain(".from('company_member_access').insert(");

    const guardsSrc = readRepoFile('supabase/functions/workspace-invites/member-guards.ts');
    expect(guardsSrc).toContain("supabase.rpc('assign_company_access_atomic'");
  });
});

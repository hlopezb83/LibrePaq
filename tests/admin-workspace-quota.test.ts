import { describe, expect, spyOn, test } from 'bun:test';
import { supabase } from '../src/lib/supabase';
import { supabaseAdminEnterpriseApi as admin } from '../src/lib/supabase/supabase-admin-enterprise';

const row = {
  workspace_id: 'ws_prueba',
  plan_tier: 'PRO',
  max_companies: 15,
  max_cfdis_per_month: 1200,
  max_storage_mb: 1024
};

async function readQuota(data: unknown, error: unknown = null) {
  if (!supabase) throw new Error('Se requiere el cliente simulado de pruebas');
  const from = spyOn(supabase, 'from').mockImplementation(((table: string) => {
    expect(table).toBe('workspace_quotas');
    return {
      select: () => ({
        eq: async (column: string, id: string) => {
          expect([column, id]).toEqual(['workspace_id', row.workspace_id]);
          return { data, error };
        }
      })
    };
  }) as never);
  try {
    return await admin.getWorkspaceQuota(row.workspace_id);
  } finally {
    from.mockRestore();
  }
}

describe('Cuotas del despacho en Administración', () => {
  test('una lectura denegada o incompleta nunca propone el plan gratuito', async () => {
    await expect(readQuota([], { code: '42501' })).rejects.toThrow('consultar la cuota');
    await expect(readQuota(null)).rejects.toThrow('consultar la cuota');
    await expect(readQuota([{ ...row, max_companies: null }])).rejects.toThrow('verificar la cuota');
  });

  test('rechaza registros ambiguos o de otro despacho', async () => {
    await expect(readQuota([row, row])).rejects.toThrow('verificar la cuota');
    await expect(readQuota([{ ...row, workspace_id: 'ws_otro' }])).rejects.toThrow('verificar la cuota');
  });

  test('una lectura exitosa sin registro mantiene la cuota base', async () => {
    expect(await readQuota([])).toMatchObject({
      workspaceId: row.workspace_id, planTier: 'FREE', maxCompanies: 3, maxCfdisPerMonth: 500, maxStorageMb: 250
    });
  });

  test('conserva el plan y los límites personalizados al recuperar la lectura', async () => {
    expect(await readQuota([row])).toMatchObject({
      workspaceId: row.workspace_id, planTier: 'PRO', maxCompanies: 15, maxCfdisPerMonth: 1200, maxStorageMb: 1024
    });
  });
});

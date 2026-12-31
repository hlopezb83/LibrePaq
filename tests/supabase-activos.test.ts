import { expect, test } from 'bun:test';
import { withLocalQueries } from './supabase-lecturas-locales';
import { supabaseFiscalAndAssets as fiscal } from '../src/lib/supabase/supabase-fiscal-assets';
import { applySupabaseAssetPostDepreciationUpdates, executeSupabaseFixedAssetUpdate }
  from '../src/lib/supabase/supabase-fiscal-assets-dep';
import type { FixedAssetRecord } from '../src/shared/types';

const companyId = 'empresa';
const asset: FixedAssetRecord = {
    id:'fa',companyId:companyId,codigo:'U1',nombre:'Vehículo',categoria:'TRANSPORTE_25',
    fechaAdquisicion:'2025-01-01',cfdiUuid:'A',montoOriginalInversion:500000,tasaAnualPct:25,
    mesesDepreciadosPrevios:0,inpcAdquisicion:138.726,inpcMedioPeriodo:140.405,cuentaActivoCode:'156-01-001',
    cuentaDepAcumCode:'171-01-001',cuentaGastoDepCode:'601-01-006',estatus:'ACTIVO',createdAt:'2025-01-01',
  };
const row = { id: asset.id, company_id: companyId, estatus:'ACTIVO', codigo:asset.codigo,
  monto_original_inversion:1000, tasa_anual_pct:25, fecha_adquisicion:asset.fechaAdquisicion };

test('editar el activo valida INPC y periodos, y respeta los centavos al calcular su estado', async () => {
  const writes: Record<string,unknown>[] = [];
  const calls: URL[] = [];
  await withLocalQueries((url,init) => {
    if (url.pathname.endsWith('period_locks')) calls.push(url);
    if (url.pathname.endsWith('fixed_assets')) {
      if (init?.method === 'PATCH') writes.push(JSON.parse(String(init?.body)));
      return Response.json([row]);
    }
    return Response.json([]);
  }, async () => {
    await expect(executeSupabaseFixedAssetUpdate('fa',{ inpcAdquisicion:0 })).rejects.toThrow('adquisición');
    await expect(executeSupabaseFixedAssetUpdate('fa',{ inpcMedioPeriodo:0 })).rejects.toThrow('medio del periodo');
    const result = await executeSupabaseFixedAssetUpdate('fa',{
      codigo:' u1 ', mesesDepreciadosPrevios:48, fechaBaja:'2026-11-30', precioVenta:175.88,
    },2026,12);
    expect(result).toEqual({ companyId,effYear:2026,effPeriod:12 });
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ codigo:'U1', precio_venta:175.88, estatus:'TOTALMENTE_DEPRECIADO' });
    expect(calls.some(u => u.searchParams.get('periodo') === 'eq.11')).toBe(true);
  });
});

test('editar los meses conserva una baja hasta recibir un estatus explícito', async () => {
  let estado = 'BAJA';
  const cambios: string[] = [];
  await withLocalQueries((url, init) => {
    if (!url.pathname.endsWith('/fixed_assets')) return Response.json([]);
    if (init?.method === 'PATCH') {
      estado = JSON.parse(String(init.body)).estatus;
      cambios.push(estado);
      return new Response(null, { status: 204 });
    }
    return Response.json([{ ...row, estatus: estado }]);
  }, async () => {
    await executeSupabaseFixedAssetUpdate('fa', { mesesDepreciadosPrevios: 48 });
    await executeSupabaseFixedAssetUpdate('fa', { mesesDepreciadosPrevios: 48, estatus: 'ACTIVO' });
    await executeSupabaseFixedAssetUpdate('fa', { mesesDepreciadosPrevios: 47 });
    await executeSupabaseFixedAssetUpdate('fa', { mesesDepreciadosPrevios: 48 });
    expect(cambios).toEqual(['BAJA', 'ACTIVO', 'ACTIVO', 'TOTALMENTE_DEPRECIADO']);
  });
});

test('si falla el segundo registro de depreciación se revierten los meses y la primera partida', async () => {
  const updates: number[] = [], deletes: URL[] = [];
  let recorded = 0;
  await withLocalQueries((url,init) => {
    if (init?.method === 'PATCH') updates.push(JSON.parse(String(init?.body)).meses_depreciados_previos);
    if (init?.method === 'DELETE') deletes.push(url);
    if (init?.method === 'POST' && ++recorded === 2)
      return Response.json({ code:'42501',message:'Depreciación denegada' }, { status:403 });
    return Response.json([]);
  }, async () => {
    const second = { ...asset, id:'fa2', codigo:'U2' };
    await expect(applySupabaseAssetPostDepreciationUpdates(companyId, [asset,second], new Set(['U1','U2']),
      { ejercicio:2025,periodo:12 },'pol')).rejects.toThrow('Depreciación denegada');
    expect(updates).toEqual([1,1,0,0]);
    expect(deletes).toHaveLength(1);
    expect(deletes[0]?.searchParams.get('asset_id')).toBe('in.(fa)');
    expect(deletes[0]?.searchParams.get('company_id')).toBe('eq.empresa');
  });
});

test('una reversión reactiva exclusivamente los activos incluidos en la póliza', async () => {
  const updates: Record<string,unknown>[] = [];
  await withLocalQueries((_url,init) => {
    if (init?.method === 'PATCH') updates.push(JSON.parse(String(init.body)));
    return Response.json([{ ...row, meses_depreciados_previos: 48, estatus: 'TOTALMENTE_DEPRECIADO' },
      { ...row, id:'otra', codigo:'U2' }]);
  }, async () => {
    await fiscal.revertDepreciationForPoliza(companyId, { id:'p', concepto:'Depreciación mensual activos fijos',
      origin:'MANUAL', movements:[{ id:'m', polizaId:'p', accountId:'a',accountCode:'101', accountName:'Activo',
        referencia:'DEP-U1', cfdiUuid:null, concepto:'Gasto', cargo:10, abono:0 }] });
    expect(updates).toEqual([{ meses_depreciados_previos:47, estatus:'ACTIVO' }]);
  });
});

test('la baja y las consultas de cartera no mezclan empresas', async () => {
  const deletes: URL[] = [];
  await withLocalQueries((url,init) => {
    if (init?.method === 'DELETE') deletes.push(url);
    if (url.pathname.endsWith('companies')) return Response.json([{ id: companyId, current_year:2026, current_period:12 }]);
    if (url.pathname.endsWith('fixed_assets')) return Response.json([row]);
    if (url.pathname.endsWith('third_parties')) return Response.json([{ id:'tp', company_id:companyId, rfc:'AAA010101AAA' }]);
    return Response.json([]);
  }, async () => {
    expect((await fiscal.getThirdParties(companyId))[0]?.companyId).toBe(companyId);
    expect((await fiscal.getFixedAssets(companyId)).assets[0]?.codigo).toBe(asset.codigo);
    expect((await fiscal.deleteThirdParty(companyId,'tp')).deleted).toBe(true);
    expect((await fiscal.deleteFixedAsset('fa')).deleted).toBe(true);
    expect(deletes.map(u => u.searchParams.get('company_id'))).toEqual(['eq.empresa','eq.empresa']);
  });
});

test('el candado se lee y se registra en la empresa y el periodo solicitados', async () => {
  const ids: string[] = [];
  await withLocalQueries((url,init) => {
    if (init?.method === 'POST') return Response.json(JSON.parse(String(init.body)));
    ids.push(url.searchParams.get('company_id') ?? '');
    return Response.json([{company_id:companyId, ejercicio:2026, periodo:11, is_locked:true}]);
  }, async () => {
    expect((await fiscal.getPeriodLock(companyId,2026,11)).isLocked).toBe(true);
    const opened = await fiscal.setPeriodLock({companyId, ejercicio:2026, periodo:11, isLocked:false, notes:'Revisión'});
    expect([opened.companyId,opened.ejercicio,opened.periodo,opened.isLocked,opened.notes]).toEqual([companyId,2026,11,false,'Revisión']);
    expect(ids).toEqual(['eq.empresa']);
  });
});

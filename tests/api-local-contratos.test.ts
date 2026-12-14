import { expect, test, spyOn } from 'bun:test';
import { adminApi } from '../src/lib/api/admin.api';
import { fiscalParamsApi as taxes, type UpdateFixedAssetApiPayload } from '../src/lib/api/fiscal-params.api';
import { polizasAndCfdiApi as entries } from '../src/lib/api/polizas-and-cfdi.api';

interface RequestLog {
  url: string;
  method: string;
  body?: unknown;
}

async function withRequests(check:(log:RequestLog[])=>Promise<void>){
  const log:RequestLog[]=[];
  const capture=async(...[input,init]:Parameters<typeof fetch>)=>{
    const url=String(input);
    expect(url.startsWith('/api/')).toBe(true);
    log.push({url,method:init?.method??'GET',body:typeof init?.body==='string'?JSON.parse(init.body):undefined});
    if(url.includes('invalido'))return Response.json({error:'Rechazado'}, {status:409});
    return Response.json({ok:true,deleted:false,closed:false});
  };
  const fetchSpy=spyOn(globalThis,'fetch').mockImplementation(Object.assign(capture,{preconnect:globalThis.fetch.preconnect}));
  try{await check(log);}finally{fetchSpy.mockRestore();}
}

test('Los filtros del directorio y las cuotas usan la URL del recurso correcto',()=>withRequests(async log=>{
  const quota={planTier:'PRO' as const,maxCompanies:2,maxCfdisPerMonth:1000,maxStorageMb:500};
  await adminApi.getAdminMetrics();
  await adminApi.getAdminCompanies();
  await adminApi.getAdminCompaniesPaginated({search:'A & B',page:2,fielFilter:'WITHOUT_FIEL'});
  await adminApi.getAdminUsers();
  await adminApi.getAdminUsersPaginated({pageSize:10,search:''});
  await adminApi.getWorkspaceQuota('despacho/1');
  await adminApi.upsertWorkspaceQuota('despacho/1',quota);
  expect(log.map(r=>r.method+' '+r.url)).toEqual([
    'GET /api/admin/metrics','GET /api/admin/companies',
    'GET /api/admin/companies/paginated?page=2&search=A+%26+B&fielFilter=WITHOUT_FIEL',
    'GET /api/admin/users','GET /api/admin/users/paginated?pageSize=10',
    'GET /api/admin/workspaces/despacho%2F1/quota','PUT /api/admin/workspaces/despacho%2F1/quota',
  ]);
  expect(log.at(-1)?.body).toEqual(quota);
  await expect(adminApi.getWorkspaceQuota('invalido')).rejects.toThrow();
}));

test('La bitácora y las alertas separan consulta y resolución',()=>withRequests(async log=>{
  const audit={action:'audit',targetType:'empresa',targetId:'demo'};
  await adminApi.getAdminAuditLogs();
  await adminApi.getAdminAuditLogsPaginated({page:1,search:'%?'});
  await adminApi.recordAdminAuditLog(audit);
  await adminApi.getAdminPlatformAlerts();
  await adminApi.runAdminHealthScan();
  await adminApi.updateAdminPlatformAlertStatus('a/b','resolved');
  expect(log.map(r=>r.method+' '+r.url)).toEqual([
    'GET /api/admin/audit-logs?limit=50','GET /api/admin/audit-logs/paginated?page=1&search=%25%3F',
    'POST /api/admin/audit-logs','GET /api/admin/alerts?status=ALL','POST /api/admin/alerts/scan',
    'PATCH /api/admin/alerts/a%2Fb/status',
  ]);
  expect(log[2]?.body).toEqual(audit);
  expect(log.at(-1)?.body).toEqual({status:'resolved'});
}));

test('Los activos y sus depreciaciones conservan empresa, importes y periodo al escribir',()=>withRequests(async log=>{
  const asset={companyId:'a',codigo:'equipo',categoria:'COMPUTO_30' as const,nombre:'Equipo',fechaAdquisicion:'2025-04-02',montoOriginalInversion:2500.01,tasaAnualPct:30};
  await taxes.getFixedAssets('a',2026,1);
  await taxes.createFixedAsset(asset);
  const patch:UpdateFixedAssetApiPayload={nombre:'Actualizado'};
  await taxes.updateFixedAsset('equipo/1',patch,2026,3);
  expect(await taxes.deleteFixedAsset('equipo/1')).toMatchObject({deleted:false});
  await taxes.generateDepreciationPoliza('a',2026,4);
  expect(log.map(r=>r.method+' '+r.url)).toEqual([
    'GET /api/fixed-assets?companyId=a&year=2026&period=1','POST /api/fixed-assets',
    'PUT /api/fixed-assets/equipo%2F1','DELETE /api/fixed-assets/equipo%2F1',
    'POST /api/fixed-assets/depreciation-poliza',
  ]);
  expect(log[1]?.body).toEqual(asset);
  expect(log[2]?.body).toEqual({nombre:'Actualizado',year:2026,period:3});
  expect(log[4]?.body).toEqual({companyId:'a',year:2026,period:4});
}));

test('Las pólizas preservan periodos y los acuses negativos del servidor',()=>withRequests(async log=>{
  await entries.getPolizas('a',2026,'ALL','id/1');
  await entries.getPolizas('a',2026,3);
  const p={companyId:'a',tipo:'DIARIO' as const,fecha:'2026-03-01',concepto:'Traslado',movements:[]};
  await entries.createPoliza(p);
  await entries.updatePoliza('id/1',{...p,concepto:'Comisión'});
  await entries.transitionPolizaReviewStatus('a','id/1','REVISADA');
  expect((await entries.deletePoliza('id/1')).deleted).toBe(false);
  expect((await entries.closeYearPoliza('a',false,2025)).closed).toBe(false);
  const change={companyId:'a',fromAccountId:'b',toAccountId:'c',ejercicio:2026};
  await entries.reclassifyAccountMovements(change);
  expect(log[0]?.url).toBe('/api/polizas?companyId=a&year=2026&period=ALL&polizaId=id%2F1');
  expect(log[1]?.url).toBe('/api/polizas?companyId=a&year=2026&period=3');
  expect(log[2]?.body).toEqual(p);
  expect(log[3]?.method).toBe('PUT');
  expect(log[4]).toEqual({url:'/api/polizas/id%2F1/review-status',method:'PATCH',body:{reviewStatus:'REVISADA'}});
  expect(log[6]?.body).toEqual({companyId:'a',switchToPeriod13:false,ejercicio:2025});
  expect(log[7]?.body).toEqual(change);
}));

test('Los parámetros locales de nómina y presentación se guardan sin HTTP',()=>withRequests(async log=>{
  const record=await taxes.getPayrollPeriodSettings('test',2025,3);
  expect(await taxes.savePayrollPeriodSettings(record)).toMatchObject({companyId:'test',ejercicio:2025,periodo:3});
  const branding=await taxes.loadDeliverableBranding('test');
  expect(await taxes.saveDeliverableBranding('test',branding)).toEqual({savedToCloud:false});
  expect(await taxes.saveDeliverableBranding('test',branding,{isReadOnly:true})).toEqual({savedToCloud:false});
  await taxes.fetchDofUsdRateForDate('2025-03-25');
  expect(log).toEqual([]);
}));

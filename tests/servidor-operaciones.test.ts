import { expect, test } from 'bun:test';
import { invoice, stamp } from './boveda-empresa-xml';
import { db } from '../src/server/connection';
import { api } from '../src/server/api';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { initDatabase } from '../src/server/schema';

const newId = ()=>crypto.randomUUID();
function isolated() {
  initDatabase();
  const userId = newId();
  const company = createCompanyRecord({
    name:'Cuenta de laboratorio',rfc:'RUT260101T11',regimenFiscal:'601',codigoPostal:'06600',
    currentYear:2026,currentPeriod:10,catalogPreset:'SAT_STANDARD',userId,
  });
  const headers={'Content-Type':'application/json','X-User-Id':userId,'X-User-Email':userId+'@example.invalid'};
  const call=async (method:string,path:string,body?:object,expected=200)=>{
    const res=await api.request('/api'+path,{method,headers,body:body && JSON.stringify(body)});
    const result=await res.json();
    if(expected!==res.status){
      throw Error(method+' '+path.split('?')[0]+' · '+res.status+' '+JSON.stringify(result).slice(0,120));
    }
    return result;
  };
  return {call,userId,companyId:company.id,query:'?companyId='+company.id,dispose:()=>deleteCompanyRecord(company.id,userId)};
}

test('La API distingue empresa ausente, ajena y autorizada al respaldar',async()=>{
  const {companyId,call,dispose}=isolated();
  try {
    await call('GET','/fixed-assets',undefined,400);
    await call('POST','/fixed-assets',{companyId:1},400);
    await call('POST','/fixed-assets',{},400);
    await call('GET','/companies/'+newId()+'/backup',undefined,404);
    await call('POST','/companies/restore',{companyId},400);
    const bundle=await call('GET','/companies/'+companyId+'/backup');
    expect(bundle.company.id).toBe(companyId);
    const restored=await call('POST','/companies/restore',bundle,201);
    expect(restored.id).toBe(companyId);
  } finally {dispose();}
});

test('Activos en API · alta, actualización, depreciación, baja y parámetros inválidos',async()=>{
  const {call,companyId,query,dispose}=isolated();
  try {
    const at='/fixed-assets';
    const asset={codigo:'PC',nombre:'Computadora',companyId,fechaAdquisicion:'2026-02-12',
      montoOriginalInversion:50000,tasaAnualPct:30,inpcAdquisicion:105,inpcMedioPeriodo:106};
    for(const change of [{montoOriginalInversion:0},{tasaAnualPct:120},{codigo:''},{inpcAdquisicion:-1}]){
      await call('POST',at,{...asset,...change},400);
    }
    const {assets}=await call('POST',at,asset,201);
    expect(assets).toHaveLength(1);
    const path=at+'/'+assets[0].id;
    const report=await call('GET',at+query+'&year=2026&period=10');
    expect(report.totals.totalMoi).toBe(50000);
    await call('PUT',path,{inpcAdquisicion:0},400);
    await call('PUT',path,{inpcMedioPeriodo:0},400);
    await call('PUT',path,{nombre:'Equipo',inpcAdquisicion:110,inpcMedioPeriodo:112});
    await call('POST',path+'/baja',{precioVenta:-1},400);
    await call('POST',at+'/depreciation-poliza',{companyId,year:2026,period:10},201);
    await call('POST',at+'/depreciation-poliza',{companyId,year:2026,period:10},409);
    await call('POST',path+'/baja',{fechaBaja:'2026-10-30',precioVenta:0,generatePoliza:false});
    const added=await call('POST',at,{...asset,codigo:'PC2'},201);
    const second=added.assets.find((row:{codigo:string})=>row.codigo==='PC2');
    expect((await call('DELETE',at+'/'+second.id)).deleted).toBe(true);
    for(const method of ['PUT','DELETE'])await call(method,at+'/ausente',undefined,404);
  } finally {dispose();}
});

test('Aislamiento, alta, edición y baja de segmentos y plantillas contables',async()=>{
  const {call,companyId,query,dispose}=isolated();
  try {
    const segment={companyId,code:'AER',name:'Aéreo'};
    const template={companyId,name:'Prueba',tipo:'DIARIO',conceptoDefault:'Reparto',movementsJson:[
      {accountCode:'102-01-001',cargoPct:100},{accountCode:'401-01-001',abonoPct:100},
    ]};
    for(const [url,body] of [['/business-segments',segment],['/poliza-templates',template]] as const){
      const item=await call('POST',url,body,201);
      expect((await call('GET',url+query)).length).toBeGreaterThan(0);
      const changed=await call('PUT',url+'/'+item.id,{...body,name:'Actualizado'});
      expect(changed.name).toBe('Actualizado');
      if(url==='/business-segments'){
        await call('GET','/reports/by-segment'+query,undefined,400);
        const report=await call('GET','/reports/by-segment'+query+'&segmentId='+item.id);
        expect(report).toBeDefined();
      }
      await call('PUT',url+'/ausente',body,404);
      expect((await call('DELETE',url+'/'+item.id+query)).deleted).toBe(true);
      expect((await call('DELETE',url+'/'+item.id+query)).deleted).toBe(false);
    }
    await call('POST','/polizas/close-year',{companyId,ejercicio:2111},400);
    expect((await call('POST','/polizas/close-year',{companyId,ejercicio:2026},400)).error).toContain('saldadas');
    await call('POST','/polizas/reclassify-account',{companyId,ejercicio:2026},400);
  } finally {dispose();}
});

test('Conciliación bancaria · una póliza por línea, deshacer y conciliar de nuevo',async()=>{
  const {companyId,call,dispose}=isolated();
  try {
    const accounts=getAccounts(companyId);
    const bank=accounts.find(a=>a.isAffectable && a.code.startsWith('102'))!;
    const expense=accounts.find(a=>a.isAffectable && a.code.startsWith('601'))!;
    const at='/bank-reconciliation';
    const base={companyId,accountId:bank.id,ejercicio:2026,periodo:10};
    const line={...base,fecha:'2026-10-10',referencia:'AB1',descripcion:'Cargo',cargoBanco:116,abonoBanco:0};
    const response=await call('POST',at+'/lines',line,201);
    expect(response.statementLines).toHaveLength(1);
    const path=at+'/'+response.statementLines[0].id;
    const payload={counterAccountCode:expense.code,desglosarIva:false};
    const posted=await call('POST',path+'/create-poliza',payload);
    expect(posted.createdPolizaId).toBeTruthy();
    const month='?companyId='+companyId+'&year=2026&period=10';
    const ledger=await call('GET','/accounts/'+bank.id+'/ledger'+month);
    expect(ledger).toMatchObject({totalCharges:0,totalCredits:116,finalBalance:-116});
    const reports=await call('GET','/reports'+month);
    expect(reports.trialBalance).toContainEqual(expect.objectContaining({id:bank.id,finalBalance:-116}));
    await call('POST',path+'/create-poliza',payload,409);
    const undone=await call('POST',path+'/unmatch');
    expect(undone.unmatched).toBe(true);
    await call('POST',path+'/manual-match',{},400);
    await call('POST',path+'/manual-match',{movementId:'ausente'},404);
    const [entry]=undone.reconciliation.bookMovements;
    expect(entry).toMatchObject({polizaId:posted.createdPolizaId,abonoContable:116,isMatched:false});
    await call('POST',path+'/manual-match',{movementId:entry.movementId});
    const cleared=await call('POST',path+'/unmatch');
    expect(cleared.reconciliation.bookMovements).toHaveLength(1);
    expect(cleared.reconciliation.bookMovements[0].polizaId).toBe(posted.createdPolizaId);
    await call('PUT',at+'/closure-balance',{...base,saldoBancoCierre:'x'},400);
    expect((await call('PUT',at+'/closure-balance',{...base,saldoBancoCierre:-116})).ok).toBe(true);
    expect((await call('DELETE',path)).deleted).toBe(true);
    await call('DELETE',path,undefined,404);
    await call('POST',path+'/unmatch',undefined,404);
    await call('POST',path+'/manual-match',{movementId:entry.movementId},404);
  } finally {dispose();}
});

test('El ADD devuelve el XML original, filtra cancelados y deja de verificar y servir el archivo al borrarlo',async()=>{
  const {call,companyId,query,dispose}=isolated();
  try {
    const xmlRaw=invoice(87,'RUT260101T11');
    const {id}=await call('POST','/cfdis/upload',{companyId,xmlRaw},201);
    const path='/cfdis/'+id;
    expect(await call('GET','/cfdis'+query)).toMatchObject([{id,uuid:stamp(87),total:100}]);
    expect(await call('GET','/cfdis'+query+'&cancelled=true')).toEqual([]);
    expect(await call('GET',path+'/xml')).toEqual({xmlRaw});
    expect(await call('DELETE',path)).toEqual({deleted:true});
    expect(await call('GET','/cfdis'+query)).toEqual([]);
    expect(await call('GET',path+'/xml',undefined,404)).toEqual({error:'CFDI o XML no encontrado.'});
    expect(await call('POST',path+'/verify-sat',{},404)).toEqual({error:'CFDI no encontrado en el ADD.'});
    const before=await call('GET','/sat/fiel'+query);
    expect((await call('POST','/sat/fiel',{companyId},400)).error).toContain('certificado (.cer)');
    expect(await call('GET','/sat/fiel'+query)).toEqual(before);
  } finally {dispose();}
});

test('El periodo, las pérdidas, el INPC y el padrón fiscal se leen y actualizan por empresa',async()=>{
  const {call,companyId,query,dispose}=isolated();
  try {
    expect(await call('GET','/period-locks'+query)).toMatchObject({companyId,ejercicio:2026,periodo:10,isLocked:false});
    expect(await call('GET','/companies/'+companyId+'/annual-tax/losses')).toEqual([]);
    const index={companyId,year:2026,month:10,inpcValue:146.125};
    await call('PUT','/custom-inpc',{...index,month:13},400);
    expect(await call('GET','/custom-inpc'+query)).toEqual([]);
    const saved=await call('PUT','/custom-inpc',index);
    expect(saved).toMatchObject({...index,source:'MANUAL'});
    expect(await call('GET','/custom-inpc'+query)).toEqual([saved]);
    expect(await call('DELETE','/custom-inpc'+query+'&year=2026&month=10')).toEqual({deleted:true});
    expect(await call('GET','/custom-inpc'+query)).toEqual([]);
    const {id}=await call('POST','/third-parties',{companyId,rfc:' aaa010101aaa ',nombre:' Proveedor '});
    expect(await call('GET','/third-parties'+query)).toMatchObject([{id,rfc:'AAA010101AAA',nombre:'Proveedor'}]);
    expect(await call('DELETE','/third-parties/'+id)).toEqual({deleted:true});
    expect(await call('GET','/third-parties'+query)).toEqual([]);
  } finally {dispose();}
});

test('Un usuario sin invitaciones ni acceso al despacho no puede cambiar roles, empresas o membresías',async()=>{
  const {call,companyId,dispose}=isolated();
  try {
    const base='/workspaces/'+newId()+'/members/'+newId();
    expect(await call('POST','/workspaces/invites/accept')).toEqual({acceptedCount:0});
    for(const [method,path,body] of [
      ['PATCH','/role',{role:'CONTADOR'}],['POST','/revoke',{}],['PUT','/companies',{companyIds:[companyId]}]
    ] as const)expect((await call(method,base+path,body,403)).error).toContain('Solo un SOCIO o dueño');
  } finally {dispose();}
});

test('El directorio administrativo y el detalle de empresa requieren permisos de plataforma',async()=>{
  const {call,userId,companyId,dispose}=isolated();
  db.exec('SAVEPOINT directorio');
  try {
    const path='/admin/companies/'+companyId+'/detail';
    await call('GET',path,undefined,403);
    db.exec('CREATE TABLE IF NOT EXISTS user_profiles (id TEXT PRIMARY KEY, platform_role TEXT, status TEXT)');
    db.prepare('INSERT INTO user_profiles (id,platform_role,status) VALUES (?,?,?)').run(userId,'SUPPORT_READONLY','ACTIVO');
    expect(await call('GET','/admin/companies')).toContainEqual(expect.objectContaining({id:companyId,userId}));
    expect(await call('GET','/admin/users')).toContainEqual(expect.objectContaining({id:userId,companiesCount:1}));
    expect((await call('GET',path)).company.id).toBe(companyId);
    await call('GET','/admin/companies/'+newId()+'/detail',undefined,404);
  } finally {
    db.exec('ROLLBACK TO directorio; RELEASE directorio');
    dispose();
  }
});

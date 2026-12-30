import {expect,mock,test} from 'bun:test';
import {bankOpsApi as bank} from '../src/lib/api/bank-ops.api';
import {bankN1Api as grouped} from '../src/lib/api/bank-n1.api';
import {polizasAndCfdiApi as docs} from '../src/lib/api/polizas-and-cfdi.api';
import {satFielApi as sat} from '../src/lib/api/sat-fiel.api';
import {localApiClient} from '../src/lib/api/local-client-facade';
import {makeCfdi} from './cfdi-escenarios';
import {localHttp} from './operacion-http';

const companyId='cliente/1',accountId='banco/2',year=2026,period=10;
const periodKey={companyId,accountId,year,period};
const lines=[{fecha:'2026-10-15',referencia:'FOL/5',descripcion:'Flete',cargoBanco:0,abonoBanco:3000.21}];

test('La conciliación distingue un cierre en cero del retiro de un saldo y mantiene los centavos',()=>localHttp(async log=>{
  await bank.getBankReconciliation(companyId,accountId,year,period);
  await bank.addBankStatementLines({companyId,accountId,lines});
  await bank.autoMatchBankReconciliation(companyId,accountId,year,period);
  await bank.createPolizaFromBankLine('l/1',{counterAccountCode:'401-01-001',desglosarIva:true});
  await bank.manualMatchBankLine('l/1','mov-2');
  await bank.unmatchBankLine('l/1');
  await bank.deleteBankStatementLine('l/1');
  await bank.saveBankClosureBalance(companyId,accountId,year,period,0);
  await bank.deleteBankClosureBalance(companyId,accountId,year,period);
  expect(Object.fromEntries(log[0]!.query)).toEqual({...periodKey,year:'2026',period:'10'});
  expect(log[1]!.body).toEqual({companyId,accountId,lines});
  expect(log[2]!.body).toEqual(periodKey);
  const prefix='/api/bank-reconciliation/l%2F1';
  expect(log.slice(3,7).map(r=>r.path)).toEqual([prefix+'/create-poliza',prefix+'/manual-match',prefix+'/unmatch',prefix]);
  expect(log[3]!.body).toMatchObject({desglosarIva:true});
  expect(log[4]!.body).toEqual({movementId:'mov-2'});
  expect(log[6]!.method).toBe('DELETE');
  const closure={companyId,accountId,ejercicio:year,periodo:period};
  expect(log[7]!.body).toEqual({...closure,saldoBancoCierre:0});
  expect(log[8]!.body).toEqual({...closure,saldoBancoCierre:null});
}));

test('Las agrupaciones N a 1 y N a M preservan asignaciones independientes y tolerancia cero',()=>localHttp(async log=>{
  const proposals=[{bankLineId:'l1',movementIds:['m1','m2']}];
  const items=[{bankLineIds:['l2','l3'],movementIds:['m3','m4']}];
  await grouped.proposeBankN1Matches(companyId,accountId,year,period,3,0);
  await grouped.applyBankN1Matches(companyId,accountId,proposals,year,period);
  await grouped.applyBankNmMatches(companyId,accountId,items,year,period);
  await grouped.importBankPdfLines(companyId,accountId,lines);
  expect(log[0]!.query.get('toleranceCents')).toBe('0');
  expect(log[0]!.query.get('maxGroupSize')).toBe('3');
  expect(log[1]!.body).toEqual({accountId,proposals,year,period});
  expect(log[2]!.body).toEqual({accountId,items,year,period});
  expect(log[3]!.body).toEqual({accountId,lines});
  for(const r of log)expect(r.path).toContain('/companies/cliente%2F1/bank-reconciliation/');
  const result=await grouped.extractBankPdfStatement(companyId,'ZGVtbw==','application/pdf');
  expect(result).toMatchObject({ok:false,code:'AI_UNAVAILABLE',error:'Error HTTP 503'});
},r=>r.path.endsWith('extract-pdf')?new Response('no disponible',{status:503}):Response.json({})));

test('El filtro fiscal considera pago de REP y nómina, y emisión de facturas, incluso al cambiar de ejercicio',()=>{
  const rows=['I','P','N'].map((tipo,i)=>makeCfdi({companyId,id:String(i),fecha:'2025-12-31',fechaPago:'2026-01-02',
    tipoComprobante:tipo==='N'?'N':tipo==='P'?'P':'I'}));
  return localHttp(async log=>{
    const jan=await docs.getCfdis(companyId,{ejercicio:2026,periodo:1});
    expect(jan.map(c=>c.id)).toEqual(['1','2']);
    expect(await docs.getCfdis(companyId,{ejercicio:2025,periodo:12})).toEqual([rows[0]!]);
    expect(await docs.getCfdis(companyId,{periodo:10})).toEqual([]);
    for(const row of log)expect(row.query.get('companyId')).toBe(companyId);
  },()=>Response.json(rows));
});

test('La importación no concede excepción EFOS implícita y la reversión conserva la póliza de origen',()=>localHttp(async log=>{
  const xmlRaw='<Comprobante/>';
  await docs.uploadCfdi({companyId,xmlRaw});
  await docs.batchUploadCfdiXmls(companyId,[xmlRaw]);
  await docs.autoPolizaFromCfdi('a/1',{allowEfos69B:false,deductiblePct:25});
  await docs.batchAutoPolizaFromCfdis(['a/1','b'],{allowEfos69B:true});
  await docs.verifyCfdiSatStatus('a/1');
  await docs.unlinkReversedCancelledCfdis(companyId,['a/1'],'rev-2');
  await docs.deleteCfdi('a/1');
  expect(log[0]!.body).toEqual({companyId,xmlRaw});
  expect(log[1]!.body).toEqual({companyId,xmlList:[xmlRaw]});
  expect(log[2]!.body).toEqual({deductiblePct:25});
  expect(log[3]!.body).toEqual({cfdiIds:['a/1','b'],allowEfos69B:true});
  expect(log[4]!.path).toBe('/api/cfdis/a%2F1/verify-sat');
  expect(log[5]!.body).toEqual({companyId,cfdiIds:['a/1'],reversePolizaId:'rev-2'});
  expect(log[6]!.method).toBe('DELETE');
}));

test('El XML faltante no desplaza los comprobantes del siguiente bloque',()=>localHttp(async log=>{
  const ids=Array.from({length:9},(_,i)=>'xml-'+i);
  const result=await docs.fetchCloudCfdiXmlBatch(ids);
  expect(result.map(r=>r.id)).toEqual(ids);
  expect(result[4]!.xml_raw).toBeNull();
  expect(result[8]!.xml_raw).toBe('<xml-8/>');
  expect(log).toHaveLength(9);
},(_r,i)=>i===4?new Response(null,{status:404}):Response.json({xmlRaw:'<xml-'+i+'/>'})));

test('El complemento Anexo 24 conserva la fecha, nivel de balanza y solicitud de auditoría',()=>localHttp(async log=>{
  await docs.getReports(companyId,year,period);
  await docs.getSatXml(companyId,'balanza',year,period,{tipoEnvio:'C',fechaModBal:'2026-11-07',
    balanzaLevel:'N2',omitZeroAccounts:true});
  await docs.getSatXml(companyId,'polizas',year,period,{tipoSolicitud:'AF',numOrden:'A/B-1234'});
  expect(log[1]!.query.get('companyId')).toBe(companyId);
  expect(Object.fromEntries(log[1]!.query)).toMatchObject({type:'balanza',tipoEnvio:'C',fechaModBal:'2026-11-07',
    balanzaLevel:'N2',omitZeroAccounts:'true'});
  expect(log[2]!.query.get('numOrden')).toBe('A/B-1234');
  expect(log[2]!.query.has('fechaModBal')).toBe(false);
}));

test('e.firma y solicitudes del SAT transportan archivos y valores sensibles sólo en el cuerpo',()=>localHttp(async log=>{
  await sat.getFielStatus(companyId);
  const credentials={companyId,cerBase64:'Y2Vy',keyBase64:'a2V5',passphrase:'temporal'};
  await sat.saveFielCredentials(credentials);
  await sat.generateTestFiel(companyId,credentials.passphrase);
  await sat.getSatDownloadRequests(companyId);
  const range={companyId,fechaInicial:'2026-10-01',fechaFinal:'2026-10-31',tipoSolicitud:'AMBOS' as const,
    modoEjecucion:'SANDBOX_CRYPTO' as const};
  await sat.executeSatSoapDownload(range);
  await sat.verifyPendingSatRequests(companyId);
  await sat.verifyCfdisSatBatch(companyId,['a','b']);
  for(const r of log)expect(r.query.toString()).not.toContain(credentials.passphrase);
  expect(log[1]!.body).toEqual(credentials);
  expect(log[4]!.body).toEqual(range);
  expect(log[5]!.body).toEqual({companyId});
  expect(log[6]!.body).toEqual({cfdiIds:['a','b']});
}));

test('El padrón 69-B registra avance sólo por lotes aceptados y corta en el primer rechazo',async()=>{
  const entries=Array.from({length:1001},(_,i)=>({nombre:'Prueba '+i,rfc:'AAA010101'+i,situacion:'PRESUNTO' as const,status:'PRESUNTO_EFOS' as const}));
  const progress=mock((_done:number,_total:number)=>{});
  await localHttp(async log=>{
    const result=await localApiClient.upsert69BBatchToCloud(entries,{onProgress:progress});
    expect(log).toHaveLength(2);
    expect(log[1]!.body).toEqual({records:[{rfc:'AAA0101011000',nombre:'Prueba 1000',situacion:'PRESUNTO',publicacionDof:null}]});
    expect(progress.mock.calls).toEqual([[1000,1001],[1001,1001]]);
    expect(result.upsertedCount).toBe(1000);
  },(_r,i)=>Response.json(i===0?{upsertedCount:999}:{ok:true}));
  progress.mockClear();
  await localHttp(async log=>{
    await expect(localApiClient.upsert69BBatchToCloud(entries,{onProgress:progress})).rejects.toThrow('No autorizado');
    expect(log).toHaveLength(1);
    expect(progress).not.toHaveBeenCalled();
  },()=>Response.json({ok:false,error:'No autorizado'},{status:403}));
});

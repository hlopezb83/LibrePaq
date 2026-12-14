import {expect,test} from 'bun:test';
import {fiscalParamsApi as taxes} from '../src/lib/api/fiscal-params.api';
import {fiscalLocalOpsApi as local} from '../src/lib/api/fiscal-local-ops.api';
import {inventoryApi as inventory} from '../src/lib/api/inventory.api';
import {templatesSegmentsApi as templates} from '../src/lib/api/templates-segments.api';
import {localHttp} from './operacion-http';

const companyId='comp/1',year=2026,period=10;

test('Los trece periodos incluyen el de cierre y una respuesta fallida no se considera periodo abierto',async()=>{
  await localHttp(async log=>{
    const locks=await taxes.getPeriodLocksByYear(companyId,year);
    expect(locks).toHaveLength(13);
    expect(locks[12]).toMatchObject({isLocked:true,periodo:13});
    for(const r of log)expect(r.query.get('companyId')).toBe(companyId);
    await taxes.getPeriodLock(companyId,year,period);
    const change={companyId,ejercicio:year,periodo:period,isLocked:true,notes:'Cierre anual'};
    await taxes.setPeriodLock(change);
    expect(log.at(-1)!.body).toEqual(change);
  },r=>Response.json({periodo:Number(r.query.get('period')),isLocked:r.query.get('period')==='13'}));
  await localHttp(async()=>{
    await expect(taxes.getPeriodLocksByYear(companyId,year)).rejects.toThrow('Sin acceso');
  },r=>r.query.get('period')==='5'?Response.json({error:'Sin acceso'},{status:403}):Response.json({}));
});

test('Cierre mensual conserva tipo de cambio, saldo anterior explícito en cero y periodo de ambas provisiones',()=>localHttp(async log=>{
  const patch={companyId,ejercicio:year,periodo:period,tipoCambioDofCierre:18.3456,
    saldoFavorIvaAnterior:0,overrideSaldoFavorIva:true};
  await taxes.saveTaxParameters(patch);
  await taxes.getTaxParameters(companyId,year,period);
  await taxes.getFiscalWorkpaper(companyId,year,period);
  await taxes.getDiotReport(companyId,year,period);
  await taxes.generateTaxProvisionPoliza(companyId,year,period);
  await taxes.generateExchangePoliza(companyId,year,period);
  expect(log[0]!.body).toEqual(patch);
  for(const read of log.slice(1,4))expect(Object.fromEntries(read.query)).toEqual({companyId,year:'2026',period:'10'});
  expect(log[4]!.path).not.toBe(log[5]!.path);
  for(const write of log.slice(4))expect(write.body).toEqual({companyId,year,period});
}));

test('El padrón de proveedor extranjero conserva país, jurisdicción y porcentaje deducible para la DIOT',()=>localHttp(async log=>{
  await taxes.getThirdParties(companyId);
  await taxes.saveThirdParty({companyId,rfc:'XEXX010101000',nombre:'Freight',rol:'PROVEEDOR',
    cuentaOperacionCode:'601-01',cuentaContrapartidaCode:'201-02',tipoTerceroDiot:'05',tipoOperacionDiot:'85',
    tasaIvaDefault:0,estatus69B:'LIMPIO',idFiscal:'US-123',pais:'USA',jurisdiccionFiscal:'DE',deductiblePct:50});
  await local.deleteThirdParty(companyId,'prov/2');
  expect(log[0]!.query.get('companyId')).toBe(companyId);
  expect(log[1]!.body).toMatchObject({companyId,idFiscal:'US-123',pais:'USA',jurisdiccionFiscal:'DE',
    tipoTerceroDiot:'05',tipoOperacionDiot:'85',deductiblePct:50});
  expect(log[2]!.path).toBe('/api/third-parties/prov%2F2');
  expect(log[2]!.method).toBe('DELETE');
}));

test('INPC y pérdidas permiten identificar el año de aplicación y rechazan índices no válidos',()=>localHttp(async log=>{
  const index={companyId,year,month:period,inpcValue:142.9821};
  expect(await local.listCustomInpcEntries('')).toEqual([]);
  for(const inpcValue of [0,-1,NaN])await expect(local.upsertCustomInpcEntry({...index,inpcValue})).rejects.toThrow();
  expect(log).toEqual([]);
  await local.upsertCustomInpcEntry(index);
  await local.listCustomInpcEntries(companyId);
  await local.deleteCustomInpcEntry(companyId,year,period);
  expect(log[0]!.body).toEqual(index);
  expect(Object.fromEntries(log[2]!.query)).toEqual({companyId,year:'2026',month:'10'});
  const loss={lossYear:2023,originalAmount:500.01,appliedAmount:120.11,remainingAmount:379.9,
    ejercicio:year,inpcFirstUpdateMonth:7,notes:'Inicial'};
  await local.listFiscalLosses(companyId);
  await local.upsertFiscalLoss(companyId,loss);
  await local.deleteFiscalLoss(companyId,'rem/1',year);
  expect(log[4]!.body).toEqual(loss);
  expect(log[5]!.path).toBe('/api/companies/comp%2F1/annual-tax/losses/rem%2F1');
  expect(log[5]!.query.get('year')).toBe('2026');
}));

test('El inventario admite compras en cero y la baja de activo pide póliza con su cuenta de cobro',()=>localHttp(async log=>{
  const snapshot={ejercicio:year,periodo:period,initialInventory:2499.82,finalInventory:2400.19,
    purchasesOverride:0,method:'ANALITICO' as const};
  await inventory.getInventoryPeriod(companyId,year,period);
  await inventory.saveInventoryPeriod(companyId,snapshot);
  const sale={fechaBaja:'2026-10-28',precioVenta:825.33,generatePoliza:true,cuentaCobroCode:'102-01'};
  await local.retireFixedAsset('equipo/3',sale);
  expect(log[0]!.path).toBe('/api/companies/comp%2F1/inventory-cost');
  expect(log[0]!.query.get('period')).toBe('10');
  expect(log[1]!.body).toEqual(snapshot);
  expect(log[2]!.body).toEqual(sale);
  expect(log[2]!.path).toBe('/api/fixed-assets/equipo%2F3/baja');
}));

test('Las plantillas y segmentos de transporte mantienen la empresa en consultas, cambios y bajas',()=>localHttp(async log=>{
  const template={companyId,tipo:'DIARIO' as const,name:'Flete',conceptoDefault:'Puerto',movementsJson:[]};
  const segment={companyId,code:'MAR',name:'Marítimo'};
  await templates.listPolizaTemplates(companyId);
  await templates.createPolizaTemplate(template);
  await templates.updatePolizaTemplate('p/3',{...template,name:'Flete marítimo'});
  await templates.deletePolizaTemplate('p/3',companyId);
  await templates.listBusinessSegments(companyId);
  await templates.createBusinessSegment(segment);
  await templates.updateBusinessSegment('seg/1',{...segment,isActive:false});
  await templates.deleteBusinessSegment('seg/1',companyId);
  await templates.getSegmentFinancialStatements(companyId,year,period,'seg/1');
  for(const r of log){
    if(r.method==='GET'||r.method==='DELETE')expect(r.query.get('companyId')).toBe(companyId);
    else expect(r.body).toMatchObject({companyId});
  }
  expect(log[2]!.body).toMatchObject({name:'Flete marítimo'});
  expect(log[6]!.body).toMatchObject({isActive:false});
  expect(log[8]!.query.get('segmentId')).toBe('seg/1');
}));

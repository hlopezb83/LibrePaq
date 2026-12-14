import { afterEach, beforeEach, expect, test } from 'bun:test';
import { guestDemoApi as api } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { computeDemoTrialBalanceForCompany, resolveDemoThirdPartyForCfdi } from '../src/lib/sandbox/guest-demo-polizas-batch.helper';

beforeEach(resetGuestDemoState);
afterEach(resetGuestDemoState);

test('El catálogo del simulador protege cuentas usadas y permite sustituir uno sin movimientos',async()=>{
  const s=getGuestDemoState();
  const {id}=s.companies[0]!;
  const busy=s.polizas.find(p=>p.companyId===id)!.movements[0]!.accountId;
  expect(await api.deleteAccount(busy)).toEqual({deleted:false,hasMovements:true});
  await expect(api.replaceCompanyCatalog(id,[])).rejects.toThrow('pólizas');
  const companyId='demo-limpia';
  s.companies.push({...s.companies[0]!,id:companyId});
  const seed=[{code:'101',name:'Caja',level:1},{code:'101-01',name:'Caja general',parentCode:'101',level:2}];
  expect((await api.checkCatalogReplaceEligibility(companyId)).canReplace).toBe(true);
  expect((await api.replaceCompanyCatalog(companyId,seed)).importedCount).toBe(2);
  const account=await api.createAccount({companyId,code:'101-01-001',parentCode:'101-01',name:'Caja chica',
    level:3,isAffectable:true,satGroupCode:'101.01',type:'ACTIVO',nature:'DEUDORA',initialBalance:100.34});
  expect(account.initialBalance).toBe(100.34);
  expect(await api.updateAccount(account.id,{name:'Caja demo',initialBalance:50.6})).toMatchObject({updated:true,initialBalance:50.6});
  expect(await api.deleteAccount(account.id)).toEqual({deleted:true});
  await expect(api.updateAccount(account.id,{name:'Borrada'})).rejects.toThrow('Cuenta no encontrada');
  await expect(api.replaceCompanyCatalog(companyId,[{code:'101-02',name:'Sin padre',parentCode:'101'}])).rejects.toThrow('Jerarquía');
  expect(s.accounts.filter(a=>a.companyId===companyId)).toHaveLength(2);
});

test('El tablero y la balanza del simulador conservan cada expediente y los 12 periodos',async()=>{
  const s=getGuestDemoState();
  const company=s.companies[0]!;
  const dashboard=await api.getDashboard(company.id);
  expect(dashboard.monthlyTrend).toHaveLength(12);
  expect(dashboard.company.id).toBe(company.id);
  const trial=computeDemoTrialBalanceForCompany(s,company);
  const reports=await api.getReports(company.id);
  expect(trial.map(row=>row.finalBalance)).toEqual(reports.trialBalance.map(row=>row.finalBalance));
  const document=await api.getSatXml(company.id,'polizas',company.currentYear,company.currentPeriod);
  expect(document.xml).toContain(company.rfc);
});

test('La carga de XML repetido y el comprobante sin CFDI quedan separados',async()=>{
  const s=getGuestDemoState();
  const companyId=s.companies[0]!.id;
  const original=s.cfdis.find(c=>c.companyId===companyId && c.polizaId)!;
  const xmlRaw=await api.getCfdiXml(original.id);
  expect(xmlRaw).toContain(original.uuid);
  expect((await api.uploadCfdi({companyId,xmlRaw})).id).toBe(original.id);
  await expect(api.deleteCfdi(original.id)).rejects.toThrow('póliza asociada');
  const doc=await api.uploadCfdi({companyId,isForeignNoCfdi:true,fecha:'2026-02-03',moneda:'USD',tipoCambio:19.4,
    counterpartyName:'Servicios Globales',conceptoPrincipal:'Transporte',subtotal:200.01,ivaTrasladado:0.99});
  expect(doc).toMatchObject({companyId,total:201,moneda:'USD',polizaId:null,xmlRaw:''});
  const supplier=await api.saveThirdParty({...s.thirdParties[0]!,companyId,rfc:' xexx010101000 ',nombre:'Servicios   Globales',idFiscal:'FG12'});
  expect(supplier.rfc).toBe('XEXX010101000');
  expect(resolveDemoThirdPartyForCfdi(s.thirdParties,companyId,doc)?.id).toBe(supplier.id);
  expect(resolveDemoThirdPartyForCfdi(s.thirdParties,companyId,{...doc,emisorNombre:'Proveedor FG12'} )?.id).toBe(supplier.id);
  expect(resolveDemoThirdPartyForCfdi(s.thirdParties,companyId,{...doc,emisorNombre:'Otro'})).toBeUndefined();
  expect((await api.deleteCfdi(doc.id)).deleted).toBe(true);
  expect(s.cfdis.some(c=>c.id===doc.id)).toBe(false);
  await expect(api.uploadCfdi({companyId})).rejects.toThrow('XML válido');
});

test('Los ajustes de nómina, marca, índice y activos se quedan en la demo',async()=>{
  const s=getGuestDemoState();
  const {id:companyId,currentYear:year}=s.companies[0]!;
  const payload={companyId,year,month:3,inpcValue:132.5};
  await api.upsertCustomInpcEntry(payload);
  expect(await api.listCustomInpcEntries(companyId)).toContainEqual(expect.objectContaining(payload));
  await api.deleteCustomInpcEntry(companyId,year,3);
  expect((await api.listCustomInpcEntries(companyId)).some(x=>x.year===year && x.month===3)).toBe(false);
  const payroll=await api.getPayrollPeriodSettings(companyId,year,3);
  expect(await api.savePayrollPeriodSettings(payroll)).toMatchObject({companyId,ejercicio:year,periodo:3});
  const logo=await api.loadDeliverableBranding(companyId);
  expect(await api.saveDeliverableBranding(companyId,logo)).toEqual({savedToCloud:false});
  const fixed={companyId,codigo:'FIJO',nombre:'Prueba',categoria:'COMPUTO_30' as const,fechaAdquisicion:year+'-01-01',montoOriginalInversion:5000,tasaAnualPct:30};
  await expect(api.createFixedAsset({...fixed,inpcAdquisicion:0})).rejects.toThrow('INPC');
  await api.createFixedAsset(fixed);
  const asset=s.fixedAssets.find(a=>a.codigo===fixed.codigo)!;
  expect(asset.companyId).toBe(companyId);
  expect((await api.deleteFixedAsset(asset.id)).deleted).toBe(true);
  expect(s.fixedAssets.some(a=>a.id===asset.id)).toBe(false);
});

test('La revaluación del simulador sólo considera saldos en dólares con movimientos en divisas',async()=>{
  const s=getGuestDemoState();
  const {id,currentYear:year}=s.companies[0]!;
  const bank=s.accounts.find(a=>a.companyId===id && a.code==='102-01-001')!;
  bank.currency='USD';
  const first=s.polizas.find(p=>p.companyId===id && p.movements.some(m=>m.accountId===bank.id && m.cargo>0))!;
  const charge=first.movements.find(m=>m.accountId===bank.id && m.cargo>0)!;
  charge.cargoMe=100;
  const pol=await api.generateExchangePoliza(id,year,12);
  expect(pol.companyId).toBe(id);
  expect(pol.movements.length).toBeGreaterThan(1);
  expect(pol.movements.reduce((v,m)=>v+Math.round(m.cargo*100)-Math.round(m.abono*100),0)).toBe(0);
});

test('La conciliación demo descarta una línea de otra empresa sin tocar la conciliación propia', async()=>{
  const s=getGuestDemoState();
  const [a,b]=s.companies;
  const own=s.bankLines.find(line=>line.companyId===a!.id)!;
  const other=s.bankLines.find(line=>line.companyId===b!.id)!;
  const original=structuredClone(s.bankMatches);
  const result=await api.applyBankNmMatches(a!.id,own.accountId,[
    {bankLineIds:[other.id],movementIds:['ajeno']},
  ],own.ejercicio,own.periodo);
  expect(result.appliedCount).toBe(0);
  expect(s.bankMatches).toEqual(original);
});

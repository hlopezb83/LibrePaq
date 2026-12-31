import {expect,mock,test} from 'bun:test';
import {getRequiredSupabase} from '../src/lib/supabase';
import {clearCompanyChildTables,restoreBackupChildTables} from '../src/lib/supabase/supabase-backup-mappers';
import type {CompanyBackupBundle} from '../src/shared/types';
import {withLocalQueries} from './supabase-lecturas-locales';
import {reportData} from './reportes-escenarios';
import {SAMPLE_RECON,SAMPLE_ASSET} from './fiscal-bancos-datos';
import {makeCfdi} from './cfdi-escenarios';

const {common,polizas,annual,losses,bank,current}=reportData();
const companyId=common.company.id;
const date='2026-10-31T05:00:00Z';
const source=polizas.find(p=>p.periodo===10&&p.totalCargos===1840.23)!;
const sale={...source,movements:source.movements.map(m=>({...m,tipoCambio:18.4023,
  cargoMe:m.cargo>0?100:0,abonoMe:m.abono>0?100:0,businessSegmentId:'mar'}))};
const tax={companyId,ejercicio:2026,periodo:10,coeficienteUtilidad:0.1527,perdidasFiscalesPendientes:103.64,
  pagosProvisionalesAnteriores:900.8,saldoFavorIvaAnterior:0,tipoCambioDofCierre:18.4023};
const bundle:CompanyBackupBundle={
  company:common.company,version:'2.1',exportedAt:date,
  accounts:current.trialBalance,polizas:[sale],taxParameters:[tax,{...tax,coeficienteUtilidad:0.1962}],
  periodLocks:[{companyId,ejercicio:2026,periodo:10,isLocked:true,lockedAt:date,notes:'Cerrado'}],
  bankStatementLines:[{...SAMPLE_RECON.statementLines[0]!,companyId,accountId:bank.id,
    matchedMovementId:sale.movements[0]!.id,cargoBanco:0,abonoBanco:1840.23}],
  cfdis:[makeCfdi({companyId,polizaId:sale.id,total:100,moneda:'USD',tipoCambio:18.4023,
    isForeignNoCfdi:true,deductiblePct:0})],
  thirdParties:[{id:'acreedor',updatedAt:date,companyId,rfc:'XEXX010101000',nombre:'Logistics',rol:'PROVEEDOR',
    cuentaOperacionCode:'601-01',cuentaContrapartidaCode:'201-01',tipoTerceroDiot:'05',tipoOperacionDiot:'85',
    tasaIvaDefault:0,estatus69B:'LIMPIO',idFiscal:' US-101 ',pais:' zzz ',jurisdiccionFiscal:' XX ',
    regionFronteriza:'SUR',deductiblePct:0}],
  fixedAssets:[{...SAMPLE_ASSET,companyId}],annualTaxSnapshots:[annual.inputs],
  businessSegments:[{companyId,id:'mar',name:'Marítimo',code:'MAR',isActive:false}],
  polizaTemplates:[{companyId,id:'modelo',name:'Tráfico',tipo:'DIARIO',conceptoDefault:'Flete',
    movementsJson:[{accountCode:bank.code,cargoPct:100,businessSegmentId:'mar'}]}],
  customInpcEntries:[{companyId,year:2026,month:10,inpcValue:137.6241}],
  fiscalLossCarryforwards:losses
};
const importAccounts=mock(async (_id:string,_accounts:CompanyBackupBundle['accounts'])=>
  ({importedCount:bundle.accounts.length,updatedCount:0}));

test('Recuperar respaldo conserva partida doble, paridad, segmentación y vínculo bancario antes de cerrar',async()=>{
  const tables=new Map<string,Array<Record<string,unknown>>>();
  await withLocalQueries((url,init)=>{
    if(init?.method!=='POST')return Response.json({message:'Operación inesperada'},{status:409});
    tables.set(url.pathname.split('/').at(-1)!,JSON.parse(String(init.body)));
    return Response.json([]);
  },async()=>{
    await restoreBackupChildTables(getRequiredSupabase(),companyId,bundle,importAccounts);
    expect(importAccounts).toHaveBeenCalledWith(companyId,bundle.accounts);
    expect(tables.get('tax_parameters')).toHaveLength(1);
    expect(tables.get('tax_parameters')![0]).toMatchObject({coeficiente_utilidad:0.1962,tipo_cambio_dof_cierre:18.4023});
    expect(tables.get('polizas')![0]).toMatchObject({company_id:companyId,id:sale.id});
    const movements=tables.get('poliza_movements')!;
    expect(movements.map(m=>m.line_position)).toEqual([1,2]);
    for(const m of movements)expect(m).toMatchObject({poliza_id:sale.id,tipo_cambio:18.4023,business_segment_id:'mar'});
    for(const column of ['cargo_me','abono_me'])expect(movements.reduce((n,m)=>n+Number(m[column]),0)).toBe(100);
    for(const column of ['cargo','abono'])expect(movements.reduce((n,m)=>n+Number(m[column]),0)).toBe(1840.23);
    expect(tables.get('bank_statement_lines')![0]).toMatchObject({company_id:companyId,
      matched_movement_id:sale.movements[0]!.id,abono_banco:1840.23});
    expect(tables.get('business_segments')![0]).toMatchObject({code:'MAR',is_active:false});
    expect(tables.get('poliza_templates')![0]).toMatchObject({movements_json:bundle.polizaTemplates![0]!.movementsJson});
    expect(tables.get('custom_inpc_entries')![0]).toMatchObject({year:2026,month:10,inpc_value:137.6241});
    expect(tables.get('fiscal_loss_carryforwards')![0]).toMatchObject({loss_year:2024,remaining_amount:169.88});
    expect(tables.get('third_parties')![0]).toMatchObject({pais:'ZZZ',id_fiscal:'US-101',deductible_pct:0,
      jurisdiccion_fiscal:'XX',region_fronteriza:'SUR'});
    expect(tables.get('cfdi_documents')![0]).toMatchObject({moneda:'USD',tipo_cambio:18.4023});
    expect(Array.from(tables.keys()).at(-1)).toBe('period_locks');
    expect(tables.get('period_locks')![0]).toMatchObject({company_id:companyId,is_locked:true,periodo:10});
  });
});

test('La restauración se detiene antes de restablecer cierres si una partida falla',async()=>{
  const calls:string[]=[];
  await withLocalQueries(url=>{
    const table=url.pathname.split('/').at(-1)!;
    calls.push(table);
    if(table==='poliza_movements')return Response.json({message:'Cuenta inexistente'},{status:409});
    return Response.json([]);
  },async()=>{
    await expect(restoreBackupChildTables(getRequiredSupabase(),companyId,bundle,importAccounts))
      .rejects.toThrow(/poliza_movements.*Cuenta inexistente/);
    expect(calls).toEqual(['tax_parameters','polizas','poliza_movements']);
  });
});

test('La limpieza simulada sólo elimina registros de la empresa y se detiene si no puede abrir los periodos',async()=>{
  const calls:URL[]=[];
  let locked=true;
  await withLocalQueries((url,init)=>{
    if(init?.method==='DELETE')calls.push(url);
    return locked?Response.json({message:'Periodos protegidos'},{status:403}):Response.json([]);
  },async()=>{
    await expect(clearCompanyChildTables(getRequiredSupabase(),companyId)).rejects.toThrow(/period_locks/);
    expect(calls).toHaveLength(1);
    locked=false;
    await clearCompanyChildTables(getRequiredSupabase(),companyId);
    expect(calls[1]!.pathname).toEndWith('/period_locks');
    expect(calls.some(url=>url.pathname.endsWith('/bank_statement_lines'))).toBe(true);
    for(const url of calls)expect(url.searchParams.get('company_id')).toBe('eq.'+companyId);
  });
});

test('La restauración tolera una tabla opcional ausente, pero detiene los cierres ante una escritura denegada', async () => {
  const calls: string[] = [];
  let missing = true;
  await withLocalQueries(url => {
    const table = url.pathname.split('/').at(-1)!;
    calls.push(table);
    if (table !== 'annual_tax_snapshots') return Response.json([]);
    return missing
      ? Response.json({ code: '42P01', message: 'Tabla ausente' }, { status: 404 })
      : Response.json({ code: '42501', message: 'Acceso denegado' }, { status: 403 });
  }, async () => {
    const restore = () => restoreBackupChildTables(getRequiredSupabase(), companyId, bundle, importAccounts);
    await restore();
    expect(calls).toContain('annual_tax_snapshots');
    expect(calls.at(-1)).toBe('period_locks');
    calls.length = 0;
    missing = false;
    await expect(restore()).rejects.toThrow('[Restore annual_tax_snapshots] Error: Acceso denegado');
    expect(calls.at(-1)).toBe('annual_tax_snapshots');
    expect(calls).not.toContain('period_locks');
  });
});

import {expect,test} from 'bun:test';
import {supabaseAccountLedger as ledger} from '../src/lib/supabase/supabase-account-ledger';
import {supabaseAnnualTax as annual} from '../src/lib/supabase/supabase-annual-tax';
import {withLocalQueries} from './supabase-lecturas-locales';

const company={id:'empresa',rfc:'AAA010101AAA',name:'Prueba',regimen_fiscal:'601',current_period:10,current_year:2026,codigo_postal:'01000'};
const account={id:'banco',company_id:company.id,code:'102-01-001',name:'Banco',is_affectable:true,
  type:'ACTIVO',nature:'DEUDORA',initial_balance:100,level:3,currency:'MXN'};
const loss={lossYear:2024,originalAmount:250.05,appliedAmount:15.06,remainingAmount:234.99,notes:'Resumen anual'};
function movement(id:string,periodo:number,folio:number,cargo:string,abono:string){
  return {id,account_id:account.id,poliza_id:'p'+id,account_code:account.code,account_name:account.name,cargo,abono,
    referencia:'r'+id,concepto:'Pago',cfdi_uuid:'u'+id,polizas:{id:'p'+id,company_id:company.id,ejercicio:2026,
      fecha:periodo===9?'2026-09-20':'2026-10-01',periodo,folio,tipo:'DIARIO'}};
}

test('El auxiliar normaliza el rango, ordena por periodo y folio y cuadra al centavo con la balanza',async()=>{
  const rows=[movement('c',10,2,'8.06','0'),movement('b',10,1,'0','22.08'),movement('a',9,1,'16.07','0')];
  const queries:URLSearchParams[]=[];
  const summaries:unknown[]=[];
  await withLocalQueries((url,init)=>{
    const q=url.searchParams;
    if(url.pathname.endsWith('/companies')&&q.get('id')==='eq.empresa')return Response.json([company]);
    if(url.pathname.endsWith('/accounts')&&q.get('company_id')==='eq.empresa')return Response.json([account]);
    if(url.pathname.endsWith('/rpc/get_company_movement_summary_rpc')){
      summaries.push(JSON.parse(String(init?.body)));
      return Response.json(rows.map(({account_id,cargo,abono,polizas})=>({account_id,cargo,abono,...polizas})));
    }
    if(url.pathname.endsWith('/poliza_movements')){
      queries.push(q);
      return Response.json(q.get('polizas.periodo')==='eq.10'?rows.slice(0,2):rows);
    }
    return Response.json({message:'Consulta inesperada'},{status:400});
  },async()=>{
    const result=await ledger.getAccountLedger(company.id,account.id,2026,10,9);
    expect(result).toMatchObject({periodo:9,initialBalance:100,totalCharges:24.13,totalCredits:22.08,finalBalance:102.05});
    expect(result!.entries.map(e=>[e.movementId,e.runningBalance])).toEqual([['a',116.07],['b',93.99],['c',102.05]]);
    expect(result!.entries[1]).toMatchObject({fecha:'2026-10-01',polizaId:'pb',cfdiUuid:'ub',referencia:'rb'});
    expect(await ledger.getAccountLedger(company.id,account.code)).toMatchObject({
      periodo:10,initialBalance:116.07,totalCharges:8.06,totalCredits:22.08,finalBalance:102.05
    });
    expect(await ledger.getAccountLedger(company.id,'otra')).toBeNull();
  });
  expect(summaries).toEqual(Array(3).fill({p_company_id:company.id,p_max_ejercicio:2026}));
  expect(queries.map(q=>q.getAll('polizas.periodo'))).toEqual([['gte.9','lte.10'],['eq.10']]);
  for(const q of queries){
    expect(q.get('polizas.company_id')).toBe('eq.empresa');
    expect(q.get('polizas.ejercicio')).toBe('eq.2026');
    expect(q.get('account_id')).toBe('in.('+account.id+')');
    expect(q.has('or')).toBe(false);
  }
});

test('El auxiliar respeta el orden original de fechas antes de truncarlas y redondea cada movimiento al centavo', async () => {
  const parent = { ...account, id: 'padre', code: '205-00-000', level: 2, is_affectable: false };
  const rows = [movement('a', 10, 1, '0', '0.005'), movement('z', 10, 2, '10.075', '0')];
  rows[0]!.polizas.fecha += 'T20:00:00';
  rows[1]!.polizas.fecha += 'T08:00:00';
  let reads = 0;
  await withLocalQueries(url => {
    if (url.pathname.endsWith('/companies')) return Response.json([company]);
    if (url.pathname.endsWith('/accounts')) return Response.json([account, parent]);
    if (url.pathname.endsWith('/rpc/get_company_movement_summary_rpc')) return Response.json([]);
    if (url.pathname.endsWith('/poliza_movements')) { reads++; return Response.json(rows); }
    throw Error(url.pathname);
  }, async () => {
    const noChildren = await ledger.getAccountLedger(company.id, parent.code);
    expect(noChildren).toMatchObject({ entries: [], totalCharges: 0, totalCredits: 0 });
    expect(reads).toBe(0);
    const result = await ledger.getAccountLedger(company.id, account.id, 2026, 9, 10);
    expect(result).toMatchObject({ totalCharges: 10.08, totalCredits: 0.01, finalBalance: 100 });
    expect(result!.entries.map(e => [e.movementId, e.fecha, e.cargo, e.abono, e.runningBalance])).toEqual([
      ['z', '2026-10-01', 10.08, 0, 110.08], ['a', '2026-10-01', 0, 0.01, 110.07]
    ]);
    expect(reads).toBe(1);
  });
});

test('El remanente fiscal se actualiza por empresa y año de pérdida, con ambos periodos de cierre abiertos',async()=>{
  let saved:Record<string,unknown>|undefined;
  const locks:string[]=[];
  const writes:string[]=[];
  await withLocalQueries((url,init)=>{
    const q=url.searchParams;
    if(url.pathname.endsWith('/companies')&&q.get('id')==='eq.empresa')return Response.json([company]);
    if(url.pathname.endsWith('/period_locks')&&q.get('company_id')==='eq.empresa'&&q.get('ejercicio')==='eq.2026'){
      locks.push(String(q.get('periodo')));
      return Response.json([]);
    }
    if(url.pathname.endsWith('/fiscal_loss_carryforwards')){
      if(init?.method==='POST'&&q.get('on_conflict')==='company_id,loss_year'){
        saved=JSON.parse(String(init.body));
        writes.push(init.method);
        return new Response(null,{status:201});
      }
      if(q.get('company_id')==='eq.empresa'){
        if(init?.method==='GET')return Response.json(saved?[saved]:[]);
        if(init?.method==='DELETE'&&q.get('id')==='eq.flc_empresa_2024'){
          writes.push(init.method);
          saved=undefined;
          return new Response(null,{status:204});
        }
      }
    }
    return Response.json({message:'Consulta inesperada'},{status:400});
  },async()=>{
    const items=await annual.upsertFiscalLoss(company.id,loss);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({...loss,id:'flc_empresa_2024',companyId:company.id});
    expect(saved).toMatchObject({company_id:'empresa',loss_year:2024,original_amount:250.05,applied_amount:15.06,remaining_amount:234.99});
    expect(await annual.deleteFiscalLoss(company.id,items[0]!.id,2026)).toEqual([]);
  });
  expect(writes).toEqual(['POST','DELETE']);
  expect(locks).toEqual(['eq.12','eq.13','eq.12','eq.13']);
});

test('Los candados, un ejercicio sin resolver y pérdidas inválidas detienen la escritura',async()=>{
  const writes:string[]=[];
  let closed=true;
  await withLocalQueries((url,init)=>{
    if(init?.method!=='GET')writes.push(String(init?.method));
    if(url.pathname.endsWith('/period_locks')){
      return Response.json(closed&&url.searchParams.get('periodo')==='eq.13'?[{is_locked:true}]:[]);
    }
    return Response.json({message:'Acceso denegado'},{status:403});
  },async()=>{
    await expect(annual.upsertFiscalLoss(company.id,{...loss,ejercicio:2026})).rejects.toThrow('CERRADO');
    await expect(annual.deleteFiscalLoss(company.id,'pérdida',2026)).rejects.toThrow('CERRADO');
    closed=false;
    await expect(annual.upsertFiscalLoss(company.id,loss)).rejects.toThrow('resolver el ejercicio');
    await expect(annual.upsertFiscalLoss(company.id,{...loss,ejercicio:2026,appliedAmount:-1})).rejects.toThrow('negativos');
    await expect(annual.upsertFiscalLoss(company.id,{...loss,ejercicio:2026,remainingAmount:251})).rejects.toThrow('remanente');
    await expect(annual.listFiscalLosses(company.id)).rejects.toThrow('Acceso denegado');
  });
  expect(writes).toEqual([]);
});

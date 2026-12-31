import {expect,spyOn,test} from 'bun:test';
import {supabaseBankN1 as matching} from '../src/lib/supabase/supabase-bank-n1';
import {supabaseBank} from '../src/lib/supabase/supabase-bank';
import {supabaseCompaniesAndAccounts} from '../src/lib/supabase/supabase-companies-accounts';
import {SAMPLE_ACCOUNT,SAMPLE_RECON} from './fiscal-bancos-datos';
import {withLocalQueries} from './supabase-lecturas-locales';

const companyId=SAMPLE_ACCOUNT.companyId;
const accountId=SAMPLE_ACCOUNT.id;
const line=SAMPLE_RECON.statementLines[0]!;
const pairs={bankLineIds:['primera','segunda'],movementIds:['uno','dos']};
const data={...SAMPLE_RECON,statementLines:[
  {...line,id:'primera',cargoBanco:124.34},{...line,id:'segunda',cargoBanco:125.66}
]};
const verified=[
  {id:'uno',poliza_id:'p1',account_id:accountId,cargo:0,abono:100.12,polizas:{company_id:companyId,ejercicio:2026,periodo:10}},
  {id:'dos',poliza_id:'p2',account_id:accountId,cargo:0,abono:149.88,polizas:[{company_id:companyId,ejercicio:2026,periodo:9}]}
];

async function simulate(work:()=>Promise<void>){
  const accounts=spyOn(supabaseCompaniesAndAccounts,'getCompanies').mockResolvedValue([]);
  const reconciliation=spyOn(supabaseBank,'getBankReconciliation').mockResolvedValue(data);
  try{await work();}finally{accounts.mockRestore();reconciliation.mockRestore();}
}

test('Conciliar dos cargos contra dos pólizas verifica la empresa, ambos periodos y excluye repeticiones',async()=>{
  const writes:unknown[]=[];
  const periods:string[]=[];
  const scopes:string[]=[];
  await simulate(()=>withLocalQueries((url,init)=>{
    if(init?.method==='POST'){
      writes.push(JSON.parse(String(init.body)));
      return Response.json({appliedCount:2,matchedLineIds:pairs.bankLineIds});
    }
    if(url.pathname.endsWith('/poliza_movements')){
      scopes.push(url.searchParams.get('polizas.company_id')??'');
      return Response.json(verified);
    }
    scopes.push(url.searchParams.get('company_id')??'');
    if(url.pathname.endsWith('/period_locks'))periods.push(url.searchParams.get('periodo')??'');
    return Response.json([]);
  },async()=>{
    const result=await matching.applyBankNmMatches(companyId,accountId,[
      {bankLineIds:['primera'],movementIds:['ajeno']},
      {bankLineIds:['segunda'],movementIds:['uno']},
      {...pairs,movementIds:['uno','uno','dos']},pairs
    ],2026,10);
    expect(scopes.length).toBeGreaterThan(4);
    expect(scopes.every(scope=>scope==='eq.'+companyId)).toBe(true);
    expect(periods).toContain('eq.9');
    expect(periods).toContain('eq.10');
    expect(writes).toEqual([{p_company_id:companyId,p_pairs:[pairs]}]);
    expect(result.matchedLineIds).toEqual(pairs.bankLineIds);
    expect(result.appliedCount).toBe(2);
  }));
});

test('Un movimiento conciliado en otro periodo no se reaplica y el candado de origen impide la operación entera',async()=>{
  for(const locked of [false,true]){
    const writes:string[]=[];
    await simulate(()=>withLocalQueries((url,init)=>{
      if(init?.method!=='GET')writes.push(url.pathname);
      if(url.pathname.endsWith('/poliza_movements'))return Response.json(verified);
      if(url.pathname.endsWith('/bank_statement_lines')&&!locked)return Response.json([{id:'antes',matched_movement_id:'uno'}]);
      if(url.pathname.endsWith('/period_locks')&&url.searchParams.get('periodo')==='eq.9')return Response.json([{is_locked:true}]);
      return Response.json([]);
    },async()=>{
      const run=matching.applyBankNmMatches(companyId,accountId,[pairs],2026,10);
      if(locked)await expect(run).rejects.toThrow('CERRADO');
      else expect((await run).appliedCount).toBe(0);
      expect(writes).toEqual([]);
    }));
  }
});

test.each([
  ['Una denegación del RPC atómico no dispara escrituras cliente de respaldo', {message:'Permiso denegado'}, 403],
  ['La conciliación N:M sólo interpreta el mensaje cuando falta el RPC', {code:'PGRST202',message:'Sin función'}, 404]
] as const)('%s', async (_,error,status)=>{
  const writes:string[]=[];
  await simulate(()=>withLocalQueries((url,init)=>{
    if(init?.method==='GET')return Response.json(url.pathname.endsWith('/poliza_movements')?verified:[]);
    writes.push(url.pathname);
    return Response.json(error,{status});
  },async()=>{
    await expect(matching.applyBankNmMatches(companyId,accountId,[pairs],2026,10)).rejects.toThrow(error.message);
    expect(writes).toEqual(['/rest/v1/rpc/apply_bank_nm_matches_atomic']);
  }));
});

for(const failure of ['disputa','inserción','ninguno'] as const){
  const cases={disputa:'revierte solo filas obtenidas ante una disputa',
    inserción:'libera las filas si falla la inserción',ninguno:'respeta el total aunque haya varias pólizas'};
  test('La conciliación N:M sin RPC '+cases[failure],async()=>{
    const updates:URL[]=[];
    const inserts:unknown[]=[];
    await simulate(()=>withLocalQueries((url,init)=>{
      if(url.pathname.includes('/rpc/'))return Response.json({message:'PGRST202'},{status:404});
      if(url.pathname.endsWith('/poliza_movements'))return Response.json(verified);
      if(init?.method==='PATCH'){
        updates.push(url);
        return Response.json(failure==='disputa'?[{id:'primera'}]:data.statementLines.map(({id})=>({id})));
      }
      if(init?.method==='POST'){
        inserts.push(...JSON.parse(String(init.body)));
        if(failure==='inserción')return Response.json({message:'No se pudo vincular'},{status:409});
      }
      return Response.json([]);
    },async()=>{
      const run=matching.applyBankNmMatches(companyId,accountId,[pairs],2026,10);
      if(failure==='inserción')await expect(run).rejects.toThrow('No se pudo vincular');
      else expect((await run).appliedCount).toBe(failure==='disputa'?0:2);
      expect(updates[0]?.searchParams.get('matched_movement_id')).toBe('is.null');
      if(failure!=='ninguno'){
        expect(updates).toHaveLength(2);
        const undo=updates[1]!.searchParams;
        expect(undo.get('company_id')).toBe('eq.'+companyId);
        expect(undo.get('matched_movement_id')).toBe('eq.uno');
        expect(undo.get('id')).toBe(failure==='disputa'?'in.(primera)':'in.(primera,segunda)');
      }else expect(updates).toHaveLength(1);
      if(failure==='disputa')expect(inserts).toHaveLength(0);
      else expect(inserts).toMatchObject([
        {company_id:companyId,bank_line_id:'primera',matched_amount:124.34},
        {company_id:companyId,bank_line_id:'segunda',matched_amount:125.66},
        {company_id:companyId,movement_id:'dos',matched_amount:0}
      ]);
    }));
  });
}

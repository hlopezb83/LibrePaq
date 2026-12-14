import {test,expect,spyOn} from 'bun:test';
import {dashboardFixture} from './tablero-escenarios';
import {render} from './fiscal-bancos-render';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';

async function scenario(mode:'sinRespuesta'|'empresa'|'periodo'|'cuenta'|'correcto'){
  const {views,client,bank,accounts}=await dashboardFixture();
  const q=client();
  const read=async(_id:string,accountId?:string)=>{
    const account=accounts.find(a=>a.id===accountId)!;
    if(accountId==='otra' && mode==='sinRespuesta') throw Error('Banco no disponible');
    const current=accountId==='otra';
    return {...bank,periodo:current&&mode==='periodo'?9:10,
      account:current&&mode==='cuenta'?accounts[0]!:{...account,companyId:current&&mode==='empresa'?'ajena':account.companyId},
      summary:{...bank.summary,movimientosPendientesBanco:0,movimientosPendientesLibros:0,saldoFinalLibros:200.01},
      statementLines:bank.statementLines.map(line=>({...line,ejercicio:bank.ejercicio,accountId:account.id})),
    };
  };
  const local=spyOn(localApiClient,'getBankReconciliation').mockImplementation(read);
  const remote=spyOn(supabaseCloudApi,'getBankReconciliation').mockImplementation(read);
  const retain=spyOn(q,'clear').mockImplementation(()=>{});
  try{
    render(views.tablero,false,q);
    const rows=q.getQueryCache().findAll({queryKey:['bank-reconciliation']});
    const query=rows.find(row=>Array.isArray(row.queryKey[2]) && row.queryKey[2].length===2)!;
    expect(query).toBeDefined();
    q.setQueryData(query.queryKey,{...bank,summary:{...bank.summary,movimientosPendientesBanco:0,movimientosPendientesLibros:0}});
    expect(render(views.tablero,false,q)).toContain('Conciliado 100%');
    await query.fetch().catch(()=>undefined);
    const html=render(views.tablero,false,q);
    return {status:query.state.status,html,summary:q.getQueryData<typeof bank>(query.queryKey)?.summary};
  }finally{
    local.mockRestore();remote.mockRestore();retain.mockRestore();q.clear();
  }
}

for(const issue of ['sinRespuesta','empresa','cuenta','periodo'] as const){
  test('El tablero no declara conciliación completa con una cuenta inconsistente '+issue,async()=>{
    const {status,html}=await scenario(issue);
    expect(status).toBe('error');
    expect(html).not.toContain('Conciliado 100%');
    expect(html).not.toContain('Estado de cuenta conciliado 100%');
    expect(html).toContain('No disponible');
  });
}
test('El tablero conserva saldos y conciliación si coinciden ambas cuentas',async()=>{
  const {status,html,summary}=await scenario('correcto');
  expect(status).toBe('success');
  expect(html).toContain('Conciliado 100%');
  expect(summary?.saldoFinalLibros).toBe(400.02);
});

import {expect,test} from 'bun:test';
import {withLocalQueries} from './supabase-lecturas-locales';
import {supabaseCompaniesAndAccounts as accounts} from '../src/lib/supabase/supabase-companies-accounts';

const payload={name:'Cuenta de muestra',satGroupCode:'102.01',type:'ACTIVO',nature:'DEUDORA',initialBalance:0};
const account={id:'cuenta',company_id:'empresa',code:'102-01-001',name:payload.name,
  type:payload.type,nature:payload.nature,initial_balance:0,currency:'MXN'};
const change=()=>accounts.updateAccount(account.id,payload);
const remove=()=>accounts.deleteAccount(account.id);
async function scenario(mode:string,work:()=>Promise<void>){
  const writes:string[]=[];
  await withLocalQueries((url,init)=>{
    const method=init?.method??'GET';
    const table=url.pathname.split('/').at(-1);
    if(method==='DELETE'||method==='PATCH'){
      writes.push(method+' '+url.searchParams.get('id')+' '+url.searchParams.get('company_id'));
      return Response.json(mode==='sinCambio'?[]:[{id:account.id}]);
    }
    if(mode==='rechazo' && table==='accounts' && method==='GET' || mode===table && method==='HEAD')
      return Response.json({message:'Error de lectura'},{status:403});
    if(method==='HEAD'){
      if(mode==='sinConteo')return new Response(null);
      const count=mode==='con-'+table ? 1 : 0;
      return new Response(null,{headers:{'Content-Range':'*/'+count}});
    }
    if(table==='period_locks'||mode==='ausente')return Response.json([]);
    return Response.json([{...account,initial_balance:mode==='saldo'?100:0}]);
  },work);
  return writes;
}
for(const mode of ['ausente','rechazo','poliza_movements','accounts','bank_statement_lines','sinConteo','con-accounts','con-bank_statement_lines','saldo']){
  test('No borra una cuenta sin validar movimiento, ficha y subcuentas '+mode,async()=>{
    const writes=await scenario(mode,async()=>{
      if(mode==='ausente')expect((await remove()).deleted).toBe(false);
      else await expect(remove()).rejects.toThrow();
    });
    expect(writes).toEqual([]);
  });
}
test('No actualiza el registro si la lectura no lo encontró o falló',async()=>{
  for(const mode of ['ausente','rechazo']){
    const writes=await scenario(mode,async()=>{
      if(mode==='ausente')expect((await change()).updated).toBe(false);
      else await expect(change()).rejects.toThrow();
    });
    expect(writes).toEqual([]);
  }
});
test('Una respuesta sin filas no acredita la edición ni la eliminación',async()=>{
  await scenario('sinCambio',async()=>{
    expect((await change()).updated).toBe(false);
    expect((await remove()).deleted).toBe(false);
  });
});
test('Los movimientos existentes impiden eliminar y los cambios de naturaleza respetan los candados',async()=>{
  expect(await scenario('con-poliza_movements',async()=>{
    expect((await remove()).hasMovements).toBe(true);
    await expect(accounts.updateAccount(account.id,{...payload,nature:'ACREEDORA'})).rejects.toThrow('movimientos');
  })).toEqual([]);
  const writes=await scenario('correcto',async()=>{
    expect((await accounts.updateAccount(account.id,{...payload,nature:'ACREEDORA'})).updated).toBe(true);
  });
  expect(writes).toHaveLength(1);
});
test('Ambas operaciones verifican la fila de la misma empresa',async()=>{
  const writes=await scenario('correcto',async()=>{
    expect((await change()).updated).toBe(true);
    expect((await remove()).deleted).toBe(true);
  });
  expect(writes).toEqual(['PATCH eq.cuenta eq.empresa','DELETE eq.cuenta eq.empresa']);
});

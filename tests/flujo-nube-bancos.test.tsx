import {expect,mock,spyOn,test} from 'bun:test';
import type { QueryClient } from '@tanstack/react-query';
import {toast} from 'sonner';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import {useBancosTabState} from '../src/views/fiscal-bancos/useBancosTabState';
import {exercise} from './fiscal-bancos-transiciones';
import {fiscalClient} from './fiscal-bancos-escenarios';
import {SAMPLE_ACCOUNT as bank,SAMPLE_RECON as reconciliation} from './fiscal-bancos-datos';

const args={activeCompanyId:bank.companyId,currentYear:2026,currentPeriod:10,accounts:[bank],isPeriodLocked:false,enabled:true};
const event={preventDefault:()=>{}};
const file=()=>new File(['fecha,descripcion,monto\n2026-10-22,Pago de prueba,-45.67\n2026-10-23,Abono,128.10'],'banco.csv');

const bankScopes=['bank-reconciliation','dashboard','fiscal-workpaper','diot','auxiliares-diario','annual-tax','sat-xml'];
const refreshed=(scopes:string[])=>scopes.map<Parameters<QueryClient['invalidateQueries']>>(
  key=>[{queryKey:[key,bank.companyId],refetchType:'active'}]
);

function simulateBank(){
  const save=mock<typeof localApiClient.addBankStatementLines>().mockResolvedValue(reconciliation);
  const auto=mock<typeof localApiClient.autoMatchBankReconciliation>().mockResolvedValue({matchedCount:1,reconciliation});
  const post=mock<typeof localApiClient.createPolizaFromBankLine>().mockResolvedValue({createdPolizaId:'p1',reconciliation});
  const revert=mock<typeof localApiClient.unmatchBankLine>().mockResolvedValue({unmatched:true,reconciliation});
  const error=spyOn(toast,'error').mockReturnValue('error');
  const warning=spyOn(toast,'warning').mockReturnValue('warning');
  const success=spyOn(toast,'success').mockReturnValue('ok');
  const info=spyOn(toast,'info').mockReturnValue('nota');
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'addBankStatementLines').mockImplementation(save),
    spyOn(api,'autoMatchBankReconciliation').mockImplementation(auto),
    spyOn(api,'createPolizaFromBankLine').mockImplementation(post),
    spyOn(api,'unmatchBankLine').mockImplementation(revert)
  ]);
  return {save,auto,post,revert,error,warning,success,info,restore:()=>{
    for(const spy of [...spies,success,info,warning,error])spy.mockRestore();
  }};
}

test('La conciliación usa solo cuentas de banco afectables y excluye las partidas ya vinculadas',()=>{
  const client=fiscalClient();
  const line=reconciliation.statementLines[0]!;
  const book=reconciliation.bookMovements[0]!;
  client.setQueryData(['bank-reconciliation',bank.companyId,bank.id,2026,10],{
    ...reconciliation,statementLines:[line,{...line,id:'pago',cargoBanco:0,abonoBanco:75.25},
      {...line,id:'ya',matchedMovementId:book.movementId}],
    bookMovements:[book,{...book,movementId:'vinculado',isMatched:true}]
  });
  const accounts=[{...bank,id:'mayor',isAffectable:false},{...bank,id:'caja',code:'101-01'},bank];
  const [state]=exercise(()=>useBancosTabState({...args,accounts}),[],client);
  expect(state?.bankAccounts).toEqual([bank]);
  expect(state?.effectiveBankId).toBe(bank.id);
  expect(state?.reconFormula).toEqual({cargosBancoNoRegistrados:250,depositosBancoNoRegistrados:75.25,
    cargosContablesEnTransito:0,abonosContablesEnTransito:250,saldoConciliadoEstimado:825.25});
});

test('Un doble envío de CSV respeta los signos, permite reintentar tras un fallo y libera el selector',async()=>{
  const api=simulateBank();
  try {
    const client=fiscalClient();
    const refresh=spyOn(client,'invalidateQueries');
    const state=exercise(()=>useBancosTabState(args),[],client)[0]!;
    const target={files:[file()],value:'banco.csv'};
    api.save.mockRejectedValueOnce(new Error('Fallo de escritura controlado'));
    await Promise.all([Reflect.apply(state.handleCsvUpload,undefined,[{target}]),state.handleCsvFile(file())]);
    expect(target.value).toBe('');
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.error).toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    await state.handleCsvFile(file());
    expect(refresh.mock.calls).toEqual(refreshed(bankScopes));
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1]?.[0]).toMatchObject({companyId:bank.companyId,accountId:bank.id,lines:[
      {fecha:'2026-10-22',cargoBanco:45.67,abonoBanco:0},{fecha:'2026-10-23',cargoBanco:0,abonoBanco:128.10}
    ]});
    expect(api.success.mock.calls.at(-1)?.[0]).toContain('2 movimientos');
    await state.handleCsvFile(new File(['fecha,descripcion,monto'],'vacio.csv'));
    expect(api.save).toHaveBeenCalledTimes(2);
  }finally{api.restore();}
});

test('Captura manual valida monto positivo y evita dos escrituras mientras la primera está pendiente',async()=>{
  const api=simulateBank();
  try {
    const states=exercise(()=>useBancosTabState(args),[initial=>{
      Reflect.apply(initial.handleAddBankLineSubmit,undefined,[event]);
      initial.setBFecha('2026-10-01');
      initial.setBTipo('ABONO');
      initial.setBDesc('Ingreso');
      initial.setBRef('Banco-1');
      initial.setBMonto(120.438);
    }]);
    expect(api.warning.mock.calls[0]?.[0]).toBe('Importe bancario requerido');
    expect(String(api.warning.mock.calls[0]?.[1]?.description ?? '')).toContain('mayor a');
    expect(api.save).not.toHaveBeenCalled();
    const state=states.at(-1)!;
    for(let i=0;i<2;i++)Reflect.apply(state.handleAddBankLineSubmit,undefined,[event]);
    await new Promise(resolve=>setTimeout(resolve,0));
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0]?.[0].lines).toEqual([
      {fecha:'2026-10-01',referencia:'Banco-1',descripcion:'Ingreso',cargoBanco:0,abonoBanco:120.44}
    ]);
  }finally{api.restore();}
});

test('El bloqueo del periodo y la consulta de cliente impiden altas, conciliación, pólizas y desvinculación',async()=>{
  const api=simulateBank();
  try {
    for(const flags of [{isReadOnlyClient:true},{isPeriodLocked:true}]){
      const state=exercise(()=>useBancosTabState({...args,...flags}),[s=>s.setBMonto(200)])[1]!;
      Reflect.apply(state.handleAddBankLineSubmit,undefined,[event]);
      await state.handleCsvFile(file());
      const reason='isReadOnlyClient' in flags ? /solo lectura/ : /Periodo bloqueado/;
      await expect(state.autoMatchMutation.mutateAsync()).rejects.toThrow(reason);
      await expect(state.createPolizaFromBankMutation.mutateAsync('line-1')).rejects.toThrow(reason);
      await expect(state.unmatchBankLineMutation.mutateAsync('line-1')).rejects.toThrow(reason);
    }
    for(const write of [api.save,api.auto,api.post,api.revert])expect(write).not.toHaveBeenCalled();
  }finally{api.restore();}
});

test('Conciliación, generación con IVA opcional y desvinculación se aplican a las partidas indicadas',async()=>{
  const api=simulateBank();
  try{
    const client=fiscalClient();
    const refresh=spyOn(client,'invalidateQueries');
    const state=exercise(()=>useBancosTabState(args),[],client)[0]!;
    await state.autoMatchMutation.mutateAsync();
    expect(api.auto).toHaveBeenCalledWith(bank.companyId,bank.id,2026,10);
    api.auto.mockResolvedValueOnce({matchedCount:0,reconciliation});
    await state.autoMatchMutation.mutateAsync();
    expect(api.info.mock.calls[0]?.[0]).toContain('conciliados');
    await state.createPolizaFromBankMutation.mutateAsync('line-1');
    await state.createPolizaFromBankMutation.mutateAsync({lineId:'line-2',counterAccountCode:'601.01',desglosarIva:false});
    expect(api.post.mock.calls).toEqual([['line-1',{desglosarIva:true}],['line-2',{counterAccountCode:'601.01',desglosarIva:false}]]);
    await state.unmatchBankLineMutation.mutateAsync('line-1');
    expect(api.revert).toHaveBeenCalledWith('line-1');
    const posted=['bank-reconciliation','polizas','accounts','account-ledger','reports',...bankScopes.slice(1)];
    expect(refresh.mock.calls).toEqual(refreshed([...bankScopes,...bankScopes,...posted,...posted,...bankScopes]));
  }finally{api.restore();}
});

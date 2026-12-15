import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import * as storage from '../src/lib/storage';
import * as efos from '../src/lib/sat-69b-storage';
import {useBankClosureBalance} from '../src/views/fiscal-bancos/useBankClosureBalance';
import {useImportarLista69B} from '../src/views/fiscal-bancos/Importar69BModal';
import {SAMPLE_ACCOUNT as bank,SAMPLE_RECON} from './fiscal-bancos-datos';
import {exercise} from './fiscal-bancos-transiciones';

const args={companyId:bank.companyId,effectiveBankId:bank.id,year:2026,period:10,
  isWriteLocked:false,reconData:SAMPLE_RECON};
const key='lp_bank_final_bal_'+bank.companyId+'_'+bank.id+'_2026_10';

test('El saldo de cierre distingue cero de sin captura e ignora un extracto de otro periodo',()=>{
  const read=spyOn(storage,'readStorageItem').mockReturnValue('998.14');
  const write=spyOn(storage,'writeStorageItem').mockImplementation(()=>{});
  try{
    const mount=(periodo:number)=>{
      const reconData={...SAMPLE_RECON,periodo,summary:{...SAMPLE_RECON.summary,saldoBancoCierre:0}};
      return exercise(()=>useBankClosureBalance({...args,reconData}),[()=>{}],undefined,deps=>deps.includes(key))[1]!;
    };
    const previous=mount(9);
    expect(previous.bankStatementBalance).toBe(998.14);
    expect(read).toHaveBeenCalledWith(key);
    expect(write).not.toHaveBeenCalled();
    const current=mount(10);
    expect(current.hasCapturedBankBalance).toBe(true);
    expect(current.bankStatementBalance).toBe(0);
    expect(write).toHaveBeenCalledWith(key,'0');
    read.mockReturnValueOnce(null);
    expect(mount(9).hasCapturedBankBalance).toBe(false);
  }finally{read.mockRestore();write.mockRestore();}
});

// Reloj local al gesto de edición. Se disparan las tareas restantes una vez restaurado el reloj.
function edit(state:ReturnType<typeof useBankClosureBalance>,inputs:string[]){
  const timers=new Map<number,()=>void>();
  const set=Object.getOwnPropertyDescriptor(globalThis,'setTimeout')!;
  const clear=Object.getOwnPropertyDescriptor(globalThis,'clearTimeout')!;
  let id=0;
  try{
    Object.defineProperty(globalThis,'setTimeout',{configurable:true,value:(run:()=>void)=>{
      timers.set(++id,run);return id;
    }});
    Object.defineProperty(globalThis,'clearTimeout',{configurable:true,value:(token:number)=>timers.delete(token)});
    for(const text of inputs)state.handleBankBalanceChange(text);
  }finally{
    Object.defineProperty(globalThis,'setTimeout',set);
    Object.defineProperty(globalThis,'clearTimeout',clear);
  }
  for(const run of timers.values())run();
}

test('Al cambiar el saldo solo se persiste el último valor con empresa, banco y periodo correctos',async()=>{
  const save=mock<typeof localApiClient.saveBankClosureBalance>().mockResolvedValue(undefined);
  const remove=mock<typeof localApiClient.deleteBankClosureBalance>().mockResolvedValue(undefined);
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'saveBankClosureBalance').mockImplementation(save),
    spyOn(api,'deleteBankClosureBalance').mockImplementation(remove)
  ]);
  const error=spyOn(toast,'error').mockReturnValue('aviso');
  try{
    const state=exercise(()=>useBankClosureBalance(args),[])[0]!;
    edit(state,['1','12','$1,234.56']);
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(bank.companyId,bank.id,2026,10,1234.56);
    edit(state,['','12','']);
    await Promise.resolve();
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(bank.companyId,bank.id,2026,10);
    const locked=exercise(()=>useBankClosureBalance({...args,isWriteLocked:true}),[])[0]!;
    edit(locked,['480.12','']);
    expect(save).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
    save.mockRejectedValueOnce(new Error('Interrupción'));
    remove.mockRejectedValueOnce(new Error('Interrupción'));
    edit(state,['98.20']);
    edit(state,['']);
    await new Promise(resolve=>setTimeout(resolve,0));
    expect(error.mock.calls[0]?.[0]).toContain('guardar');
    expect(error.mock.calls[1]?.[0]).toContain('limpiar');
  }finally{
    error.mockRestore();
    for(const spy of spies)spy.mockRestore();
  }
});

test('El padrón 69-B distingue un archivo inválido y consolida las correcciones antes de importar localmente',async()=>{
  const save=spyOn(efos,'save69BDatabase').mockImplementation(()=>{});
  const complete=mock((_count:number)=>{});
  const close=mock(()=>{});
  const old=Object.getOwnPropertyDescriptor(globalThis,'FileReader');
  const csv=[
    '1;ABC010101AB1;EMPRESA X;Presunto;500-05;03/01/2024;04/01/2024',
    '2;ABC010101AB1;EMPRESA X;Desvirtuado;500-05;03/06/2024;04/06/2024'
  ].join('\n');
  class Reader{
    onload?:(evt:{target:{result:ArrayBufferLike}})=>void;
    onerror?:()=>void;
    readAsArrayBuffer(file:File){
      if(file.name==='error.csv'){this.onerror?.();return;}
      const data=file.name==='lista.csv'?csv:'sin datos';
      this.onload?.({target:{result:new TextEncoder().encode(data).buffer}});
    }
  }
  const file=(name:string)=>new File([],name);
  try{
    Object.defineProperty(globalThis,'FileReader',{configurable:true,value:Reader});
    const hook=()=>useImportarLista69B({isOpen:true,onImportComplete:complete,onClose:close})!;
    const steps=exercise(hook,[
      s=>Reflect.apply(s.handleDrop,undefined,[{preventDefault:()=>{},dataTransfer:{files:[file('otro.pdf')]}}]),
      s=>{
        expect(s.parseError).toContain('formato CSV');
        Reflect.apply(s.handleFileChange,undefined,[{target:{files:[file('error.csv')]}}]);
      },
      s=>{
        expect(s.parseError).toContain('No se pudo abrir');
        Reflect.apply(s.handleFileChange,undefined,[{target:{files:[file('vacio.csv')]}}]);
      },
      s=>{
        expect(s.parseError).toContain('No se encontraron');
        const target={files:[file('lista.csv')],value:'lista.csv'};
        Reflect.apply(s.handleFileChange,undefined,[{target}]);
        expect(target.value).toBe('');
      }
    ]);
    const ready=steps.at(-1)!;
    expect(ready.parseError).toBeNull();
    expect(ready.parseResult?.records.get('ABC010101AB1')?.situacion).toBe('DESVIRTUADO');
    expect(save).not.toHaveBeenCalled();
    await ready.handleApply();
    expect(save.mock.calls[0]?.[0]).toHaveLength(1);
    expect(save.mock.calls[0]?.[1]).toEqual({cloudSynced:false});
    expect(complete).toHaveBeenCalledWith(1);
    expect(close).toHaveBeenCalledTimes(1);
  }finally{
    if(old)Object.defineProperty(globalThis,'FileReader',old);else Reflect.deleteProperty(globalThis,'FileReader');
    save.mockRestore();
  }
});

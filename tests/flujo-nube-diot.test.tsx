import * as React from 'react';
import {MutationObserver} from '@tanstack/react-query';
import {expect,mock,spyOn,test} from 'bun:test';
import {toast} from 'sonner';
import {localApiClient} from '../src/lib/api-client';
import {supabaseCloudApi} from '../src/lib/supabase/supabase-client-facade';
import * as formatters from '../src/lib/formatters';
import {useDiotBancosManager} from '../src/views/fiscal-bancos/useDiotBancosManager';
import {usePadronProveedores} from '../src/views/fiscal-bancos/usePadronProveedores';
import type {ThirdPartyRecord} from '../src/shared/types';
import {exercise} from './fiscal-bancos-transiciones';
import {render} from './fiscal-bancos-render';
import {base,company,diot,fiscalClient} from './fiscal-bancos-escenarios';

function manage(route:string,locked=false){
  const client=fiscalClient();
  const period=[company.id,company.currentYear,company.currentPeriod];
  client.setQueryData(['diot',...period],diot);
  client.setQueryData(['period-lock',...period],{isLocked:true});
  const states:ReturnType<typeof useDiotBancosManager>[]=[];
  function Probe(){states.push(useDiotBancosManager());return null;}
  render(<Probe/>,locked,client,'/fiscal-bancos?tab='+route);
  return states[0]!;
}

test('La navegación fiscal respeta los permisos efectivos y los candados del periodo',async()=>{
  const partner=manage('BANCOS',true);
  expect(partner.activeTab).toBe('CXC_CXP');
  expect(partner.isPartnerPortal).toBe(true);
  const admin=manage('BANCOS');
  expect(admin.activeTab).toBe('CONCILIACION');
  expect(admin.isPeriodLocked).toBe(true);
  const msg=spyOn(toast,'error').mockReturnValue('sin-permiso');
  try{
    await expect(partner.createPolizaFromBankMutation.mutateAsync('partida')).rejects.toThrow(/solo lectura/);
    await expect(admin.createPolizaFromBankMutation.mutateAsync('partida')).rejects.toThrow(/Periodo bloqueado/);
  } finally{msg.mockRestore();}
});

test('La cédula DIOT conserva el periodo, CFDI, retenciones y línea del SAT en ambas descargas',async()=>{
  const state=manage('DIOT');
  expect(state.activeTab).toBe('DIOT');
  const csv=spyOn(formatters,'downloadCsvFile').mockImplementation(()=>{});
  const notify=spyOn(toast,'success').mockReturnValue('archivo');
  const oldDoc=Object.getOwnPropertyDescriptor(globalThis,'document');
  const oldUrl=Object.getOwnPropertyDescriptor(URL,'createObjectURL');
  const files:Blob[]=[];
  const names:string[]=[];
  try{
    Object.defineProperty(globalThis,'document',{configurable:true,value:{
      getElementById:()=>null,
      createElement:()=>({download:'',click(){names.push(this.download);}})
    }});
    Object.defineProperty(URL,'createObjectURL',{configurable:true,value:(blob:Blob)=>{
      files.push(blob);return 'blob:local';
    }});
    state.handleExportDiotCsv();
    state.handleDownloadDiotTxt();
    const [name,headers,rows]=csv.mock.calls[0]!;
    expect(name).toBe('Cedula_DIOT_'+company.rfc+'_2025_P10.csv');
    expect(headers).toHaveLength(15);
    expect(rows).toEqual([['04','03',company.rfc,'Proveedor de servicios',1000,0,0,0,0,160,0,0,1160,1,diot.batchTxtContent]]);
    expect(names).toEqual([diot.filename]);
    expect(await files[0]!.text()).toBe(diot.batchTxtContent);
  }finally{
    csv.mockRestore();notify.mockRestore();
    if(oldDoc)Object.defineProperty(globalThis,'document',oldDoc);else Reflect.deleteProperty(globalThis,'document');
    if(oldUrl)Object.defineProperty(URL,'createObjectURL',oldUrl);else Reflect.deleteProperty(URL,'createObjectURL');
  }
});

const supplier:ThirdPartyRecord={
  id:'tp-1',companyId:company.id,rfc:'XEXX010101000',nombre:'Proveedor de prueba',rol:'PROVEEDOR',
  cuentaOperacionCode:'601-01-002',cuentaContrapartidaCode:'201-01-001',tipoTerceroDiot:'05',tipoOperacionDiot:'06',
  tasaIvaDefault:0,estatus69B:'LIMPIO',pais:'USA',idFiscal:'T123',deductiblePct:0,updatedAt:'2026-01-01'
};

test('Editar un proveedor extranjero respeta el ID, depura la jurisdicción y no copia datos al siguiente registro',async()=>{
  const save=mock<typeof localApiClient.saveThirdParty>().mockResolvedValue(supplier);
  const remove=mock<typeof localApiClient.deleteThirdParty>().mockResolvedValue({deleted:true});
  const spies=[localApiClient,supabaseCloudApi].flatMap(api=>[
    spyOn(api,'saveThirdParty').mockImplementation(save),spyOn(api,'deleteThirdParty').mockImplementation(remove)
  ]);
  const old=Object.getOwnPropertyDescriptor(globalThis,'document');
  const updateMutations=spyOn(React,'useEffect').mockImplementation((mount,deps)=>{
    if(deps?.[0] instanceof MutationObserver)mount();
  });
  const focus=mock(()=>{});
  const feedback=mock(()=>{});
  try{
    const history=exercise(()=>usePadronProveedores({...base,onFeedback:feedback}),[
      s=>{
        Object.defineProperty(globalThis,'document',{configurable:true,value:{getElementById:()=>({focus})}});
        try{s.selectThirdPartyForEdit(supplier);}finally{
          if(old)Object.defineProperty(globalThis,'document',old);else Reflect.deleteProperty(globalThis,'document');
        }
      },
      s=>{
        expect(s.tpPais).toBe('USA');
        s.setTpPais(' zzz ');s.setTpJurisdiccionFiscal(' Zona A ');s.setTpIdFiscal(' TX-1 ');
      },
    ]);
    expect(focus).toHaveBeenCalledTimes(1);
    await history[2]!.saveThirdPartyMutation.mutateAsync();
    expect(save.mock.calls[0]?.[0]).toMatchObject({companyId:company.id,id:supplier.id,pais:'ZZZ',
      jurisdiccionFiscal:'Zona A',idFiscal:'TX-1',deductiblePct:0});
    const next=exercise(()=>usePadronProveedores({...base,onFeedback:feedback}),[
      s=>{s.setTpNombre('Otro');s.setTpIdFiscal('ABC');},
      s=>s.resetForm(),
      s=>{
        expect(s.tpIdFiscal).toBe('');
        expect(s.tpNombre).toBe('');
        expect(s.isEditing).toBe(false);
        s.setTpRfc(' aaa-010101.aaa ');
        s.setTpNombre('Proveedor nacional');
      }
    ]);
    await next[3]!.saveThirdPartyMutation.mutateAsync();
    expect(save.mock.calls[1]?.[0]).toMatchObject({rfc:'AAA010101AAA',idFiscal:null,pais:null,jurisdiccionFiscal:null});
    expect(save.mock.calls[1]?.[0]).not.toHaveProperty('id');
    await next[3]!.deleteThirdPartyMutation.mutateAsync(supplier.id);
    expect(remove).toHaveBeenCalledWith(company.id,supplier.id);
    const readOnly=exercise(()=>usePadronProveedores({...base,isReadOnlyClient:true}),[])[0]!;
    await expect(readOnly.saveThirdPartyMutation.mutateAsync()).rejects.toThrow(/solo lectura/);
    await expect(readOnly.deleteThirdPartyMutation.mutateAsync(supplier.id)).rejects.toThrow(/solo lectura/);
    expect(save).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledTimes(1);
  }finally{
    updateMutations.mockRestore();
    for(const spy of spies)spy.mockRestore();
  }
});

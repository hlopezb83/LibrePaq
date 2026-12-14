import { expect, test, spyOn } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { reverseCancelledCfdiPolizas } from '../src/lib/services/cfdi-reversal.service';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { reportData } from './reportes-escenarios';
import { setGuestDemoMode } from '../src/lib/sandbox/guest-demo-mode';
import { setClientReadOnlyMode, endSupportSession } from '../src/lib/support-impersonation';
import type { Poliza } from '../src/shared/types';

const uuid='07D12BFC-2A97-4CA9-8108-9821D978302D';
const active='60B4DFC1-418C-4F34-B703-FFC5B7CB8A8E';
function journal():Poliza {
  const p=reportData().polizas[0]!;
  return {...p,id:'original',companyId:'a',concepto:'Pago '+uuid,cfdiUuid:uuid,cfdiUuids:[uuid,active],
    movements:p.movements.map(m=>({...m,cfdiUuid:uuid}))};
}
async function reverse(rows:Poliza[],target='original'){
  const created:unknown[]=[];
  const linked:unknown[]=[];
  setGuestDemoMode(false);
  setClientReadOnlyMode(false);
  endSupportSession();
  const queryClient=new QueryClient();
  const unlink=async (company:string,ids:string[],reverseId?:string)=>{
    linked.push([company,ids,reverseId]);
    return {unlinkedCount:ids.length};
  };
  const local=spyOn(localApiClient,'unlinkReversedCancelledCfdis').mockImplementation(unlink);
  const cloud=spyOn(supabaseCloudApi,'unlinkReversedCancelledCfdis').mockImplementation(unlink);
  try{
    const count=await reverseCancelledCfdiPolizas({
      companyId:'a',currentYear:2026,currentPeriod:12,isPeriodLocked:false,isReadOnlyClient:false,
      targetCfdis:[{id:'doc',uuid,polizaId:target}],queryClient,
      getPolizasFn:async()=>rows,
      createPolizaFn:async draft=>{created.push(draft);return {...journal(),id:'nueva'};},
      toast:{info(){},error(){},success(){}},
    });
    return {created,linked,count};
  }finally{
    local.mockRestore();
    cloud.mockRestore();
    queryClient.clear();
  }
}

test('El reintento asocia la reversión parcial real aunque el concepto original incluya el UUID',async()=>{
  const p=journal();
  const previous={...p,id:'parcial',concepto:'Reversión',cfdiUuid:null,cfdiUuids:[],systemJobKey:'REVERSE_PARTIAL:original:'+uuid};
  expect(await reverse([p,previous])).toEqual({created:[],linked:[['a',['doc'],'parcial']],count:0});
});

test('Un CFDI que apunta a un reverso no puede volver a invertirlo',async()=>{
  const inverse={...journal(),id:'inversa',cfdiUuids:[uuid],systemJobKey:'REVERSE:otra',reversedPolizaId:'otra'};
  expect(await reverse([inverse],inverse.id)).toEqual({created:[],linked:[],count:0});
});

test('El servicio no contabiliza filas de una empresa distinta',async()=>{
  expect(await reverse([{...journal(),companyId:'b'}])).toEqual({created:[],linked:[],count:0});
});

test('Una reversión completa con clave estable se reconoce aunque cambie su texto', async()=>{
  const origin={...journal(),cfdiUuids:[uuid]};
  const inverse={...origin,id:'inversa',systemJobKey:'REVERSE:original',concepto:'Corrección de presentación'};
  expect(await reverse([origin,inverse])).toEqual({created:[],linked:[['a',['doc'],'inversa']],count:0});
});

test('Un folio coincidente de otra póliza con clave explícita no sustituye la inversa correcta', async()=>{
  const origin={...journal(),cfdiUuids:[uuid],periodo:12};
  const inverse={...origin,id:'ajena',systemJobKey:'REVERSE:otro',concepto:'Reverso de '+origin.tipo+' #'+origin.folio+': '+origin.concepto};
  const result=await reverse([origin,inverse]);
  expect(result.count).toBe(1);
  expect(result.linked).toEqual([['a',['doc'],'nueva']]);
});

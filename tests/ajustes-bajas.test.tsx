import { accountingRulesApi } from '../src/lib/api/accounting-rules.api';
import { supabaseAccountingRules } from '../src/lib/supabase/supabase-accounting-rules';
import { useReglasContables } from '../src/views/ajustes/AccountingRulesCard';
import { useSegmentosNegocio } from '../src/views/ajustes/BusinessSegmentsCard';
import { expect, mock, spyOn, test } from 'bun:test';
import { company } from './fiscal-bancos-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { useAjustesState } from '../src/views/ajustes/useAjustesState';

for(const action of ['sin confirmación','empresa ajena','confirmada']) {
  test('Baja de empresa desde Ajustes · '+action,async ()=>{
    const remove=mock<typeof localApiClient.deleteCompany>().mockResolvedValue({deleted:action!=='sin confirmación'});
    const spies=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'deleteCompany').mockImplementation(remove));
    try {
      const state=exercise(useAjustesState,[])[0]!;
      const id=action==='empresa ajena'?'desconocida':company.id;
      const result=state.deleteCompanyMutation.mutateAsync(id);
      if(action==='confirmada') expect(await result).toEqual({deleted:true});
      else await expect(result).rejects.toThrow(action==='empresa ajena'?/empresa/i:/confirm/i);
      expect(remove.mock.calls).toEqual(action==='empresa ajena'?[]:[[company.id]]);
    } finally {spies.forEach(s=>s.mockRestore());}
  });
}

for(const deleted of [false,true]){
  test('La regla contable requiere confirmación · '+deleted,async()=>{
    const remove=mock<typeof accountingRulesApi.deleteAccountingRule>().mockResolvedValue({deleted});
    const spies=[accountingRulesApi,supabaseAccountingRules].map(api=>spyOn(api,'deleteAccountingRule').mockImplementation(remove));
    try{
      const state=exercise(()=>useReglasContables({companyId:company.id}),[])[0]!;
      const result=state.deleteMutation.mutateAsync('regla');
      if(deleted)expect(await result).toEqual({deleted});
      else await expect(result).rejects.toThrow(/confirm/i);
      expect(remove.mock.calls).toEqual([[company.id,'regla']]);
    } finally {spies.forEach(s=>s.mockRestore());}
  });
  test('El segmento requiere confirmación · '+deleted,async()=>{
    const remove=mock<typeof localApiClient.deleteBusinessSegment>().mockResolvedValue({deleted});
    const spies=[localApiClient,supabaseCloudApi].map(api=>spyOn(api,'deleteBusinessSegment').mockImplementation(remove));
    try{
      const state=exercise(()=>useSegmentosNegocio({companyId:company.id}),[])[0]!;
      const result=state.deleteMutation.mutateAsync('x');
      if(deleted)expect(await result).toEqual({deleted});
      else await expect(result).rejects.toThrow(/confirm/i);
      expect(remove.mock.calls).toEqual([['x',company.id]]);
    } finally {spies.forEach(s=>s.mockRestore());}
  });
}

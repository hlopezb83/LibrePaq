import {expect,spyOn,test} from 'bun:test';
import * as cloud from '../src/lib/supabase';
import * as localPayroll from '../src/lib/payroll-settings-storage';
import {deleteCustomInpcEntry,listCustomInpcEntries,upsertCustomInpcEntry} from '../src/lib/supabase/supabase-custom-inpc';
import {getPayrollPeriodSettings,savePayrollPeriodSettings} from '../src/lib/supabase/supabase-payroll-settings';
import {supabaseFiscalAndAssets as assets} from '../src/lib/supabase/supabase-fiscal-assets';
import {computeFixedAssetsTotals} from '../src/shared/engine/fixed-assets-totals';
import {SAMPLE_ASSET} from './fiscal-bancos-datos';
import {withLocalQueries} from './supabase-lecturas-locales';

const companyId=SAMPLE_ASSET.companyId;
const period={companyId,ejercicio:2026,periodo:10};
const settings={...period,stateCode:'jAL',isnRate:3,imssPatronal:112.379,rcv:3.444,infonavit:0};

test('La nómina conserva centavos y no toca ni siquiera la copia local en periodos cerrados',async()=>{
  const user={id:'nomina',app_metadata:{},user_metadata:{},aud:'authenticated',created_at:'2026-01-01'};
  const session=spyOn(cloud.getRequiredSupabase().auth,'getSession').mockResolvedValue({
    data:{session:{access_token:'mock',refresh_token:'mock',token_type:'bearer',user,expires_in:500}},error:null
  });
  const local=spyOn(localPayroll,'writeLocalPayrollSettings').mockImplementation(()=>{});
  const writes:unknown[]=[];
  const filters:unknown[]=[];
  let locked=true;
  try{
    await withLocalQueries((url,init)=>{
      if(url.pathname.endsWith('/period_locks'))return Response.json([{is_locked:locked}]);
      filters.push(Object.fromEntries(url.searchParams));
      if(init?.method==='GET')return Response.json([{state_code:'jal',isn_rate:3,imss_patronal:112.38,rcv:3.44,infonavit:0}]);
      writes.push(JSON.parse(String(init?.body)));
      return new Response(null,{status:201});
    },async()=>{
      await expect(savePayrollPeriodSettings(settings)).rejects.toThrow('CERRADO');
      expect(local).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
      locked=false;
      const record=await savePayrollPeriodSettings(settings);
      expect(record).toMatchObject({...period,stateCode:'JAL',imssPatronal:112.38,rcv:3.44});
      expect(writes).toMatchObject([{company_id:companyId,ejercicio:2026,periodo:10,state_code:'JAL',imss_patronal:112.38}]);
      expect(await getPayrollPeriodSettings(companyId,2026,10)).toEqual(record);
      expect(filters).toMatchObject([{on_conflict:'company_id,ejercicio,periodo'},
        {company_id:'eq.'+companyId,ejercicio:'eq.2026',periodo:'eq.10'}]);
      expect(local).toHaveBeenCalledTimes(2);
    });
  }finally{session.mockRestore();local.mockRestore();}
});

test('El INPC del mes admite decimales, valida antes de guardar y solo se elimina en la empresa elegida',async()=>{
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const input={companyId,year:2026,month:7,inpcValue:141.655};
  const requests:unknown[]=[];
  try{
    await withLocalQueries((url,init)=>{
      requests.push({method:init?.method,filters:Object.fromEntries(url.searchParams)});
      if(init?.method==='POST')return Response.json(JSON.parse(String(init.body)));
      if(init?.method==='DELETE')return new Response(null,{status:204});
      return Response.json([{company_id:companyId,year:2026,month:7,inpc_value:'141.655'}]);
    },async()=>{
      expect(await listCustomInpcEntries('')).toEqual([]);
      await expect(upsertCustomInpcEntry({...input,inpcValue:0})).rejects.toThrow(/mayor a cero/);
      expect(requests).toHaveLength(0);
      expect(await upsertCustomInpcEntry(input)).toMatchObject({...input,source:'MANUAL'});
      expect(await listCustomInpcEntries(companyId)).toMatchObject([{...input,source:'MANUAL'}]);
      await deleteCustomInpcEntry(companyId,2026,7);
      expect(requests).toMatchObject([
        {method:'POST',filters:{on_conflict:'company_id,year,month'}},
        {method:'GET',filters:{company_id:'eq.'+companyId,order:'year.desc,month.asc'}},
        {method:'DELETE',filters:{company_id:'eq.'+companyId,year:'eq.2026',month:'eq.7'}}
      ]);
    });
    await withLocalQueries(()=>Response.json({message:'Periodo cerrado'},{status:403}),async()=>{
      await expect(deleteCustomInpcEntry(companyId,2026,7)).rejects.toThrow('Periodo cerrado');
    });
  }finally{active.mockRestore();}
});

test('El alta de activo comprueba el mes de adquisición, el INPC y la depreciación remanente',async()=>{
  const refresh=spyOn(assets,'getFixedAssets').mockResolvedValue({assets:[],totals:computeFixedAssetsTotals([])});
  const input={...SAMPLE_ASSET,codigo:' af-002 ',mesesDepreciadosPrevios:0};
  const changes:unknown[]=[];
  const periods:string[]=[];
  try{
    await withLocalQueries((url,init)=>{
      if(url.pathname.endsWith('/companies'))return Response.json([{current_year:2026,current_period:10}]);
      if(url.pathname.endsWith('/period_locks')){
        const period=url.searchParams.get('periodo')??'';
        periods.push(period);
        return Response.json([{is_locked:period==='eq.1'}]);
      }
      changes.push(JSON.parse(String(init?.body)));
      return new Response(null,{status:201});
    },async()=>{
      await expect(assets.createFixedAsset(input)).rejects.toThrow('CERRADO');
      expect(periods).toEqual(['eq.10','eq.1']);
      await expect(assets.createFixedAsset({...input,inpcMedioPeriodo:0,mesesDepreciadosPrevios:1})).rejects.toThrow('INPC');
      expect(changes).toHaveLength(0);
      await assets.createFixedAsset({...input,mesesDepreciadosPrevios:40});
      expect(changes).toMatchObject([{company_id:companyId,codigo:'AF-002',meses_depreciados_previos:40,
        estatus:'TOTALMENTE_DEPRECIADO',monto_original_inversion:SAMPLE_ASSET.montoOriginalInversion}]);
      expect(refresh).toHaveBeenCalledWith(companyId);
    });
  }finally{refresh.mockRestore();}
});

import { getCallerContext } from '../supabase/functions/workspace-invites/helpers';
import { expect, test } from 'bun:test';
import { thirdPartyRecord } from '../src/shared/backup-accounting';
import { thirdPartyPercentage } from '../src/shared/third-party-percentage';
import { mapSupabaseThirdParty } from '../src/lib/supabase/supabase-assets-mappers';
import { enrichBackupSupabaseThirdParty } from '../src/lib/supabase/supabase-backup-enrichment';
import { authenticateAdminRequest, authenticateActiveUser } from '../supabase/functions/_shared/admin-edge-auth';
import { withLocalQueries } from './supabase-lecturas-locales';
import { statusReader } from '../src/lib/supabase/supabase-fiel-status';

test('Los siete códigos de operación de la tabla sobreviven a la exportación y validación del respaldo', () => {
  for (const op of ['02','03','06','07','08','85','87']) {
    const raw = { id:'tp', company_id:'co',rfc:'AAA010101AAA',nombre:'Ejemplo',tipo_operacion_diot:op,
      tipo_tercero_diot:'04',deductible_pct:'37.625',region_fronteriza:'SUR',art5_iva_classification:'MIXTO' };
    const backup = enrichBackupSupabaseThirdParty(mapSupabaseThirdParty(raw),raw);
    const restored = thirdPartyRecord.parse(backup);
    expect(restored).toMatchObject({tipoOperacionDiot:op,deductiblePct:37.625,regionFronteriza:'SUR',art5IvaClassification:'MIXTO'});
    expect(thirdPartyRecord.safeParse({...backup,tipoOperacionDiot:'99'}).success).toBe(false);
    expect(thirdPartyRecord.safeParse({...backup,deductiblePct:101}).success).toBe(false);
  }
});

test('Se distingue una deducción de cero de un campo opcional omitido', () => {
  expect(thirdPartyPercentage(0)).toBe(0);
  expect(thirdPartyPercentage(undefined)).toBe(100);
  expect(thirdPartyPercentage(37.625)).toBe(37.625);
  for (const v of [null,' ',false,NaN,Infinity,100.001,-0.1,'otro']) {
    expect(() => thirdPartyPercentage(v)).toThrow();
  }
});

test('Sin perfil activo y verificable, las funciones Edge detienen la solicitud antes de resolver privilegios', async () => {
  const req = new Request('http://127.0.0.1/',{headers:{Authorization:'Bearer prueba'}});
  for (const [status,failed,expected] of [['SUSPENDIDO',false,403],[null,false,403],['OTRO',false,403],
    ['ACTIVO',true,503]] as const) {
    const client = {
      auth:{ getUser:async()=>({data:{user:{id:'actor',email:'qa@example.test',app_metadata:{role:'superadmin'}}}}) },
      from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({
        data:status?{status,is_superadmin:true}:null,error:failed?{message:'Interno'}:null
      })})})})
    } as unknown as Parameters<typeof authenticateActiveUser>[1];
    const actor = {id:'actor', user_metadata:{}, aud:'authenticated', created_at:'2026-01-01', email:'qa@example.test', app_metadata:{role:'superadmin'}};
    expect(await getCallerContext(client,actor)).toEqual({rejected:expected});
    for (const fn of [authenticateActiveUser,authenticateAdminRequest]) {
      const result = await fn(req,client);
      expect(result).toMatchObject({ok:false,status:expected});
      expect(JSON.stringify(result)).not.toContain('Interno');
    }
  }
});

test('Una consulta posterior de e.firma sin acceso o con error no devuelve el estado anterior', async () => {
  let call=0;
  await withLocalQueries(()=> {
    call++;
    if (call===1 || call===3) return Response.json([{company_id:'qa-cert',rfc_titular:'AAA010101AAA',
      cer_base64:'EJEMPLO',valid_to:'2027-12-01',has_private_key:true}]);
    return call===2 ? Response.json([]) : Response.json({message:'Sin acceso'}, {status:403});
  }, async () => {
    for (let n=0; n<2; n++) {
      expect((await statusReader.getFielStatus('qa-cert')).hasCredentials).toBe(true);
      expect(await statusReader.getFielStatus('qa-cert')).toMatchObject({hasCredentials:false,rfcTitular:null,certificateBase64:null});
    }
  });
});

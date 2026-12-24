import { expect, spyOn, test } from 'bun:test';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import { canReadExerciseReports } from '../src/lib/rebuild-year';
import { loadExerciseReport } from '../src/lib/rebuild-reports';
import { nextAccess } from '../src/lib/rebuild-next';
import { hasWorkspaceAccess } from '../src/lib/rebuild-workspace';
import { withLocalQueries } from './supabase-lecturas-locales';

test('La nube pide acceso por empresa y ejercicio sin activar la bandera del laboratorio',async()=>{
  const online=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const mock=spyOn(cloud,'isCiMockSupabaseMode').mockReturnValue(false);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  const seen:string[]=[];
  try {
    expect(canReadExerciseReports()).toBe(true);
    await withLocalQueries((url,init)=>{
      const {p_company,p_year,p_action}=JSON.parse(String(init?.body));
      const name=url.pathname.split('/').at(-1);
      seen.push([name,p_company,p_year,p_action].join('/'));
      if(name==='exercise_ledger' && p_company==='vecina') return Response.json(null);
      if(name==='rebuild_exercise' && p_company==='piloto' && p_year===2026) {
        return Response.json({company:p_company,year:p_year,permission:'read'});
      }
      return Response.json({code:'42501',message:'sin autorización'},{status:403});
    },async()=>{
      expect(await hasWorkspaceAccess('piloto',2026)).toBe(true);
      expect(await hasWorkspaceAccess('piloto',2027)).toBe(false);
      expect(await hasWorkspaceAccess('vecina',2026)).toBe(false);
      expect(await nextAccess('vecina',2027)).toBeNull();
      expect(await loadExerciseReport('vecina',2026,10)).toBeNull();
      await expect(loadExerciseReport('piloto',2026,10)).rejects.toThrow('permiso');
      expect(seen).toEqual(['rebuild_exercise/piloto/2026/access','rebuild_exercise/piloto/2027/access',
        'rebuild_exercise/vecina/2026/access','exercise_next/vecina/2027/access',
        'exercise_ledger/vecina/2026/','exercise_ledger/piloto/2026/']);
    });
    guest.mockReturnValue(true);
    expect(canReadExerciseReports()).toBe(false);
    guest.mockReturnValue(false);
    mock.mockReturnValue(true);
    expect(canReadExerciseReports()).toBe(false);
    mock.mockReturnValue(false);
    online.mockReturnValue(false);
    expect(canReadExerciseReports()).toBe(false);
  } finally { guest.mockRestore(); mock.mockRestore(); online.mockRestore(); }
});

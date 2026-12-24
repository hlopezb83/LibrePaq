import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import type { RebuildWorkspace } from '../src/lib/rebuild-workspace';
import { confirmYear, loadYear, stepsFor, verifyYear, type YearPreview } from '../src/lib/rebuild-year';
import { ControlAnual } from '../src/views/reconstruccion/VersionEjercicio';
import { withLocalQueries } from './supabase-lecturas-locales';

const uuid=()=>crypto.randomUUID();
const scope={company:'laboratorio',year:2026};
const doc={id:uuid(),month:202612,name:'Informe.pdf',label:'Diciembre',digest:'sha256:'+'1'.repeat(64),kind:'support'};
function sample() {
  const snapshotId=uuid(),draftId=uuid(),run=uuid();
  const w:RebuildWorkspace={
    ...scope,blocked:false,permission:'prepare',yearEnabled:true,generation:0,activeBook:snapshotId,frozen:false,
    documents:[doc],links:[],statements:[],banks:[],
    model:{...scope,permission:'prepare',run,revision:42,simulation:true,sourceChanged:false,
      sourceDigest:'0'.repeat(64),request:null,receiptRevision:null,capturedAt:'2026-12-31T23:00:00Z',
      books:{snapshot:{id:snapshotId,journals:13,accounts:[]},draft:{id:draftId,journals:13,accounts:[]}},
      cash:{lines:[],movements:[],groups:[],openings:[]}}
  };
  const periods=Array.from({length:13},(_,i)=>({period:i+1,journals:1,lines:2,debit:'10.20',credit:'10.20'}));
  const x:YearPreview={
    ...scope,simulation:true,run,revision:42,generation:0,active:snapshotId,snapshotId,draftId,target:draftId,
    stage:'draft',owner:false,enabled:true,document:null,packet:null,digest:'a'.repeat(64),history:[],
    snapshot:periods,draft:periods,alerts:[],nextJournals:0
  };
  return {w,x};
}

test('El informe anual identifica ambos libros, al titular y los 13 periodos',()=>{
  const {w,x}=sample();
  expect(verifyYear(w,x)).toEqual(x);
  const html=renderToStaticMarkup(<ControlAnual report={x} />);
  for(const label of ['Enero','Diciembre','Ajustes','Cambio propuesto de A a B']) expect(html).toContain(label);
  for(const delta of [{company:'otra'},{year:2027},{run:uuid()},{revision:43},{generation:1},{active:x.target},
    {target:x.active},{draftId:uuid()},{snapshotId:uuid()},{digest:'incorrecta'},{stage:'reviewed'},
    {snapshot:x.snapshot.slice(0,12)},{draft:x.draft.toReversed()},{document:uuid()},{simulation:false},
    {draft:x.draft.map(p=>({...p,journals:0}))}]) expect(()=>verifyYear(w,{...x,...delta})).toThrow();
  expect(()=>verifyYear({...w,yearEnabled:undefined},x)).toThrow();
});

test('El auxiliar prepara, otro contador revisa y solo el titular confirma',()=>{
  const {w,x}=sample();
  expect(stepsFor(w,x)).toEqual(['seal']);
  expect(stepsFor(w,{...x,owner:true})).toEqual([]);
  expect(stepsFor({...w,blocked:true},x)).toEqual([]);
  const sealed:YearPreview={...x,packet:uuid(),document:doc.id,stage:'sealed'};
  const reviewer:RebuildWorkspace={...w,permission:'review'};
  expect(stepsFor(w,sealed)).toEqual([]);
  expect(stepsFor(reviewer,sealed)).toEqual(['review','reject']);
  expect(stepsFor(reviewer,{...sealed,owner:true})).toEqual(['reject']);
  const ready:YearPreview={...sealed,stage:'reviewed',owner:true};
  expect(stepsFor(reviewer,ready)).toEqual(['activate','reject']);
  expect(stepsFor({...reviewer,permission:'read'},ready)).toEqual([]);
  expect(stepsFor(reviewer,{...ready,alerts:['Falta diciembre']})).toEqual(['reject']);
  expect(stepsFor(reviewer,{...ready,enabled:false})).toEqual([]);
});

test('La confirmación vincula soporte, huella y solicitud al acuse del servidor',async()=>{
  const {w,x}=sample();
  const request=uuid(), reason='Revisé los auxiliares y el ajuste de diciembre.';
  const choice={step:'seal' as const,request,document:doc.id,reason};
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  let calls=0,delta:Record<string,unknown>={};
  try {
    await withLocalQueries((url,init)=>{
      calls++;
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_version');
      const body=JSON.parse(String(init?.body));
      expect(body.p_company).toBe(w.company);
      expect(body.p_year).toBe(2026);
      if(body.p_action==='preview') return Response.json(x);
      expect(body.p_action).toBe('seal');
      expect(body.p_data).toEqual({request,reason,document:doc.id,digest:x.digest,run:x.run,revision:42,
        generation:0,target:x.target});
      return Response.json({...x,step:'seal',request,packet:request,...delta});
    },async()=>{
      expect(await loadYear(w)).toEqual(x);
      for(const d of [{month:202611},{kind:'receipt'},{id:uuid()}]) {
        await expect(confirmYear({...w,documents:[{...doc,...d}]},x,choice)).rejects.toThrow();
      }
      await expect(confirmYear(w,x,{...choice,reason:'OK'})).rejects.toThrow();
      expect(calls).toBe(1);
      expect((await confirmYear(w,x,choice)).packet).toBe(request);
      for(delta of [{step:'review'},{packet:uuid()},{request:uuid()},{active:x.target},{generation:1},
        {digest:'b'.repeat(64)},{year:2025}]) await expect(confirmYear(w,x,choice)).rejects.toThrow();
    });
  } finally {active.mockRestore();guest.mockRestore();}
});

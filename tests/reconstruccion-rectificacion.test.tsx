import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import { readRectifications, rectify, type Rectification, type RectificationReport } from '../src/lib/rebuild-rectify';
import type { RebuildWorkspace } from '../src/lib/rebuild-workspace';
import { ListaRectificaciones, RectificarEjercicio } from '../src/views/reconstruccion/RectificarEjercicio';
import { withLocalQueries } from './supabase-lecturas-locales';

const uuid=()=>crypto.randomUUID();
const scope={company:'lab',year:2026};
const run=uuid(), book=()=>({id:uuid(),accounts:[],journals:0});
const timestamp='2026-10-12T13:00:00Z';
function sample(permission:RebuildWorkspace['permission']='prepare'):RebuildWorkspace {
  return {
    ...scope,permission,blocked:true,documents:[],links:[],banks:[],statements:[],
    model:{...scope,permission,simulation:true,run,revision:8,sourceChanged:true,sourceDigest:'a'.repeat(64),
      capturedAt:timestamp,request:null,receiptRevision:null,books:{draft:book(),snapshot:book()}}
  };
}
const support:Rectification={kind:'support',target:uuid(),replacement:uuid(),signature:'a'.repeat(64),
  oldDigest:'sha256:'+'b'.repeat(64),newDigest:'sha256:'+'c'.repeat(64),
  before:'Inicial.pdf',after:'Segundo.pdf',revisions:[1,2,3]};
const line={id:uuid(),line:uuid(),version:2,date:'2026-10-02',amount:'-10.25',nextDate:'2026-10-03',
  nextAmount:'-10.50',reference:'TEST',nextReference:'TEST',page:1,nextPage:2};
const statement:Rectification={kind:'statement',target:uuid(),signature:'d'.repeat(64),support:'sha256:'+'e'.repeat(64),
  version:3,currency:'USD',account:'102-01-001 · BASE',reserved:false,
  lines:[line,{...line,line:uuid(),id:uuid(),nextAmount:null,nextDate:null,nextPage:null,nextReference:null}]};
const proposal=uuid();
const item:RectificationReport['history'][number]={proposal,decision:null,preparedBy:uuid(),preparedAt:timestamp,
  reviewedAt:null,reviewedBy:null,status:'pending',canApprove:false,details:support,reason:'Revisión de versiones',reviewReason:null};
const report:RectificationReport={...scope,run,permission:'prepare',revision:8,request:null,receiptRevision:null,
  sourceChanged:false,options:[support,statement],history:[]};
const render=(r:RectificationReport,blocked=true)=>renderToStaticMarkup(
  <ListaRectificaciones report={r} blocked={blocked} select={()=>{throw Error('Render sin escritura');}}/>);

test('El auxiliar identifica los reemplazos, versiones y retiros antes de confirmar',()=>{
  const html=render(report);
  for(const text of ['Inicial.pdf','Segundo.pdf','1, 2, 3','-10.25 USD','-10.50 USD','Retirar del borrador'])
    expect(html).toContain(text);
  expect(html.match(/Proponer rectificación/g)).toHaveLength(2);
  expect(render({...report,options:[{...statement,reserved:true}]})).not.toContain('Proponer rectificación');
  expect(render({...report,sourceChanged:true})).not.toContain('Proponer rectificación');
  expect(render({...report,permission:'read'})).not.toContain('Proponer rectificación');
  expect(render(report,false)).not.toContain('Proponer rectificación');
  expect(render({...report,history:[item]}).match(/Proponer rectificación/g)).toHaveLength(1);
  const inert=renderToStaticMarkup(<RectificarEjercicio workspace={sample()} busy={false} refresh={async()=>{}}/>);
  expect(inert).toContain('Revisar rectificaciones');
  expect(inert).not.toContain('Inicial.pdf');
  expect(renderToStaticMarkup(<RectificarEjercicio workspace={{...sample(),model:null}} busy={false} refresh={async()=>{}}/>)).toBe('');
});

test('El contador solo aprueba una revisión vigente. Una propuesta obsoleta se devuelve',()=>{
  const current={...report,permission:'review' as const,history:[{...item,canApprove:true}]};
  expect(render(current)).toContain('Aprobar rectificación');
  expect(render(current)).not.toContain('Proponer rectificación');
  expect(render({...current,history:[item]})).toContain('Devolver propuesta');
  expect(render({...current,history:[item]})).not.toContain('Aprobar rectificación');
  expect(render({...current,permission:'read'})).not.toContain('Devolver propuesta');
  expect(render({...current,permission:'read'})).not.toContain('Aprobar rectificación');
});

test('Una respuesta ajena, obsoleta o sin acuse coincidente no sustituye al ejercicio activo',()=>{
  const w=sample();
  expect(readRectifications(report,w)).toEqual(report);
  for(const invalid of [{run:uuid()},{company:'otra'},{year:2027},{revision:9},{permission:'review'},
    {history:[{...item,reviewedBy:item.preparedBy}]},{history:[{...item,canApprove:true}]},
    {options:[{...statement,lines:[{...line,amount:1}]}]}])
    expect(()=>readRectifications({...report,...invalid},w)).toThrow('Actualiza');
  const cmd={action:'prepare' as const,id:support.signature,request:proposal,reason:item.reason};
  const result={...report,request:proposal,revision:9,receiptRevision:9,history:[item]};
  expect(readRectifications(result,w,cmd).request).toBe(proposal);
  for(const invalid of [{request:uuid()},{receiptRevision:10},{revision:8},{history:[]}])
    expect(()=>readRectifications({...result,...invalid},w,cmd)).toThrow('Actualiza');
  const decision=uuid();
  const approved={...item,reviewedBy:uuid(),reviewedAt:timestamp,reviewReason:item.reason,decision,status:'approved' as const};
  const review={...result,permission:'review',request:decision,history:[approved]};
  const reviewCmd={action:'approve' as const,id:proposal,request:decision,reason:item.reason};
  expect(readRectifications(review,sample('review'),reviewCmd).request).toBe(decision);
  expect(()=>readRectifications(review,sample('review'),{...reviewCmd,action:'reject'})).toThrow('Actualiza');
});

test('La RPC usa la firma de la propuesta sin reenviar importes y evita escrituras fuera del perfil',async()=>{
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  const calls:unknown[]=[];
  const cmd={action:'prepare' as const,id:support.signature,request:proposal,reason:item.reason};
  const args={p_company:scope.company,p_year:scope.year};
  try {
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/rectify_exercise');
      const body=JSON.parse(String(init?.body));
      calls.push(body);
      if (calls.length>2) return Response.json({code:'40001',message:'dato reservado'},{status:409});
      return Response.json(body.p_action==='list'?report:{...report,revision:9,request:proposal,receiptRevision:9,history:[item]});
    },async()=>{
      const w=sample();
      expect(await rectify(w)).toEqual(report);
      expect((await rectify(w,cmd)).request).toBe(proposal);
      await expect(rectify(sample('read'),cmd)).rejects.toThrow('Actualiza');
      await expect(rectify(sample('review'),cmd)).rejects.toThrow('Actualiza');
      await expect(rectify({...w,blocked:false},cmd)).rejects.toThrow('Actualiza');
      await expect(rectify({...w,frozen:true},cmd)).rejects.toThrow('Actualiza');
      await expect(rectify(w,{...cmd,reason:'x'})).rejects.toThrow('motivo');
      expect(calls).toEqual([{...args,p_action:'list',p_data:{run,revision:8}},
        {...args,p_action:'prepare',p_data:{run,revision:8,reason:item.reason,signature:support.signature,request:proposal}}]);
      await expect(rectify(w,cmd)).rejects.toThrow('Cambió el corte');
      guest.mockReturnValue(true);
      await expect(rectify(w)).rejects.toThrow('Actualiza');
      expect(calls.length).toBe(3);
    });
  } finally {active.mockRestore();guest.mockRestore();}
});

import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import { confirmUnapply,listUnapply,readUnapply,type UnapplyAction,type UnapplyPlan,type UnapplyReport } from '../src/lib/rebuild-unapply';
import type { RebuildWorkspace } from '../src/lib/rebuild-workspace';
import { ListaReversiones } from '../src/views/reconstruccion/DesaplicarEjercicio';
import { RectificarEjercicio } from '../src/views/reconstruccion/RectificarEjercicio';
import { withLocalQueries } from './supabase-lecturas-locales';

const uuid=()=>crypto.randomUUID();
const scope={company:'test',year:2026,run:uuid(),revision:14};
const time='2026-12-09T13:00:00Z';
const book=()=>({id:uuid(),accounts:[],journals:0});
const evidence='sha256:'+'f'.repeat(64);
function sample(permission:RebuildWorkspace['permission']='prepare'):RebuildWorkspace {
  return {
    permission,company:scope.company,year:scope.year,blocked:true,banks:[],statements:[],links:[],
    documents:[{id:uuid(),kind:'support',month:202601,label:'Enero',name:'Soporte.pdf',digest:evidence}],
    model:{...scope,permission,simulation:true,sourceChanged:true,sourceDigest:'b'.repeat(64),
      capturedAt:time,request:null,receiptRevision:null,books:{draft:book(),snapshot:book()}}
  };
}
const line=uuid(), date='2026-10-03';
const details:UnapplyPlan={
  account:'102-01-001 · Banco',statement:uuid(),version:3,currency:'USD',support:'sha256:'+'a'.repeat(64),signature:'c'.repeat(64),
  changes:[{line,version:2,date,amount:'-20.00',reference:'Folio inicial',nextDate:date,nextAmount:'-19.99'}],
  parts:[{line,date,amount:'-20.00',status:'approved',proposal:uuid(),journal:'DIARIO-3',movement:'M1',currency:'USD',
    rate:'18.00000000',nominal:'20.00',mxn:'360.00'}],
  transit:[{line:uuid(),date,amount:'30.00',proposal:uuid(),status:'pending',transit:'T2'}],journals:['DIARIO-3']
};
const report:UnapplyReport={...scope,permission:'prepare',options:[details],history:[],stop:null};
const reason='Comprobé los saldos del PDF';
const pending:UnapplyReport['history'][number]={
  details,reason,evidence,preparedAt:time,preparedBy:uuid(),proposal:uuid(),status:'pending',canApprove:true,
  reviewedBy:null,reviewedAt:null,reviewReason:null,decision:null
};
const review:UnapplyReport={...report,permission:'review',history:[pending]};
const render=(q:UnapplyReport,blocked=true)=>renderToStaticMarkup(
  <ListaReversiones report={q} blocked={blocked} choose={()=>{throw Error('Render sin escrituras');}}/>);

test('La simulación muestra el impacto completo en B antes de solicitar la reversión',()=>{
  const html=render(report);
  for (const label of ['Folio inicial','-20.00 USD','-19.99 USD','360.00 MXN','Reserva · Tránsito T2',
    'Pólizas completas a retirar del borrador B · DIARIO-3','Proponer reversión']) expect(html).toContain(label);
  expect(render({...report,permission:'read'})).not.toContain('Proponer reversión');
  expect(render(report,false)).not.toContain('Proponer reversión');
  expect(render({...report,history:[{...pending,canApprove:false}]})).not.toContain('Proponer reversión');
  const panel=(w:RebuildWorkspace)=>renderToStaticMarkup(<RectificarEjercicio workspace={w} busy={false} refresh={async()=>{}}/>);
  expect(panel(sample())).toContain('Revisar reservas y aplicaciones');
  expect(panel({...sample(),blocked:false})).not.toContain('Revisar reservas y aplicaciones');
  expect(panel({...sample(),frozen:true})).toBe('');
});

test('Una lectura obsoleta solo admite devolución. Un libro sellado no permite operaciones',()=>{
  expect(render(review)).toContain('Aprobar reversión');
  expect(render(review)).toContain('Devolver reversión');
  const stale:UnapplyReport={...review,history:[{...pending,canApprove:false}],options:[]};
  expect(render(stale)).not.toContain('Aprobar reversión');
  expect(render(stale)).toContain('Devolver reversión');
  expect(render({...stale,stop:'sealed'})).not.toContain('Devolver reversión');
  expect(render({...stale,stop:'evidence'})).toContain('soportes del expediente');
});

test('La bitácora exige el mismo corte, dos personas y datos monetarios exactos',()=>{
  expect(readUnapply(review,sample('review'))).toEqual(review);
  for(const changed of [{company:'otra'},{year:2025},{revision:16},{run:uuid()},{permission:'read'},{options:[]},{stop:'sealed'},
    {history:[{...pending,reviewedBy:pending.preparedBy,decision:uuid(),reviewReason:reason,reviewedAt:time,status:'approved',canApprove:false}]},
    {options:[{...details,journals:['extra']}]},{options:[{...details,changes:[{...details.changes[0],amount:-20}]}]}])
    expect(()=>readUnapply({...review,...changed},sample('review'))).toThrow('Actualiza');
});

test('Solo se envían la firma, el soporte y el motivo. Se rechazan acuses ajenos y cambios de perfil',async()=>{
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  const calls:unknown[]=[];
  const args={p_company:scope.company,p_year:scope.year};
  const cut={run:scope.run,revision:scope.revision};
  const proposal=pending.proposal;
  const cmd:UnapplyAction={action:'prepare',request:proposal,reason,evidence,signature:details.signature};
  const decision:UnapplyAction={action:'approve',request:uuid(),proposal,reason,evidence,signature:details.signature};
  try {
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/unapply_exercise');
      const req=JSON.parse(String(init?.body));
      calls.push(req);
      if (req.p_action==='list') return Response.json(report);
      const output={...scope,revision:15,permission:req.p_action==='prepare'?'prepare':'review',action:req.p_action,
        proposal,request:req.p_data.request,evidence,signature:details.signature};
      return Response.json(calls.length>4?{...output,signature:'9'.repeat(64)}:output);
    },async()=>{
      const w=sample(),other=sample('review');
      expect(await listUnapply(w)).toEqual(report);
      const input={...cmd,amount:'999.00'};
      expect(await confirmUnapply(w,input)).toEqual(await confirmUnapply(w,input));
      expect((await confirmUnapply(other,decision)).request).toBe(decision.request);
      const sent={...args,p_action:'prepare',p_data:{...cut,request:proposal,evidence,reason,signature:details.signature}};
      expect(calls).toEqual([{...args,p_action:'list',p_data:cut},sent,sent,
        {...args,p_action:'approve',p_data:{...cut,request:decision.request,proposal,reason,signature:details.signature}}]);
      await expect(confirmUnapply(other,decision)).rejects.toThrow('Actualiza');
      await expect(confirmUnapply(w,decision)).rejects.toThrow('Actualiza');
      await expect(confirmUnapply(other,cmd)).rejects.toThrow('Actualiza');
      await expect(confirmUnapply(sample('read'),cmd)).rejects.toThrow('Actualiza');
      await expect(confirmUnapply({...w,frozen:true},cmd)).rejects.toThrow('Actualiza');
      await expect(confirmUnapply({...w,documents:[]},cmd)).rejects.toThrow('Actualiza');
      await expect(confirmUnapply({...w,blocked:false},cmd)).rejects.toThrow('Actualiza');
      await expect(confirmUnapply(w,{...cmd,reason:'ok'})).rejects.toThrow('motivo');
      guest.mockReturnValue(true);
      await expect(listUnapply(w)).rejects.toThrow('Actualiza');
      expect(calls).toHaveLength(5);
    });
  } finally {active.mockRestore();guest.mockRestore();}
});

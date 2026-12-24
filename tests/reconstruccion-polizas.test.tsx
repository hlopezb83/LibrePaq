import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import { confirmJournals, journalTotal, previewJournals, readJournals, type JournalPreview } from '../src/lib/rebuild-journals';
import type { RebuildWorkspace } from '../src/lib/rebuild-workspace';
import { PolizasNoBancarias, SeleccionPolizas } from '../src/views/reconstruccion/PolizasNoBancarias';
import { withLocalQueries } from './supabase-lecturas-locales';

const uuid=()=>crypto.randomUUID();
const book=()=>({id:uuid(),accounts:[],journals:0});
const scope={company:'lab',year:2026,run:uuid(),revision:39,permission:'prepare' as const};
const support={id:uuid(),month:202612,kind:'support',label:'Dictamen anual',name:'Ajustes.pdf',digest:'sha256:'+'b'.repeat(64)} as const;
const workspace:RebuildWorkspace={
  company:scope.company,year:scope.year,permission:scope.permission,blocked:false,banks:[],statements:[],links:[],
  documents:[support,{...support,id:uuid(),month:202512,label:'Año previo',digest:'sha256:'+'f'.repeat(64)}],
  model:{...scope,simulation:true,sourceChanged:false,sourceDigest:'a'.repeat(64),
    capturedAt:'2026-12-31T13:00:00Z',request:null,receiptRevision:null,books:{draft:book(),snapshot:book()}}
};
const adjustment={id:'aj-13',kind:'DIARIO',folio:'77',period:13,date:'2026-12-31',lines:2,debit:'2.72',credit:'2.72'};
const report:JournalPreview={...scope,blocked:false,items:[
  {...adjustment,id:'aj-12',period:12,folio:'76',debit:'1.39',credit:'1.39'},adjustment
]};
const selection={journals:['aj-13'],request:uuid(),evidence:support.digest};
const receipt={...scope,...selection,firstRevision:40,revision:40};

test('El preparador distingue los ajustes de diciembre y confirma manualmente con un documento del ejercicio',()=>{
  const render=(w:RebuildWorkspace,q=report)=>renderToStaticMarkup(
    <SeleccionPolizas workspace={w} report={q} submit={()=>{throw Error('Vista previa sin escritura');}}/>);
  const html=render(workspace);
  for (const value of ['P12','P13 · Ajustes','DIARIO · 77','2026-12-31','Cargos 4.11 MXN','Abonos 4.11 MXN',
    'Dictamen anual','Revisar selección · 0']) expect(html).toContain(value);
  expect(html).not.toContain('Año previo');
  expect(html).not.toContain('Confirmar pólizas en B');
  expect(html).not.toContain('checked=""');
  for (const permission of ['read','review'] as const) expect(render({...workspace,permission})).not.toContain('checkbox');
  expect(render(workspace,{...report,blocked:true})).not.toContain('checkbox');
  expect(render({...workspace,blocked:true})).not.toContain('checkbox');
  const link={revision:39,operation:'propose',documentId:support.id,valid:true,request:selection.request};
  expect(renderToStaticMarkup(<PolizasNoBancarias workspace={{...workspace,links:[link]}} busy={false}
    refresh={async()=>{}}/>)).toContain('Última propuesta de póliza registrada en B · Revisión 39');
  expect(renderToStaticMarkup(<PolizasNoBancarias workspace={{...workspace,frozen:true}} busy={false}
    refresh={async()=>{}}/>)).toBe('');
});

test('La vista previa exige partidas cuadradas, importes exactos, periodo válido y el corte vigente',()=>{
  expect(readJournals(report,workspace)).toEqual(report);
  expect(journalTotal([{...adjustment,debit:'900719925474099.11'},adjustment])).toBe('900,719,925,474,101.83');
  for (const invalid of [{run:uuid()},{year:2025},{company:'ajena'},{revision:38},{permission:'review'},{items:[adjustment,adjustment]}])
    expect(()=>readJournals({...report,...invalid},workspace)).toThrow('Actualiza');
  for (const invalid of [{period:14},{lines:1},{date:'2025-12-31'},{credit:'2.71'},{debit:2.72},{credit:'0.00',debit:'0.00'}])
    expect(()=>readJournals({...report,items:[{...adjustment,...invalid}]},workspace)).toThrow('Actualiza');
});

test('Solo viajan la selección y el soporte. El reintento repite el mismo identificador y verifica el acuse',async()=>{
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  const calls:unknown[]=[];
  const args={p_company:scope.company,p_year:scope.year};
  const cut={run:scope.run,revision:scope.revision};
  const cmd={...args,p_action:'confirm',p_data:{...cut,...selection}};
  try {
    await withLocalQueries((url,init)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_journals');
      const body=JSON.parse(String(init?.body));
      calls.push(body);
      if (calls.length>3) return Response.json({...receipt,journals:['aj-12']});
      return Response.json(body.p_action==='preview'?report:receipt);
    },async()=>{
      expect(await previewJournals(workspace)).toEqual(report);
      const input={...selection,credit:'100.00'};
      expect(await confirmJournals(workspace,report,input)).toEqual(receipt);
      expect(await confirmJournals(workspace,report,input)).toEqual(receipt);
      expect(calls).toEqual([{...args,p_action:'preview',p_data:cut},cmd,cmd]);
      await expect(confirmJournals(workspace,report,input)).rejects.toThrow('Actualiza');
      for(const invalid of [{journals:[]},{journals:['aj-13','aj-13']},{journals:['banco']},{evidence:'sha256:'+'f'.repeat(64)}])
        await expect(confirmJournals(workspace,report,{...selection,...invalid})).rejects.toThrow('Actualiza');
      await expect(confirmJournals({...workspace,frozen:true},report,input)).rejects.toThrow('Actualiza');
      await expect(confirmJournals(workspace,{...report,blocked:true},input)).rejects.toThrow('Actualiza');
      guest.mockReturnValue(true);
      await expect(previewJournals(workspace)).rejects.toThrow('Actualiza');
      expect(calls.length).toBe(4);
    });
  } finally {active.mockRestore();guest.mockRestore();}
});

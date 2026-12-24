import type { Pantalla } from './piloto-dom';
import type { RebuildWorkspace } from '../src/lib/rebuild-workspace';

export const id = () => crypto.randomUUID();
export const reason = 'Revisé la referencia y el soporte de esta operación.';
export const proof = {
  id:id(), month:202612, kind:'support' as const, label:'Informe de diciembre', name:'Informe',
  digest:'sha256:'+'a'.repeat(64)
};
export const account=id(), bankId=id(), opening=id(), line=id();
export const scope={company:'empresa-local',year:2026};
export function workspace(permission:RebuildWorkspace['permission']='prepare'):RebuildWorkspace {
  const bank={code:'102-01-001',name:'Cuenta de prueba',currency:'MXN',id:account,bankId,parent:null,
    postable:true,isBank:true,months:[],opening:'12.00'};
  return {
    ...scope,permission,documents:[proof],banks:[{bankId:id(),bank:'Banco local',last4:'9999',currency:'USD'}],
    statements:[],blocked:false,links:[{revision:1,operation:'bank',documentId:proof.id,valid:true,request:id()}],
    model:{...scope,permission,revision:1,receiptRevision:1,request:id(),run:id(),simulation:true,
      sourceChanged:false,sourceDigest:'b'.repeat(64),capturedAt:'2026-01-01T12:00:00Z',
      books:{snapshot:{id:id(),journals:0,accounts:[]},draft:{id:id(),journals:0,accounts:[bank]}},
      cash:{
        openings:[{proposal:opening,status:'approved',accountId:account,date:'2026-01-01',currency:'MXN',
          nominal:'12.00',bankBalance:'10.00',mxn:'12.00',rate:'1',
          transit:[{id:'REF',amount:'2.00',evidence:proof.digest}]}],
        lines:[{id:line,accountId:account,date:'2026-02-01',currency:'MXN',sourceKey:'ENTRADA',
          amount:'2.00',reserved:'0',remaining:'2.00',applied:'0'}],
        movements:[{id:'ORIG',journal:'AS-21',direction:'in',posted:false,
          amount:'2.00',reserved:'0',remaining:'2.00',applied:'0'}],
        groups:[],clearances:[]
      }}
  };
}
export function driver(p:Pantalla) {
  const find=(selector:string)=>{
    const el=p.root.querySelector<HTMLElement>(selector);
    if(!el) throw Error('Falta '+selector+' en '+p.root.textContent?.slice(-380));
    return el;
  };
  const button=(text:string)=>{
    const el=Array.from(p.root.querySelectorAll('button')).find(b=>b.textContent?.trim()===text);
    if(!el) throw Error('Falta el botón '+text+' en '+p.root.textContent?.slice(-380));
    return el;
  };
  const fill=async(fields:Record<string,string>)=>{
    for(const [key,value] of Object.entries(fields)) await p.cambiar(find('[name="'+key+'"]'),value);
  };
  return {find,button,fill,press:(text:string)=>p.click(button(text)),text:()=>p.root.textContent??'',
    ready:(text:string)=>p.esperar(()=>!!p.root.textContent?.includes(text))};
}

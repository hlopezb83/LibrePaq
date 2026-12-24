import { spyOn } from 'bun:test';
import type { Pantalla } from './piloto-dom';
import type { NextDiary } from '../src/lib/rebuild-next';
import type { RebuildWorkspace } from '../src/lib/rebuild-workspace';
import type { PostingList } from '../src/lib/rebuild-posting';
import * as auth from '../src/context/AuthContext';
import * as companies from '../src/context/CompanyContext';
import * as pilot from '../src/lib/rebuild-year';

export const id=()=>crypto.randomUUID(), reason='Verifiqué los importes contra el original de diciembre';
export const date='2027-12-10', digest='b'.repeat(64), sha='sha256:'+digest;
export const company='pruebas', owner=id(), props={companyId:company,year:2027,period:12};
export function screen(p:Pantalla) {
  const field=(name:string)=> {
    const el=p.root.querySelector<HTMLInputElement>('[name="'+name+'"]');
    if(!el) throw Error('Falta '+name+' en '+p.root.textContent?.slice(-350));
    return el;
  };
  const button=(label:string)=>{
    const el=Array.from(p.root.querySelectorAll('button')).find(b=>b.textContent?.trim()===label);
    if(!el) throw Error('Falta botón '+label+' en '+p.root.textContent?.slice(-390));
    return el;
  };
  return {field,button,change:(name:string,value:string)=>p.cambiar(field(name),value),
    check:(name:string)=>p.click(field(name)),click:(label:string)=>p.click(button(label)),
    text:()=>p.root.textContent??''};
}
export function session() {
  const user=spyOn(auth,'useOptionalAuth').mockReturnValue({user:{id:owner},loading:false} as ReturnType<typeof auth.useOptionalAuth>);
  const tenant=spyOn(companies,'useOptionalCompany').mockReturnValue({actorId:owner,activeCompanyId:company,
    activeCompany:{id:company,rfc:'AAA010101AAA',name:'Pruebas locales',userId:owner,currentYear:props.year,currentPeriod:props.period},effectiveCompanyRole:'OWNER'
  } as ReturnType<typeof companies.useOptionalCompany>);
  const pilotEnabled=spyOn(pilot,'canReadExerciseReports').mockReturnValue(true);
  return ()=>{pilotEnabled.mockRestore();tenant.mockRestore();user.mockRestore();};
}
export function data(){
  const expense=id(), supplier=id(), bank=id(), usd=id(), receipt=id(), doc=id(), book=id(),run=id();
  const scope={company,year:2027,permission:'prepare' as const},common={...scope,simulation:true as const,
    digest,book,generation:1,revision:0,closed:false,owner:false,history:[],alerts:[],pending:null,nextBook:null};
  const documents=[{id:doc,label:'Desglose',name:'prueba.pdf',kind:'support' as const,month:202712,digest:sha},
    {id:receipt,label:'Soporte',name:'soporte.pdf',kind:'support' as const,month:202712,digest:'sha256:'+'c'.repeat(64)}];
  const accounts=[
    {id:expense,code:'601-01-001',name:'Gastos',selectable:true,currency:'MXN',group:'601',type:'GASTOS'},
    {id:supplier,code:'201-01-001',name:'Proveedor',selectable:true,currency:'MXN',group:'201',type:'PASIVO'},
    {id:usd,code:'201-02-001',name:'Agente',selectable:true,currency:'USD',group:'201',type:'PASIVO'},
    {id:bank,code:'102-01-001',name:'Banco',selectable:false,currency:'MXN',group:'102',type:'ACTIVO'}
  ] as const;
  const x:PostingList={...common,run,kind:'B',recoverable:false,accounts:accounts.map(a=>({...a,bank:a.id===bank}))};
  const w:RebuildWorkspace={...scope,yearEnabled:true,activeBook:book,generation:1,blocked:false,
    frozen:true,banks:[],links:[],documents,statements:[],
    model:{...scope,run,simulation:true,sourceDigest:digest,revision:1,capturedAt:date+'T12:00:00Z',
      sourceChanged:false,request:null,receiptRevision:null,
      books:{snapshot:{id:id(),journals:1,accounts:[]},draft:{id:book,journals:1,accounts:[]}},
      cash:{movements:[],groups:[],openings:[],lines:[]}}};
  const line={date,bankId:id(),statement:id(),line:id(),previous:id(),support:'sha256:'+'d'.repeat(64),hash:'d'.repeat(64),
    version:2,amount:'-5.00',account:bank,label:'Banco · Comisión',currency:'MXN' as const};
  const tax={...line,line:id(),date:'2027-12-11',label:'Banco · IVA',amount:'-0.80'};
  const y:NextDiary={...common,enabled:true,closeBlocked:false,documents,portfolio:[],receipts:[],bankLines:[line,tax],
    accounts:accounts.map(a=>({...a,opening:'0',balance:'0'}))};
  return {x,y,w,line,tax,bank,doc,book,expense,supplier,usd,receipt};
}

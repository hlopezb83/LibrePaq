import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import { canPost, confirmPosting, loadPosting, postingSteps, readPosting, verifyEntry,
  type PostingCommand, type PostingList } from '../src/lib/rebuild-posting';
import type { RebuildWorkspace } from '../src/lib/rebuild-workspace';
import { RevisionDiario } from '../src/views/reconstruccion/DiarioVigente';
import { withLocalQueries } from './supabase-lecturas-locales';
import * as gate from '../src/lib/rebuild-year';
import { assertOperationalExercise } from '../src/lib/rebuild-protection';
import { supabasePolizas } from '../src/lib/supabase/supabase-polizas';
import { getSatXml } from '../src/lib/supabase/supabase-sat-xml';
import { upsertPeriodLockRecord } from '../src/lib/supabase/supabase-fiscal-assets-helpers';
import { supabaseAnnualTax } from '../src/lib/supabase/supabase-annual-tax';
import { bankOptions,candidates,documentPlan,usableAccounts,type Proposal } from '../src/lib/rebuild-documents';
import { DetallePoliza } from '../src/views/reconstruccion/ComprobanteDiario';
import { assertDocumentIntake } from '../src/lib/rebuild-protection';
import { mxnCents } from '../src/lib/rebuild-fx';

const guid=()=>crypto.randomUUID();
function receipt(){
  const {x}=sample();
  const option={line:guid(),clearing:'mov-2',label:'USD · abono 10'};
  const d={id:'rep',uuid:guid(),direction:'EMITIDO' as const,kind:'payment' as const,name:'Cliente',
    date:'2026-12-12',folio:'R1',total:'0',currency:'XXX',foreign:false,warning:null,relation:guid()};
  const choice={id:d.id,line:option.line,clearing:option.clearing};
  x.accounts=x.accounts.map((a,i)=>({...a,bank:false,code:['205','105','702'][i]!,currency:i===2?'MXN':'USD'}));
  const plan:Proposal={date:'2026-12-10',period:12,currency:'USD',rate:'19',
    source:{...d,decision:null,total:'10.00',totalMxn:'190.00',hash:'c'.repeat(64)},
    settlement:{kind:'payment',...option,statement:'diciembre',support:'respaldo',partial:2,invoice:d.relation,
      amount:'10',before:'11.00',after:'1.00',paidMxn:'190',bookAmount:'180',fx:'10',
      vat:'0',withheldVat:'0',bookVat:'0',bookWithheldVat:'0'},
    lines:[{account:x.accounts[0]!.id,debit:'190',credit:'0',nominal:'10.00',rate:'19'},
      {account:x.accounts[1]!.id,debit:'0',credit:'180',nominal:'10',rate:'18'},
      {account:x.accounts[2]!.id,debit:'0',credit:'10'}]};
  return {x,option,d,choice,plan};
}
test('El REP muestra saldo, TC de cartera y pago, y diferencia cambiaria solo en pesos',()=>{
  const {x,plan}=receipt();
  expect(verifyEntry(x,plan)).toBe(true);
  const html=renderToStaticMarkup(<DetallePoliza x={x} d={plan}/>);
  for(const label of ['Parcialidad 2','Saldo restante 1.00 USD','TC 18','TC 19','Solo MXN','(utilidad)','respaldo']) {
    expect(html).toContain(label);
  }
  plan.source.direction='RECIBIDO';
  plan.lines=plan.lines.map(l=>({...l,debit:l.credit,credit:l.debit}));
  expect(verifyEntry(x,plan)).toBe(false);
  if(plan.settlement?.kind!=='payment') throw Error();
  plan.settlement.fx='-10';
  expect(verifyEntry(x,plan)).toBe(true);
  expect(renderToStaticMarkup(<DetallePoliza x={x} d={plan}/>)).toContain('(pérdida)');
  for(const bad of [{fx:'-10.01'},{bookAmount:'179'},{after:'0.99'},{withheldVat:'1'}]){
    expect(verifyEntry(x,{...plan,settlement:{...plan.settlement,...bad}})).toBe(false);
  }
  for(const pos of [0,1,2]){
    const altered=structuredClone(plan);
    if(pos<2){delete altered.lines[pos]!.nominal;delete altered.lines[pos]!.rate;}
    else Object.assign(altered.lines[pos]!,{nominal:'1',rate:'10'});
    expect(verifyEntry(x,altered)).toBe(false);
  }
  x.accounts[0]!.bank=true;
  expect(verifyEntry(x,plan)).toBe(false);
});
test('Opciones de pago exigen un documento del libro vigente y una línea inequívoca sin cambiar la selección',async()=>{
  const {x,d,plan,choice,option}=receipt();
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  const reply={...x,items:[d],document:d.id,options:[option],plan};
  try {
    await withLocalQueries((url)=>{
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_documents');
      return Response.json(reply);
    },async()=>{
      expect(await candidates(x,'R1',0,'payment')).toEqual([d]);
      await expect(candidates(x,'R1',0,'credit')).rejects.toThrow();
      expect(await bankOptions(x,d)).toEqual([option]);
      expect((await documentPlan(x,d,choice)).date).toBe('2026-12-10');
      await expect(documentPlan(x,d,{...choice,clearing:'otro'})).rejects.toThrow();
      await expect(documentPlan(x,{...d,relation:guid()},choice)).rejects.toThrow();
      await expect(bankOptions({...x,permission:'read'},d)).rejects.toThrow();
      await expect(bankOptions(x,{...d,warning:'Cancelado'})).rejects.toThrow();
      reply.options=[option,{...option,clearing:'otra'}];
      await expect(bankOptions(x,d)).rejects.toThrow();
      reply.options=[option];reply.document='otro';
      await expect(bankOptions(x,d)).rejects.toThrow();
      reply.document=d.id;reply.generation++;
      await expect(bankOptions(x,d)).rejects.toThrow();
      await expect(documentPlan(x,d,choice)).rejects.toThrow();
    });
  } finally {active.mockRestore();guest.mockRestore();}
});
test('La conversión por partida concilia ambas monedas y rechaza un centavo de diferencia por redondeo',()=>{
  const {x,lines}=sample();
  x.accounts=x.accounts.map(a=>({...a,currency:'USD',selectable:false,bank:false}));
  expect(mxnCents('1','18.125')).toBe(1813n);
  expect(mxnCents('3','18.12345678')).toBe(5437n);
  expect(canPost(lines,x,'18.125')).toBe(true);
  for(const rate of ['0','1e3','-2','18.000000001','',undefined]) expect(canPost(lines,x,rate)).toBe(false);
  const split=[{...lines[0]!,debit:'0.01'},{...lines[1]!,credit:'0.02'},
    {account:x.accounts[2]!.id,debit:'0.01',credit:'0'}];
  expect(canPost(split,x,'18.5')).toBe(false);
  expect(canPost(split,x,'18')).toBe(true);
  x.accounts[2]!.bank=true;
  expect(canPost(split,x,'18')).toBe(false);
});
test('Solo se proponen documentos del corte vigente. Una factura pendiente de dictamen permite registrar, pero impide cerrar',async()=>{
  const {w,x,doc,entry}=sample();
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  const pilot=spyOn(gate,'canReadExerciseReports').mockReturnValue(true);
  const [cost,vendor,bank]=x.accounts;
  x.accounts=[{...cost!,type:'COSTOS',currency:'MXN',group:'501.01',bank:false},
    {...vendor!,type:'PASIVO',currency:'USD',group:'201.02',bank:false,selectable:false},
    {...bank!,type:'ACTIVO',currency:'MXN',group:'102.01',bank:true}];
  x.taxAlerts=['Pendiente'];
  const d={id:'cfdi-1',uuid:'EXT-1',foreign:true,direction:'RECIBIDO' as const,name:'Flete',folio:'F-1',
    date:'2026-10-08',currency:'USD',total:'1.00',warning:null};
  const choice={id:d.id,operation:cost!.id,counter:vendor!.id};
  const lines=[{account:cost!.id,debit:'18.13',credit:'0',nominal:'1.00'},
    {account:vendor!.id,debit:'0',credit:'18.13',nominal:'1.00'}];
  const plan={date:d.date,period:10,currency:d.currency,rate:'18.125',lines,
    source:{...d,decision:'Pendiente',totalMxn:'18.13',hash:'a'.repeat(64)}};
  let stale=false;
  try {
    await withLocalQueries((url,init)=>{
      const body=JSON.parse(String(init?.body));
      if(url.pathname.endsWith('/exercise_document_open')) return Response.json(!stale);
      if(url.pathname.endsWith('/exercise_posting')){
        expect(body.p_data.choice).toEqual(choice);
        for(const field of ['rate','date','period','lines']) expect(body.p_data).not.toHaveProperty(field);
        return Response.json({...x,step:'prepare',kind:'entry',packet:entry.request,request:entry.request,revision:1});
      }
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_documents');
      return Response.json({...x,book:stale?guid():x.book,items:[d],plan});
    },async()=>{
      await assertDocumentIntake('lab',2026);
      expect(await candidates(x,'F-1',0)).toEqual([d]);
      expect(usableAccounts(x,d,'counter').map(a=>a.id)).toEqual([vendor!.id]);
      expect((await documentPlan(x,d,choice)).source.decision).toBe('Pendiente');
      await expect(documentPlan(x,{...d,total:'2.00'},choice)).rejects.toThrow();
      lines[0]!.debit='18.12';
      await expect(documentPlan(x,d,choice)).rejects.toThrow();
      expect((await confirmPosting(w,x,{step:'prepare',kind:'entry',choice,document:doc.id,
        request:entry.request,reason:entry.reason})).revision).toBe(1);
      await expect(confirmPosting(w,x,{step:'prepare',kind:'close',document:doc.id,
        request:guid(),reason:entry.reason})).rejects.toThrow();
      stale=true;
      await expect(assertDocumentIntake('lab',2026)).rejects.toThrow();
      await expect(candidates(x,'F-1',0)).rejects.toThrow();
      await expect(candidates({...x,permission:'review'},'',0)).rejects.toThrow();
    });
  } finally {active.mockRestore();guest.mockRestore();pilot.mockRestore();}
});
test('El ejercicio protegido no genera XML ni permite pólizas o cierres sobre el diario previo',async()=>{
  const pilot=spyOn(gate,'canReadExerciseReports').mockReturnValue(true);
  const calls:string[]=[];
  let protectedYear:boolean|null=true;
  try {
    await withLocalQueries((url,init)=>{
      const name=url.pathname.replace('/rest/v1/','');
      calls.push(name);
      if(name==='companies') return Response.json([{id:'lab',name:'Empresa',current_year:2026,current_period:12}]);
      expect(name).toBe('rpc/exercise_protected');
      expect(JSON.parse(String(init?.body))).toEqual({p_company:'lab',p_year:2026});
      return Response.json(protectedYear);
    },async()=>{
      await expect(getSatXml('lab','polizas',2026,12)).rejects.toThrow('Ejercicio de laboratorio');
      await expect(supabasePolizas.createPoliza({companyId:'lab',tipo:'DIARIO',fecha:'2026-12-31',
        concepto:'Propuesta',movements:[]})).rejects.toThrow('Ejercicio de laboratorio');
      await expect(upsertPeriodLockRecord({companyId:'lab',ejercicio:2026,periodo:12,isLocked:true})).rejects.toThrow('Ejercicio de laboratorio');
      await expect(supabaseAnnualTax.getAnnualTaxSummary('lab',2026)).rejects.toThrow('Ejercicio de laboratorio');
      expect(calls).toEqual([...Array(3).fill('rpc/exercise_protected'),'companies','rpc/exercise_protected']);
      protectedYear=null;
      await expect(assertOperationalExercise('lab',2026)).rejects.toThrow('verificar');
      protectedYear=false;
      await assertOperationalExercise('lab',2026);
      pilot.mockReturnValue(false);
      await assertOperationalExercise('otra',2025);
      expect(calls.length).toBe(7);
    });
  } finally {pilot.mockRestore();}
});
function sample(){
  const scope={company:'lab',year:2026}, run=guid(),book=guid(),a=guid();
  const doc={id:guid(),month:202612,label:'Informe de diciembre',kind:'support',name:'Prueba.pdf',digest:'sha256:'+'a'.repeat(64)};
  const w:RebuildWorkspace={...scope,permission:'prepare',yearEnabled:true,activeBook:book,generation:1,
    frozen:true,blocked:false,banks:[],links:[],documents:[doc],statements:[],
    model:{...scope,permission:'prepare',run,simulation:true,sourceDigest:'1'.repeat(64),revision:39,
      sourceChanged:false,capturedAt:'2026-12-31T12:00:00Z',request:null,receiptRevision:null,
      books:{snapshot:{id:a,journals:13,accounts:[]},draft:{id:book,journals:13,accounts:[]}},
      cash:{movements:[],groups:[],openings:[],lines:[]}}};
  const expense=guid(),supplier=guid(),bank=guid();
  const x:PostingList={...scope,simulation:true,run,book,generation:1,revision:0,kind:'B',permission:'prepare',
    closed:false,alerts:[],nextBook:null,recoverable:false,history:[],pending:null,digest:'d'.repeat(64),owner:false,
    accounts:[{id:expense,code:'601-01-001',name:'Gastos',selectable:true},
      {id:supplier,code:'201-01-001',name:'Proveedores',selectable:true},
      {id:bank,code:'102-01-001',name:'Banco',selectable:false}]};
  const lines=[{account:expense,debit:'10.50',credit:'0'},{account:supplier,debit:'0',credit:'10.5'}];
  const entry:PostingCommand={step:'prepare',request:guid(),document:doc.id,kind:'entry',reason:'Registro del gasto probado',
    date:'2026-12-31',period:13,lines};
  return {w,x,doc,bank,lines,entry};
}
test('Las partidas de diario cuadran al centavo y solo usan auxiliares autorizados del libro actual',()=>{
  const {x,bank,lines}=sample();
  expect(canPost(lines,x)).toBe(true);
  for(const patch of [{debit:'10.51'},{debit:'10.500'},{credit:'1'},{account:bank},{account:guid()},
    {debit:'-10.50'},{debit:'1e1'},{debit:'0'},{account:lines[1]!.account}])
    expect(canPost([{...lines[0]!,...patch},lines[1]!],x)).toBe(false);
});
test('Se impide mezclar revisiones y cambiar de identidad entre B y C',()=>{
  const {w,x}=sample();
  expect(readPosting(w,x)).toEqual(x);
  for(const change of [{permission:'read'},{revision:1},{generation:2},{company:'otra'},{year:2027},
    {book:guid()},{kind:'C'},{nextBook:guid()},{run:guid()},{closed:true},{simulation:false}])
    expect(()=>readPosting(w,{...x,...change})).toThrow();
  expect(()=>readPosting({...w,frozen:false},x)).toThrow();
  const recovered={...x,book:guid(),generation:2,kind:'C'};
  expect(readPosting({...w,recovery:true,generation:2,activeBook:recovered.book},recovered).kind).toBe('C');
});
test('El titular ve el concepto, las partidas y el documento al finalizar la revisión del cierre',()=>{
  const {w,x,doc,lines,entry}=sample();
  const proposal:PostingList={...x,permission:'review',pending:{step:'prepare',request:entry.request,kind:'close',
    reason:'Cierre comprobado',document:doc.id,detail:{date:'2026-12-31',period:13,gain:'80.50',lines}}};
  expect(postingSteps(proposal)).toEqual(['review','reject']);
  const reviewed:PostingList={...proposal,pending:{...proposal.pending!,step:'review'}};
  expect(postingSteps(reviewed)).toEqual(['reject']);
  expect(postingSteps({...reviewed,owner:true})).toEqual(['approve','reject']);
  expect(postingSteps({...reviewed,owner:true,alerts:['Cambió la evidencia']})).toEqual(['reject']);
  expect(postingSteps({...reviewed,permission:'read'})).toEqual([]);
  expect(postingSteps({...x,closed:true})).toEqual([]);
  const html=renderToStaticMarkup(<RevisionDiario w={w} x={reviewed}/>);
  for(const label of ['80.50','Informe de diciembre','Pendiente del titular','Proveedores','601-01-001']) expect(html).toContain(label);
});
test('La propuesta exige soporte activo, fecha del ejercicio, autorización y acuse de la misma revisión',async()=>{
  const {w,x,entry}=sample();
  const active=spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest=spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  let calls=0,delta:Record<string,unknown>={};
  try{
    await withLocalQueries((url,init)=>{
      calls++;
      expect(url.pathname).toBe('/rest/v1/rpc/exercise_posting');
      const body=JSON.parse(String(init?.body));
      if(body.p_action==='list') return Response.json(x);
      expect(body.p_action).toBe('prepare');
      expect(body.p_data.digest).toBe(x.digest);
      expect(body.p_data.generation).toBe(1);
      return Response.json({...x,step:'prepare',kind:'entry',packet:entry.request,request:entry.request,revision:1,...delta});
    },async()=>{
      expect(await loadPosting(w)).toEqual(x);
      for(const change of [{date:'2026-12-30'},{date:'2027-12-31'},{period:11},{document:guid()},{reason:'ok'}])
        await expect(confirmPosting(w,x,{...entry,...change})).rejects.toThrow();
      expect(calls).toBe(1);
      expect((await confirmPosting(w,x,entry)).revision).toBe(1);
      for(delta of [{generation:2},{book:guid()},{request:guid()},{packet:guid()},{revision:2},{kind:'recover'}])
        await expect(confirmPosting(w,x,entry)).rejects.toThrow();
    });
  } finally {active.mockRestore();guest.mockRestore();}
});

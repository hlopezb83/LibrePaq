import { expect, spyOn, test } from 'bun:test';
import * as cloud from '../src/lib/supabase';
import * as demo from '../src/lib/sandbox/guest-demo-mode';
import { downloadEvidence } from '../src/lib/fiscal-dossier';
import type { DocumentRow } from '../src/shared/fiscal-dossier';
import { cashRequest } from '../src/lib/rebuild-cash';
import { hasWorkspaceAccess, loadWorkspace, readWorkspace, submitWorkspace, type RebuildWorkspace } from '../src/lib/rebuild-workspace';
import { withLocalQueries } from './supabase-lecturas-locales';

const scope = { company:'ejercicio-aislado', year:2026 };
const args = { p_company:scope.company,p_year:scope.year };
const uuid = () => crypto.randomUUID();
const request = uuid();
const bank = { bankId:uuid(),bank:'LAB',last4:'0001',currency:'USD' as const };
const proof = { id:uuid(),month:202610,name:'Muestra.pdf',kind:'support',label:'Octubre · Muestra',digest:'sha256:'+'a'.repeat(64) };
const line = { id:uuid(),date:'2026-10-08',reference:'R1',page:2,amount:'-12.40',imported:false };
const source = {
  statement:uuid(),version:2,bankId:bank.bankId,accountId:uuid(),currency:bank.currency,
  from:'2026-10-01',to:'2026-10-31',support:'sha256:'+'b'.repeat(64),status:'verified' as const,
  canImport:true,needsReview:false,reason:null,lines:[line,{...line,id:uuid(),imported:true}]
};
function sample(permission:RebuildWorkspace['permission']='prepare', bridge=false):RebuildWorkspace {
  return {
    ...scope,permission,documents:[proof],banks:[bank],statements:bridge ? [source] : [],links:[],blocked:false,
    model:{
      ...scope,permission,run:uuid(),simulation:true,sourceChanged:false,sourceDigest:'1'.repeat(64),
      revision:3,request:null,receiptRevision:null,capturedAt:'2026-12-29T12:00:00Z',
      books:{
        snapshot:{id:uuid(),journals:0,accounts:[]},
        draft:{id:uuid(),journals:0,accounts:bridge ? [{
          id:source.accountId,bankId:bank.bankId,code:'102-01-001',name:'LAB',currency:'USD',
          isBank:true,postable:true,parent:null,opening:'0.00',months:[]
        }] : []}
      },
      cash:{
        lines:[],movements:[],groups:[],openings:bridge ? [{
          proposal:uuid(),status:'approved',accountId:source.accountId,date:'2026-01-01',currency:'USD',
          nominal:'0.00',bankBalance:'0.00',mxn:'0.00',rate:'19.00000000',transit:[]
        }] : []
      }
    }
  };
}
function response({model,...workspace}:RebuildWorkspace, patch:Record<string,unknown>={}) {
  return { ...model,workspace,...patch };
}
function rpc(respond:(body:unknown) => Response, run:()=>Promise<void>) {
  return withLocalQueries((url,init) => {
    expect(url.pathname).toBe('/rest/v1/rpc/rebuild_exercise');
    return respond(JSON.parse(String(init?.body)));
  },run);
}
async function isolated(run:()=>Promise<void>) {
  const active = spyOn(cloud,'isCloudBackendActive').mockReturnValue(true);
  const guest = spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  try { await run(); } finally { active.mockRestore(); guest.mockRestore(); }
}

test('El lector valida el corte y excluye PDF, CLABE y otros datos no solicitados',()=>{
  const w = sample('prepare',true);
  const read = readWorkspace(response({...w,documents:[{...proof,pdf:'privado'} as typeof proof]},
    { clabe:'privada' }),scope);
  expect(read).toEqual(w);
  const link = {revision:2,operation:'bank',request,documentId:proof.id,valid:false};
  expect(readWorkspace(response({...w,links:[link],blocked:true}),scope).links).toEqual([link]);
  for (const candidate of [
    response({...w,company:'otro'}), response({...w,year:2025}), response(w,{year:2027}),
    response(w,{permission:'review'}),response(w,{simulation:false}),
    response({...w,documents:[{...proof,month:202511}]}),response({...w,documents:[{...proof,kind:'ack'}]}),
    response({...w,links:[link]}),response({...w,links:[{...link,valid:true,documentId:uuid()}]}),
    response({...w,statements:[{...source,status:'withdrawn'}]}),response({...w,statements:[source,source]}),
    response({...w,statements:[{...source,accountId:uuid()}]}),
    response({...w,statements:[{...source,lines:[{...line,date:'2025-10-02'}]}]}),
    response({...w,statements:[{...source,lines:[line,line]}]})
  ]) expect(()=>readWorkspace(candidate,scope)).toThrow('verificar');
});

test('El original bancario y las líneas conservadas corresponden a la versión consultada',()=>{
  const w = sample('prepare',true);
  const receipt = {id:source.statement,version:2,support:source.support,status:source.status,currency:source.currency,
    from:source.from,to:source.to,opening:30,closing:5.20,count:2,receivedAt:'2026-11-03T10:15:00Z',
    objectName:uuid()+'/'+source.statement+'/'+source.support.slice(7)+'.pdf'};
  const current = {...source,receipt};
  const previous = [{id:line.id,date:line.date,amount:'-9.55',version:1}];
  const read = (item:RebuildWorkspace['statements'][number],blocked=false) =>
    readWorkspace(response({...w,blocked,statements:[item]}),scope);
  expect(read(current).statements[0]?.receipt).toEqual(receipt);
  expect(()=>read({...current,receipt:{...receipt,version:1}})).toThrow('verificar');
  expect(()=>read({...current,receipt:{...receipt,objectName:'otra.pdf'}})).toThrow('verificar');
  expect(()=>read({...current,previous})).toThrow('verificar');
  expect(read({...current,previous,canImport:false},true).statements[0]?.previous).toEqual(previous);
});

test('El panel cerrado consulta solo el permiso para la empresa y el año activos',()=>isolated(async()=>{
  const allowed = {...scope,permission:'read'};
  let reply = Response.json(allowed);
  await rpc(body=>{
    expect(body).toEqual({...args,p_action:'access',p_data:{}});
    return reply;
  },async()=>{
    const read = () => hasWorkspaceAccess(scope.company,scope.year);
    expect(await read()).toBe(true);
    for (const invalid of [{company:'otra'},{year:2027},{permission:'admin'},{documents:[proof]}]) {
      reply = Response.json({...allowed,...invalid});
      await expect(read()).rejects.toThrow('autorización');
    }
    for (const code of ['42501','PGRST202','42883']) {
      reply = Response.json({code,message:'error'},{status:403});
      expect(await read()).toBe(false);
    }
  });
}));

test('Consultar el ejercicio no inicia el corte y oculta el panel sin permiso o sin RPC',()=>isolated(async()=>{
  const w = sample();
  let reply = Response.json(response({...w,model:null}));
  let count = 0;
  await rpc(body=>{
    count++;
    expect(body).toEqual({...args,p_action:'workspace',p_data:{}});
    return reply;
  },async()=>{
    const read = () => loadWorkspace(scope.company,scope.year);
    expect(await read()).toEqual({...w,model:null});
    reply = Response.json(response(w));
    expect(await read()).toEqual(w);
    for (const code of ['42501','PGRST202','42883']) {
      reply = Response.json({code,message:'detalle privado'},{status:403});
      expect(await read()).toBeNull();
    }
    reply = Response.json({code:'P0001',message:'detalle privado'},{status:400});
    await expect(read()).rejects.toThrow('conexión');
    expect(count).toBe(6);
  });
}));

test('La demo y la conexión local sin Supabase quedan fuera de la preparación',async()=>{
  const active = spyOn(cloud,'isCloudBackendActive').mockReturnValue(false);
  const guest = spyOn(demo,'isGuestDemoMode').mockReturnValue(false);
  let calls=0;
  try {
    await rpc(()=>{ calls++; return Response.json({}); },async()=>{
      expect(await loadWorkspace(scope.company,scope.year)).toBeNull();
      active.mockReturnValue(true);
      guest.mockReturnValue(true);
      expect(await loadWorkspace(scope.company,scope.year)).toBeNull();
      await expect(submitWorkspace({...sample(),model:null},{action:'start',request})).rejects.toThrow();
      expect(calls).toBe(0);
    });
  } finally { active.mockRestore(); guest.mockRestore(); }
});

test('Inicio y alta de bancos requieren el perfil correcto y el acuse de la revisión exacta',()=>isolated(async()=>{
  let w = sample();
  const initial = {...w,model:null};
  const start = {action:'start' as const,request};
  const cmd = {action:'bank' as const,request,code:'102-01-001',bankId:bank.bankId,validFrom:'2026-01-01',evidence:proof.digest};
  let result = response(w,{request,revision:0,receiptRevision:0});
  const calls:unknown[] = [];
  await rpc(body=>{ calls.push(body); return Response.json(result); },async()=>{
    expect((await submitWorkspace(initial,start)).model?.receiptRevision).toBe(0);
    await expect(submitWorkspace(w,start)).rejects.toThrow();
    await expect(submitWorkspace(w,cmd)).rejects.toThrow();
    w = sample('review');
    await expect(submitWorkspace({...w,model:null},start)).rejects.toThrow();
    await expect(submitWorkspace(w,{...cmd,evidence:source.support})).rejects.toThrow();
    result = response(w,{request,revision:5,receiptRevision:4});
    expect((await submitWorkspace(w,cmd)).model?.revision).toBe(5);
    expect(calls).toEqual([
      {...args,p_action:'start',p_data:{request}},
      {...args,p_action:'bank',p_data:{
        request,run:w.model!.run,revision:3,bankId:bank.bankId,code:cmd.code,validFrom:cmd.validFrom,evidence:proof.digest
      }}
    ]);
  });
}));

test('La incorporación envía versión e identidades con la huella del puente, sin reenviar importes',()=>isolated(async()=>{
  const w = sample('prepare',true);
  const cmd = {action:'import' as const,request,statementId:source.statement,version:2,accountId:source.accountId,lines:[line.id]};
  const calls:unknown[] = [];
  await rpc(body=>{
    calls.push(body);
    return Response.json(response(w,{revision:4,receiptRevision:4,request}));
  },async()=>{
    for (const invalid of [{version:1},{statementId:uuid()},{accountId:uuid()},{lines:[]},
      {lines:[line.id,line.id]},{lines:[source.lines[1]!.id]},{lines:[uuid()]}]) {
      await expect(submitWorkspace(w,{...cmd,...invalid})).rejects.toThrow();
    }
    await expect(submitWorkspace({...w,blocked:true},cmd)).rejects.toThrow();
    await expect(submitWorkspace({...w,model:{...w.model!,sourceChanged:true}},cmd)).rejects.toThrow();
    await expect(submitWorkspace(sample('read'),cmd)).rejects.toThrow();
    expect((await submitWorkspace(w,cmd)).model?.receiptRevision).toBe(4);
    expect(calls).toEqual([{...args,p_action:'importBridge',p_data:{
      request,run:w.model!.run,revision:3,statement:source.statement,version:2,
      accountId:source.accountId,lines:cmd.lines,evidence:source.support
    }}]);
  });
}));

test('Diciembre previo respalda las aperturas y los tránsitos, sin justificar movimientos ordinarios',()=>isolated(async()=>{
  for (const permission of ['prepare','review'] as const) {
    const w = sample(permission);
    w.documents = [{...proof,month:202512}];
    const actions = permission === 'prepare' ? ['opening','clearTransit','allocate','record'] as const :
      ['reviewOpening','reviewTransit','reviewGroup'] as const;
    for (const action of actions) {
      const op = cashRequest(w.model!,action,proof.digest,{});
      let calls = 0;
      await rpc(()=>{
        calls++;
        return Response.json(response(w,{request:op.p_data.request,revision:4,receiptRevision:4}));
      },async()=>{
        const send = () => submitWorkspace(w,{action:'cash',request:op});
        if (['allocate','record','reviewGroup'].includes(action)) {
          await expect(send()).rejects.toThrow('soporte');
          expect(calls).toBe(0);
        } else {
          expect((await send()).model?.request).toBe(op.p_data.request);
          expect(calls).toBe(1);
        }
      });
    }
  }
}));

test('En caja se conserva la solicitud original. Acuses de otro perfil, revisión o corte no se aceptan',()=>isolated(async()=>{
  const w = sample();
  const op = cashRequest(w.model!,'opening',proof.digest,{transit:[{id:'T1',amount:'1.00',evidence:proof.digest}]});
  const receipt = {revision:4,receiptRevision:4,request:op.p_data.request};
  let result = response(w,receipt);
  const calls:unknown[] = [];
  await rpc(body=>{ calls.push(body); return Response.json(result); },async()=>{
    const send = () => submitWorkspace(w,{action:'cash',request:op});
    for (const malformed of [{...op,p_company:'otra'},{...op,p_year:2027},{...op,p_action:'reviewOpening' as const},
      ...[{run:uuid()},{revision:4},{evidence:source.support},{transit:[{evidence:source.support}]}]
        .map(patch=>({...op,p_data:{...op.p_data,...patch}}))]) {
      await expect(submitWorkspace(w,{action:'cash',request:malformed})).rejects.toThrow();
    }
    expect(calls).toHaveLength(0);
    expect((await send()).model?.request).toBe(op.p_data.request);
    for (const wrong of [{request:uuid()},{receiptRevision:3},{run:uuid()},{revision:2},
      {sourceDigest:'b'.repeat(64)},{books:sample().model!.books},{permission:'review'}]) {
      result = response(w,{...receipt,...wrong});
      await expect(send()).rejects.toThrow();
    }
    expect(calls).toHaveLength(8);
    for (const call of calls) expect(call).toEqual(op);
  });
}));

test('Los errores del servidor no devuelven datos fiscales en la pantalla',()=>isolated(async()=>{
  let code = '';
  await rpc(()=>Response.json({code,message:'Contenido confidencial'},{status:400}),async()=>{
    const submit = () => submitWorkspace({...sample(),model:null},{action:'start',request});
    for (const [value,part] of [['42501','autorización'],['40001','revisión'],['22023','soportes']] as const) {
      code = value;
      await expect(submit()).rejects.toThrow(part);
    }
  });
}));

test('Al cambiar de empresa durante una descarga se cancela el guardado del PDF y del ZIP',()=>isolated(async()=>{
  const samplePdf = '%PDF-1.4\nMuestra aislada\n%%EOF';
  const file:DocumentRow = {
    id:proof.id,kind:'support',name:proof.name,hash:new Bun.CryptoHasher('sha256').update(samplePdf).digest('hex'),
    rfc:'AAA010101AAA',folio:'LAB',replaces:'',reason:'Ensayo',concepts:[],filedOn:'',paidOn:'',
    reference:'',update:0,surcharge:0,author:'laboratorio',created:'2026-10-01'
  };
  const dossier = {documents:[file],reviews:[],canApprove:false,journal:[]};
  let active = false;
  let calls = 0;
  await withLocalQueries((url)=>{
    expect(url.pathname).toBe('/rest/v1/rpc/fiscal_dossier');
    calls++;
    active = false;
    return Response.json({pdf:btoa(samplePdf)});
  },async()=>{
    await downloadEvidence(scope.company,proof.month,dossier,file,()=>active);
    expect(calls).toBe(0);
    for (const single of [file,undefined]) {
      active = true;
      await downloadEvidence(scope.company,proof.month,dossier,single,()=>active);
    }
    expect(calls).toBe(2);
  });
}));

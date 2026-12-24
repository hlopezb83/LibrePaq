import {withApprovalLock} from './rebuild-approval';
import {paymentBank,specialSchema,validGroupChoice,type GroupChoice} from './rebuild-mixed-payments';
import {z} from 'zod';
import {cents} from './rebuild-fx';
import type {MatchScope,MatchStep} from './rebuild-fee-match';
import {canReadExerciseReports} from './rebuild-year';
import {getRequiredSupabase} from './supabase';

const guid=z.guid(),amount=z.string().regex(/^\d{1,14}\.\d{2}$/),at=z.iso.datetime({offset:true});
const step=z.enum(['prepare','approve','reject']);
const text=z.string().min(1),digest=z.string().regex(/^[a-f0-9]{64}$/);
const item=z.object({uuid:guid,n:z.int().positive(),invoice:text,digest,bankId:guid,issuerPacket:guid,
  issuer:text,description:text,vatRate:z.enum(['0','8','16']),base:amount,vat:amount,day:z.iso.date(),other:z.literal(true)});
const account=z.object({id:guid,code:text,name:text});
const bank=z.object({line:guid,label:text,bankId:guid,amount,date:z.iso.date(),opening:z.boolean()});
const document=z.object({id:guid,label:text,month:z.int(),digest:z.string().regex(/^sha256:[a-f0-9]{64}$/)});
const detail=z.object({item,bank,account,document,special:specialSchema.optional(),reverse:guid.optional()});
const header=z.object({company:text,year:z.int(),book:guid,revision:z.int().nonnegative(),simulation:z.literal(true)});
const result=header.extend({step,packet:guid,request:guid});
const schema=header.extend({
  permission:z.enum(['read','review','prepare']),owner:z.boolean(),blocked:z.boolean(),digest,
  services:z.array(item),accounts:z.array(account),paymentBanks:z.array(paymentBank).optional(),banks:z.array(bank),documents:z.array(document),
  active:z.array(z.object({packet:guid,detail,vatLocked:z.boolean(),available:z.boolean()})).optional(),
  history:z.array(z.object({packet:guid,request:guid,actor:guid,step,reason:text,at,detail})),
  pending:z.object({packet:guid,detail,reason:text,stale:z.boolean(),mine:z.boolean()}).nullable()
});
export type MixedState=z.infer<typeof schema>;
export type Service=z.infer<typeof item>;
export type MixedDetail=z.infer<typeof detail>;
export type MixedChoice={invoice:string;n:number;line:string;expense:string;document:string}|{reverse:string}|GroupChoice;

function assert(ok:unknown):asserts ok {
  if(!ok) throw Error('Revisa el concepto pendiente, la cuenta del gasto, el soporte y el cargo exacto del mes.');
}
function scope(x:MatchScope,s:MatchScope){assert(x.company===s.company && x.year===s.year && x.book===s.book);}
export function mixedSteps(x:MixedState):MatchStep[]{
  if(x.pending){
    if(x.permission!=='review'||x.pending.mine) return [];
    return x.blocked||x.pending.stale?['reject']:['approve','reject'];
  }
  return x.permission==='prepare' && !x.owner && !x.blocked ? ['prepare']:[];
}
export function matchingCharge(i:Service,b:MixedDetail['bank']){
  return b.bankId===i.bankId && i.day.slice(0,7)===b.date.slice(0,7) && cents(b.amount)===cents(i.base)+cents(i.vat);
}
export function matchingProof(i:Service,d:MixedDetail['document']){
  return +i.day.slice(0,7).replace('-','')===d.month;
}
export function serviceKey(i:Service){return i.uuid+':'+i.n;}
export function readMixed(raw:unknown,s:MatchScope){
  const x=schema.parse(raw);
  scope(x,s);
  for(const ids of [x.services.map(serviceKey),x.banks.map(b=>b.line),(x.paymentBanks??[]).map(b=>b.line),x.accounts.map(a=>a.id),x.documents.map(d=>d.id),(x.active??[]).map(a=>a.packet)]){
    assert(new Set(ids).size===ids.length);
  }
  assert([...(x.paymentBanks??[]),...x.banks].every(b=>b.date.startsWith(s.year+'-')) &&
    x.services.every(i=>i.day.startsWith(s.year+'-') && cents(i.base)>0n &&
      cents(i.vat)===(cents(i.base)*BigInt(i.vatRate)+50n)/100n) &&
    !!x.pending===(x.history[0]?.step==='prepare') && (!x.pending || x.history[0]?.packet===x.pending.packet));
  for(const a of x.active??[]){
    assert(!a.detail.reverse && x.history.some(h=>h.step==='approve' && h.packet===a.packet && !h.detail.reverse &&
      h.detail.bank.line===a.detail.bank.line && serviceKey(h.detail.item)===serviceKey(a.detail.item)) &&
      !x.history.some(h=>h.step==='approve' && h.detail.reverse===a.packet));
  }
  for(const {item:i,bank:b,account:a,document:d,special} of [...x.history.map(h=>h.detail),...(x.active??[]).map(a=>a.detail),...(x.pending?[x.pending.detail]:[])]){
    assert(i.day.startsWith(s.year+'-') && matchingProof(i,d) && (special?
      special.banks[0]?.bank.line===b.line && special.banks[0].bank.amount===b.amount && special.services[0]?.account.id===a.id &&
      serviceKey(special.services[0].item)===serviceKey(i):matchingCharge(i,b)));
  }
  return x;
}
async function rpc(s:MatchScope,action:MatchStep|'list',fields:Record<string,unknown>){
  assert(canReadExerciseReports());
  const {data,error}=await withApprovalLock(action,()=>getRequiredSupabase().rpc('exercise_mixed_services',{
    p_company:s.company,p_year:s.year,p_action:action,p_data:{book:s.book,...fields}
  }));
  if(error?.code==='55P03') throw Error('El diario está ocupado. Actualiza los servicios y revisa el último acuse antes de reintentar.');
  assert(!error);
  return data;
}
export async function loadMixed(s:MatchScope){return readMixed(await rpc(s,'list',{}),s);}
export async function sendMixed(x:MixedState,action:MatchStep,reason:string,verified:boolean,choice?:MixedChoice){
  assert(mixedSteps(x).includes(action) && reason.trim().length>=12 && reason.length<=400 && (verified||action==='reject'));
  let fields:Record<string,unknown>={packet:x.pending?.packet};
  if(action==='prepare'){
    assert(choice);
    if('reverse' in choice){
      assert(x.active?.some(a=>a.packet===choice.reverse && !a.vatLocked && a.available));
      fields={reverse:choice.reverse};
    }else if('special' in choice){
      assert(validGroupChoice(x,choice));
      fields={invoice:choice.invoice,document:choice.document,special:choice.special};
    }else{
      const {invoice,n,line,expense,document}=choice;
      const i=x.services.find(v=>v.invoice===invoice && v.n===n);
      assert(i && x.accounts.some(a=>a.id===expense) && x.banks.some(b=>b.line===line && matchingCharge(i,b)) &&
        x.documents.some(d=>d.id===document && matchingProof(i,d)));
      fields={invoice,n,line,expense,document};
    }
  }
  const request=crypto.randomUUID();
  const ack=result.parse(await rpc(x,action,{...fields,reason,verified:action!=='reject',request,digest:x.digest,revision:x.revision}));
  scope(ack,x);
  assert(ack.revision===x.revision+1 && ack.step===action && ack.request===request &&
    ack.packet===(action==='prepare'?request:x.pending?.packet));
  return ack;
}

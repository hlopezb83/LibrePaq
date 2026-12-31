import {
  canSend, matchesReceipt, reviewRpc, reviewSteps, sameScope, step, type MatchScope, type MatchStep
} from './rebuild-fee-review';
import {z} from 'zod';
import {cents} from './rebuild-fx';

const guid=z.guid(),amount=z.string().regex(/^\d{1,14}\.\d{2}$/),at=z.iso.datetime({offset:true});
const doc=z.object({id:z.string().min(1),uuid:guid,day:z.iso.date(),issuer:z.string(),name:z.string(),base:amount,vat:amount,items:z.array(z.object({other:z.literal(true).optional()})).min(1)});
const distribution={vat8:amount.optional(),vat16:amount.optional()};
const detail=z.object({doc,...distribution,credit8:amount.optional(),credit16:amount.optional(),links:z.array(guid).min(1),credit:amount,expense:amount,checkedAt:at,
  treatment:z.enum(['credit','expense','partial','zero']),reverse:guid.optional()});
const header=z.object({company:z.string(),year:z.int(),book:guid,revision:z.int().nonnegative(),simulation:z.literal(true)});
const result=header.extend({step,packet:guid,request:guid});
const schema=header.extend({
  permission:z.enum(['read','review','prepare']),owner:z.boolean(),blocked:z.boolean(),digest:z.string().regex(/^[a-f0-9]{64}$/),
  options:z.array(z.object({doc,...distribution,mixedComplete:z.boolean().optional(),intact:z.boolean(),fresh:z.boolean(),complete:z.boolean(),checkedAt:at.nullable()})),
  decisions:z.array(z.object({packet:guid,detail,valid:z.boolean()})),
  history:z.array(z.object({packet:guid,request:guid,actor:guid,step,reason:z.string(),at,uuid:guid,credit:amount,expense:amount,reverse:z.boolean()})),
  pending:z.object({packet:guid,detail,reason:z.string(),stale:z.boolean(),mine:z.boolean()}).nullable()
});
export type VatState=z.infer<typeof schema>;
export type Treatment=z.infer<typeof detail>['treatment'];
export type VatChoice={invoice:string;treatment:Treatment;credit?:string;credit8?:string}|{reverse:string};

function assert(ok:unknown):asserts ok {
  if(!ok) throw Error('Verifica la autorización, la vigencia del XML y el saldo de IVA.');
}
export const vatSteps: (x: VatState) => MatchStep[] = reviewSteps;
export function amounts(t:Treatment,tax:string,partial?:string){
  const total=cents(tax);
  if((total===0n)!==(t==='zero') || (t!=='partial' && partial!==undefined)) return;
  if(t==='partial' && (!partial||!/^(0|[1-9]\d{0,11})\.\d{2}$/.test(partial))) return;
  const credit=t==='partial'?cents(partial!):t==='credit'?total:0n;
  if(t==='partial' && (credit<=0n || credit>=total)) return;
  return {credit,expense:total-credit};
}
type Rates=Pick<VatState['options'][number],'doc'|'vat8'|'vat16'>;
export const hasBothRates=(o:Rates)=>!!o.vat8 && !!o.vat16 && cents(o.vat8)>0n && cents(o.vat16)>0n;
export function splitCredit(o:Rates,credit:bigint,hint?:string){
  const total=cents(o.doc.vat);
  // Los dictámenes previos sólo conservaban el importe agregado.
  if((o.vat8===undefined)!==(o.vat16===undefined)) return;
  const tax8=cents(o.vat8??'0.00'),tax16=cents(o.vat16??o.doc.vat);
  if(tax8+tax16!==total) return;
  const needs=hasBothRates(o) && credit>0n && credit<total;
  if(needs!==(hint!==undefined) || (hint!==undefined && !/^(0|[1-9]\d{0,11})\.\d{2}$/.test(hint))) return;
  const credit8=hint!==undefined?cents(hint):tax16===0n?credit:credit===total?tax8:0n;
  const credit16=credit-credit8;
  if(credit8>=0n && credit8<=tax8 && credit16>=0n && credit16<=tax16) return {credit8,credit16};
  return;
}
export function readVat(raw:unknown,s:MatchScope){
  const x=schema.parse(raw);
  assert(sameScope(x,s));
  assert(x.options.every(o=>o.doc.day.startsWith(x.year+'-') && (!o.fresh || o.checkedAt) && (!o.intact || splitCredit(o,0n)) &&
    (!o.complete || o.mixedComplete || !o.doc.items.some(i=>i.other))) &&
    new Set(x.options.map(o=>o.doc.uuid)).size===x.options.length &&
    new Set(x.decisions.map(d=>d.detail.doc.uuid)).size===x.decisions.length &&
    !!x.pending===(x.history[0]?.step==='prepare') && (!x.pending || x.history[0]?.packet===x.pending.packet));
  for(const d of [...x.decisions.map(a=>a.detail),...(x.pending?[x.pending.detail]:[])]){
    const parts=amounts(d.treatment,d.doc.vat,d.treatment==='partial'?d.credit:undefined);
    assert(d.doc.day.startsWith(x.year+'-') && parts && parts.credit===cents(d.credit) && parts.expense===cents(d.expense));
    if([d.vat8,d.vat16,d.credit8,d.credit16].some(v=>v!==undefined)){
      const split=splitCredit(d,parts.credit,d.treatment==='partial' && hasBothRates(d)?d.credit8:undefined);
      assert(d.vat8 && d.vat16 && d.credit8 && d.credit16 && split &&
        split.credit8===cents(d.credit8) && split.credit16===cents(d.credit16));
    }
  }
  return x;
}
const rpc = reviewRpc('exercise_fee_vat', assert,
  'El diario está ocupado. Actualiza los dictámenes y revisa el último acuse antes de reintentar.');
export async function loadVat(s:MatchScope){return readVat(await rpc(s,'list',{}),s);}
export async function sendVat(x:VatState,action:MatchStep,reason:string,verified:boolean,choice?:VatChoice){
  assert(canSend(x,action,reason,verified));
  let fields:Record<string,unknown>={packet:x.pending?.packet};
  if(action==='prepare'){
    assert(choice);
    if('reverse' in choice){
      assert(x.decisions.some(d=>d.packet===choice.reverse));
      fields={reverse:choice.reverse};
    }else{
      const o=x.options.find(o=>o.doc.id===choice.invoice);
      assert(o && o.intact && o.complete && o.fresh && !x.decisions.some(d=>d.detail.doc.id===choice.invoice));
      const parts=amounts(choice.treatment,o.doc.vat,choice.credit);
      assert(parts && splitCredit(o,parts.credit,choice.credit8));
      fields={invoice:choice.invoice,treatment:choice.treatment,...(choice.credit?{credit:choice.credit}:{}),
        ...(choice.credit8?{credit8:choice.credit8}:{})};
    }
  }
  const request=crypto.randomUUID();
  const ack=result.parse(await rpc(x,action,{...fields,reason,verified:action!=='reject',request,digest:x.digest,revision:x.revision}));
  assert(matchesReceipt(x,ack,action,request));
  return ack;
}

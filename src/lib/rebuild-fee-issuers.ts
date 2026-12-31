import {
  canSend, matchesReceipt, reviewRpc, reviewSteps, sameScope, step, type MatchScope, type MatchStep
} from './rebuild-fee-review';
import {z} from 'zod';

const id=z.guid(),date=z.iso.date(),digest=z.string().regex(/^[a-f0-9]{64}$/);
const rfc=z.string().regex(/^[A-ZÑ&]{3}[0-9]{6}[A-Z0-9]{3}$/);
const account=z.object({bankId:id,bank:z.string().min(1),currency:z.enum(['MXN','USD']),
  last4:z.string().regex(/^[0-9]{4}$/),from:date,to:date,binding:digest});
const support=z.object({id,kind:z.literal('support'),label:z.string().min(1),month:z.int(),
  digest:z.string().regex(/^sha256:[a-f0-9]{64}$/)});
const detail=z.object({account,support,rfc,from:date,to:date,revoke:id.optional()});
const base=z.object({company:z.string().min(1),year:z.int(),book:id,simulation:z.literal(true),revision:z.int().nonnegative()});
const result=base.extend({step,request:id,packet:id});
const list=base.extend({
  permission:z.enum(['read','prepare','review']),owner:z.boolean(),blocked:z.boolean(),digest,
  accounts:z.array(account),documents:z.array(support),affected:z.int().nonnegative(),
  active:z.array(detail.extend({packet:id,valid:z.boolean()})),
  history:z.array(z.object({step,actor:id,packet:id,request:id,revision:z.int().positive(),
    at:z.iso.datetime({offset:true}),reason:z.string().min(12),detail})),
  pending:z.object({packet:id,detail,mine:z.boolean(),stale:z.boolean(),reason:z.string().min(12)}).nullable()
});
export type IssuerView=z.infer<typeof list>;
export type IssuerDetail=z.infer<typeof detail>;
export type IssuerInput={bankId:string;rfc:string;from:string;to:string;document:string}|{revoke:string};

function check(ok:unknown):asserts ok {
  if(!ok) throw Error('Revisa la cuenta bancaria, el soporte y los permisos del ejercicio.');
}
const unique=(values:string[])=>new Set(values).size===values.length;
function inYear(a:{from:string;to:string},year:number){
  return a.from.startsWith(year+'-') && a.to.startsWith(year+'-') && a.from<=a.to;
}
export function readIssuers(raw:unknown,s:MatchScope){
  const x=list.parse(raw);
  check(sameScope(x,s));
  check(x.history.length===x.revision && x.history.every((h,i)=>h.revision===x.revision-i) &&
    unique(x.history.map(h=>h.request)) && unique(x.accounts.map(a=>a.bankId)) &&
    unique(x.documents.map(d=>d.id)) && unique(x.active.map(a=>a.packet)) &&
    x.accounts.every(a=>inYear(a,x.year)) && x.documents.every(d=>Math.floor(d.month/100)===x.year) &&
    !!x.pending===(x.history[0]?.step==='prepare') && (!x.pending||x.pending.packet===x.history[0]?.packet));
  for(const a of x.active){
    check(!a.revoke && inYear(a,x.year) && a.from>=a.account.from && a.to<=a.account.to &&
      x.history.some(h=>h.step==='approve' && h.packet===a.packet && h.detail.rfc===a.rfc) &&
      (!a.valid || (x.accounts.some(b=>b.bankId===a.account.bankId && b.binding===a.account.binding) &&
        x.documents.some(d=>d.id===a.support.id && d.digest===a.support.digest))));
  }
  return x;
}
export const issuerSteps: (x: IssuerView) => MatchStep[] = reviewSteps;
export function issuerEligible(x:IssuerView,cmd:IssuerInput){
  if('revoke' in cmd)return x.active.some(a=>a.packet===cmd.revoke);
  const b=x.accounts.find(a=>a.bankId===cmd.bankId);
  return !!b && rfc.safeParse(cmd.rfc).success &&
    date.safeParse('20'+cmd.rfc.slice(3,5)+'-'+cmd.rfc.slice(5,7)+'-'+cmd.rfc.slice(7,9)).success &&
    x.documents.some(d=>d.id===cmd.document) && date.safeParse(cmd.from).success && date.safeParse(cmd.to).success &&
    b.from<=cmd.from && cmd.to<=b.to && cmd.from<=cmd.to &&
    !x.active.some(a=>a.account.bankId===cmd.bankId && a.from<=cmd.to && a.to>=cmd.from);
}
const rpc = reviewRpc('exercise_fee_issuers', check);
export async function loadIssuers(s:MatchScope){
  return readIssuers(await rpc(s,'list',{}),s);
}
export async function sendIssuer(x:IssuerView,action:MatchStep,reason:string,verified:boolean,cmd?:IssuerInput){
  check(canSend(x,action,reason,verified));
  const request=crypto.randomUUID();
  let payload:Record<string,unknown>;
  if(action==='prepare'){
    check(cmd && issuerEligible(x,cmd));
    payload='revoke' in cmd?{revoke:cmd.revoke}:
      {bankId:cmd.bankId,rfc:cmd.rfc,from:cmd.from,to:cmd.to,document:cmd.document};
  }else{
    check(x.pending);
    payload={packet:x.pending.packet};
  }
  const ack=result.parse(await rpc(x,action,{...payload,request,reason,verified:action!=='reject',
    revision:x.revision,digest:x.digest}));
  check(matchesReceipt(x,ack,action,request));
  return ack;
}

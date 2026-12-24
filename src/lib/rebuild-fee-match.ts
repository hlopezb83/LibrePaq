import {withApprovalLock} from './rebuild-approval';
import { z } from 'zod';
import { cents } from './rebuild-fx';
import { canReadExerciseReports } from './rebuild-year';
import { getRequiredSupabase } from './supabase';

const id=z.guid(),day=z.iso.date(),value=z.string().regex(/^\d{1,16}\.\d{2}$/),count=z.int().positive();
const digest=z.string().regex(/^[a-f0-9]{64}$/),text=z.string().min(1);
const fee=z.object({
  packet:id,day,vatRate:z.literal('8').optional(),vatLine:id.optional(),bankId:id.nullable(),bank:text.nullable(),label:text,line:id.nullable(),currency:z.enum(['MXN','USD']),
  amount:value,vat:value,amountMxn:value,vatMxn:value,document:id,
  digest:z.string().regex(/^sha256:[a-f0-9]{64}$/),valid:z.boolean()
});
const invoice=z.object({
  id:text,uuid:id,digest,day,issuer:text,name:text,folio:z.string(),base:value,vat:value,
  items:z.array(z.object({n:count,description:text,base:value,vat:value,other:z.literal(true).optional()})).min(1)
});
const step=z.enum(['prepare','approve','reject']);
const detail=z.object({invoice,items:z.array(z.object({n:count,fee})).min(1).max(100),issuerPacket:id.optional(),release:id.optional()});
const header=z.object({company:text,year:z.int(),book:id,revision:z.int().nonnegative(),simulation:z.literal(true)});
const response=header.extend({step,request:id,packet:id});
const state=header.extend({
  permission:z.enum(['prepare','review','read']),digest,owner:z.boolean(),blocked:z.boolean(),
  fees:z.array(fee),invoices:z.array(invoice),excluded:z.int().nonnegative(),watchPending:z.array(text),
  issuers:z.array(z.object({packet:id,bankId:id,rfc:text,from:day,to:day})).optional(),
  links:z.array(z.object({packet:id,detail,valid:z.boolean()})),
  history:z.array(z.object({step,actor:id,packet:id,request:id,revision:count,at:z.iso.datetime({offset:true}),
    reason:text,release:z.boolean(),uuid:id,count})),
  pending:z.object({packet:id,reason:text,detail,mine:z.boolean(),stale:z.boolean()}).nullable()
});
export type MatchScope={company:string;year:number;book:string};
export type MatchView=z.infer<typeof state>;
export type MatchDetail=z.infer<typeof detail>;
export type BankInvoice=z.infer<typeof invoice>;
export type MatchStep=z.infer<typeof step>;
export type Selection={packet:string;n:number};
const unique=(ids:string[])=>new Set(ids).size===ids.length;
function check(ok:unknown):asserts ok {
  if(!ok) throw Error('Revisa el cotejo, el libro activo y los permisos del despacho.');
}
function checkScope(x:MatchScope,s:MatchScope) {
  check(x.company===s.company && x.year===s.year && x.book===s.book);
}
export function totals(x:MatchView,d:BankInvoice,extra:Selection[]=[]){
  const used=x.links.filter(l=>l.detail.invoice.id===d.id && l.valid).flatMap(l=>l.detail.items);
  const fees=new Map(x.fees.map(f=>[f.packet,f]));
  const sums=new Map<number,{base:bigint;vat:bigint}>();
  for(const item of [...used,...extra.map(s=>({n:s.n,fee:fees.get(s.packet)}))]){
    const f=item.fee;
    check(f && f.valid);
    const prev=sums.get(item.n)??{base:0n,vat:0n};
    sums.set(item.n,{base:prev.base+cents(f.amountMxn),vat:prev.vat+cents(f.vatMxn)});
  }
  return d.items.map(i=>({...i,leftBase:cents(i.base)-(sums.get(i.n)?.base??0n),
    leftVat:cents(i.vat)-(sums.get(i.n)?.vat??0n)}));
}
export function issuerCovers(x:MatchView,d:BankInvoice,f:MatchView['fees'][number],packet?:string){
  if(!x.issuers) return !packet;
  const matches=x.issuers.filter(a=>a.rfc===d.issuer && a.bankId===f.bankId &&
    a.from<=d.day && d.day<=a.to && a.from<=f.day && f.day<=a.to);
  return matches.length===1 && (!packet||matches[0]!.packet===packet);
}
export function canAssign(x:MatchView,d:BankInvoice,items:Selection[]) {
  if(!items.length || items.length>100 || !unique(items.map(i=>i.packet))) return false;
  const used=new Set(x.links.flatMap(l=>l.detail.items.map(i=>i.fee.packet)));
  const accounts=new Set<string>();
  for(const item of items){
    const f=x.fees.find(f=>f.packet===item.packet),c=d.items.find(c=>c.n===item.n);
    if(!f?.valid || !f.bankId || !f.bank || !f.line || !c || c.other || used.has(f.packet) || f.day.slice(0,7)!==d.day.slice(0,7)) return false;
    if(!issuerCovers(x,d,f)) return false;
    accounts.add(f.bankId);
    const diff=cents(f.vatMxn)*cents(c.base)-cents(f.amountMxn)*cents(c.vat);
    if(2n*(diff<0n?-diff:diff)>cents(c.base)) return false;
  }
  if(accounts.size!==1 || x.links.some(l=>l.detail.items.some(i=>
    (accounts.has(i.fee.bankId??'') && l.detail.invoice.issuer!==d.issuer && (!x.issuers||l.detail.invoice.day===d.day)) ||
    (l.detail.invoice.uuid.toUpperCase()===d.uuid.toUpperCase() && (!l.valid ||
      l.detail.invoice.digest!==d.digest || !accounts.has(i.fee.bankId??'')))))) return false;
  return totals(x,d,items).every(i=>i.leftVat>=0n && i.leftBase>=i.leftVat);
}
export function matchSteps(x:MatchView):MatchStep[]{
  if(x.pending){
    if(x.permission!=='review'||x.pending.mine) return [];
    return x.blocked||x.pending.stale?['reject']:['approve','reject'];
  }
  return !x.owner && !x.blocked && x.permission==='prepare'?['prepare']:[];
}
export function readFees(raw:unknown,s:MatchScope) {
  const x=state.parse(raw);
  checkScope(x,s);
  check(x.history.length===x.revision && x.history.every((e,i)=>e.revision===x.revision-i) &&
    unique(x.fees.map(f=>f.packet)) && unique(x.invoices.map(d=>d.id)) &&
    unique(x.invoices.map(d=>d.uuid.toUpperCase())) && unique(x.links.map(l=>l.packet)) &&
    unique(x.links.flatMap(l=>l.detail.items.map(i=>i.fee.packet))) &&
    x.fees.every(f=>f.day.startsWith(x.year+'-') && cents(f.amountMxn)>0n) &&
    !!x.pending===(x.history[0]?.step==='prepare'));
  for(const d of x.invoices){
    check(d.day.startsWith(x.year+'-') && d.items.some(c=>!c.other) && d.items.every((c,i)=>c.n===i+1 && cents(c.base)>0n));
    for(const k of ['base','vat'] as const) check(cents(d[k])===d.items.reduce((sum,c)=>sum+cents(c[k]),0n));
    check(totals(x,d).every(c=>c.leftVat>=0n && c.leftBase>=c.leftVat));
  }
  for(const l of x.links) if(l.valid){
    check((!x.issuers || !!l.detail.issuerPacket) && x.invoices.some(d=>JSON.stringify(d)===JSON.stringify(l.detail.invoice)) &&
      l.detail.items.every(i=>issuerCovers(x,l.detail.invoice,i.fee,l.detail.issuerPacket)) &&
      l.detail.items.every(i=>x.fees.some(f=>f.valid && JSON.stringify(f)===JSON.stringify(i.fee))
        && l.detail.invoice.items.some(c=>!c.other && c.n===i.n)));
  }
  if(x.pending){
    const {packet,stale,detail:d}=x.pending;
    check(x.history[0]?.packet===packet && x.history[0].uuid===d.invoice.uuid);
    if(!stale){
      if(d.release) check(x.links.some(l=>l.packet===d.release && JSON.stringify({...l.detail,release:d.release})===JSON.stringify(d)));
      else check(x.invoices.some(i=>JSON.stringify(i)===JSON.stringify(d.invoice)) &&
        d.items.every(i=>x.fees.some(f=>JSON.stringify(f)===JSON.stringify(i.fee))) &&
        canAssign(x,d.invoice,d.items.map(i=>({n:i.n,packet:i.fee.packet}))));
    }
  }
  return x;
}
async function rpc(s:MatchScope,action:MatchStep|'list',extra:Record<string,unknown>) {
  check(canReadExerciseReports());
  const {data,error}=await withApprovalLock(action,()=>getRequiredSupabase().rpc('exercise_fees',{
    p_company:s.company,p_year:s.year,p_action:action,p_data:{book:s.book,...extra}
  }));
  check(!error);
  return data;
}
export async function loadFees(s:MatchScope){
  return readFees(await rpc(s,'list',{}),s);
}
export async function sendMatch(x:MatchView,action:MatchStep,reason:string,verified:boolean,cmd?:{
  invoice:string;items:Selection[]
}|{release:string}) {
  check(matchSteps(x).includes(action) && reason.trim().length>=12 && reason.length<=400 &&
    (action==='reject'||verified));
  const request=crypto.randomUUID();
  let data:Record<string,unknown>;
  if(action==='prepare'){
    check(cmd);
    if('release' in cmd){
      check(x.links.some(l=>l.packet===cmd.release));
      data={release:cmd.release};
    } else {
      const d=x.invoices.find(i=>i.id===cmd.invoice);
      check(d && canAssign(x,d,cmd.items));
      data={invoice:d.id,items:cmd.items.map(({n,packet})=>({n,packet}))};
    }
  } else {
    check(x.pending);
    data={packet:x.pending.packet};
  }
  const result=response.parse(await rpc(x,action,{...data,request,reason,verified:action!=='reject',
    digest:x.digest,revision:x.revision}));
  checkScope(result,x);
  check(result.revision===x.revision+1 && result.request===request &&
    result.packet===(action==='prepare'?request:x.pending?.packet) && result.step===action);
  return result;
}

import {checkDiaryRevision} from './rebuild-approval';
import {outflowTotal,sameStatement,pairAmounts} from './rebuild-bank-pair';
import { z } from 'zod';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { standaloneSchema,type StandaloneChoice,previewSchema,foreignSchema,valuationSchema,verifyEntry,type PostingList,type DocumentChoice,type PortfolioChoice } from './rebuild-posting';
import { cents,validRate } from './rebuild-fx';
import { checkFeeSplit, reservedFeeAccount, sameFee, type FeeChoice } from './rebuild-payment-fee';

const category=z.enum(['deferred','credit','payment','paid']);
export type Category=z.infer<typeof category>;
const bankOption=z.object({line:z.guid(),clearing:z.string().min(1),label:z.string().min(1)});
export type BankOption=z.infer<typeof bankOption>;
const item=z.object({id:z.string().min(1),uuid:z.string(),foreign:z.boolean(),
  kind:category.optional(),relation:z.string().nullish(),
  direction:z.enum(['RECIBIDO','EMITIDO']),name:z.string(),folio:z.string(),date:z.iso.date(),
  currency:z.string(),total:z.string(),warning:z.string().nullable()});
export type Candidate=z.infer<typeof item>;
export type Proposal=z.infer<typeof previewSchema>;
const failure='Actualiza el diario y verifica el documento, la moneda y los auxiliares de impuestos pendientes.';

async function consult(x:PostingList,query:{choice:DocumentChoice|PortfolioChoice}|{search:string;offset:number;kind:Category|'all'|'foreign'}|{document:string;kind?:'foreign'}|{kind:'standalone'}) {
  if(!isCloudBackendActive() || isGuestDemoMode() || x.permission!=='prepare' || x.closed || x.pending ||
    x.alerts.length || x.owner || x.valued) throw Error(failure);
  const {run,book,revision,generation,digest}=x;
  const scope={run,book,revision,generation,digest};
  const {data,error}=await getRequiredSupabase().rpc('exercise_documents',{
    p_company:x.company,p_year:x.year,p_data:{...scope,...query}
  });
  checkDiaryRevision(error);
  if(error || !data || Object.entries(scope).some(([k,v])=>Reflect.get(Object(data),k)!==v)) throw Error(failure);
  return data;
}
export async function candidates(x:PostingList,search:string,offset:number,kind:Category|'all'='all') {
  if(!Number.isSafeInteger(offset) || offset<0 || search.length>100) throw Error(failure);
  const {items}=z.object({items:z.array(item).max(26)}).parse(await consult(x,{search,offset,kind}));
  if(items.some(d=>!d.date.startsWith(x.year+'-') || (kind!=='all' && d.kind!==kind)) ||
    new Set(items.map(d=>d.id)).size!==items.length) throw Error(failure);
  return items;
}
export async function bankOptions(x:PostingList,d:Candidate) {
  if(d.warning || (d.kind!=='payment' && d.kind!=='paid')) throw Error(failure);
  const response=z.object({document:z.literal(d.id),options:z.array(bankOption)}).parse(await consult(x,{document:d.id}));
  if(new Set(response.options.map(o=>o.line)).size!==response.options.length) throw Error(failure);
  return response.options;
}
export function usableAccounts(x:PostingList,d:Candidate,side:'operation'|'counter') {
  const purchase=d.direction==='RECIBIDO';
  return x.accounts.filter(a=>{
    if(a.bank!==false || !a.type || reservedFeeAccount(a)) return false;
    const code=a.group?.split('.')[0]??'';
    if(side==='counter') return a.currency===d.currency && (purchase ? a.type==='PASIVO' && code==='201' :
      a.type==='ACTIVO' && code==='105');
    return a.currency==='MXN' && (purchase ? ['GASTOS','COSTOS','ACTIVO'].includes(a.type) &&
      !['101','102','103','104','105','113','118','119'].includes(code) : a.type==='INGRESOS');
  });
}
export async function documentPlan(x:PostingList,d:Candidate,choice:DocumentChoice) {
  const k=d.kind??'deferred';
  if(d.id!==choice.id || d.warning || ('operation' in choice)!==(k==='deferred' || k==='paid') ||
    ('counter' in choice)!==(k==='deferred') || ('line' in choice)!==(k==='payment' || k==='paid') ||
    ('operation' in choice && !usableAccounts(x,d,'operation').some(a=>a.id===choice.operation)) ||
    ('counter' in choice && !usableAccounts(x,d,'counter').some(a=>a.id===choice.counter))) throw Error(failure);
  const {plan}=z.object({plan:previewSchema}).parse(await consult(x,{choice}));
  const s=plan.source;
  const a=plan.settlement;
  if(!verifyEntry(x,plan) || s.id!==d.id || s.uuid!==d.uuid || (a?.kind==='group'?'payment':a?.kind??'deferred')!==k ||
    (k!=='payment' && (d.total!==s.total || d.date!==plan.date || d.currency!==plan.currency)) ||
    s.foreign!==d.foreign || s.direction!==d.direction || s.name!==d.name || s.folio!==d.folio ||
    ('operation' in choice && plan.lines[0]?.account!==choice.operation) ||
    ('counter' in choice && (plan.lines[1]?.account!==choice.counter || plan.lines[1]?.nominal!==s.total)) ||
    (a && a.kind!=='paid' && a.kind!=='group' && a.kind!=='standalone' && d.relation && a.invoice.toUpperCase()!==d.relation.toUpperCase()) ||
    ('line' in choice && (!a || a.kind==='credit' || a.line!==choice.line || a.clearing!==choice.clearing))) throw Error(failure);
  return plan;
}

const value=z.string().regex(/^\d{1,16}(?:\.\d{1,2})?$/);
const invoice=item.extend({kind:z.literal('foreign'),foreign:z.literal(true),direction:z.literal('RECIBIDO'),
  total:value,balance:value,currency:z.enum(['MXN','USD'])});
const transfer=bankOption.extend({date:z.iso.date(),nominal:value,rate:z.string().refine(validRate),mxn:value,
  currency:z.enum(['MXN','USD'])});
const outflow=transfer.extend({statement:z.guid(),version:z.int().min(2),support:z.string()});
export type FeeOutflow=z.infer<typeof outflow>;
export async function availableFeeOutflows(x:PostingList) {
  const {options}=z.object({options:z.array(outflow)}).parse(await consult(x,{kind:'standalone'}));
  if(new Set(options.map(l=>l.line)).size!==options.length ||
    options.some(l=>!l.date.startsWith(x.year+'-')||cents(l.nominal)<=0n)) throw Error(failure);
  return options;
}
export async function standalonePlan(x:PostingList,b:FeeOutflow,choice:StandaloneChoice,vat?:FeeOutflow) {
  const {plan}=z.object({plan:standaloneSchema}).parse(await consult(x,{choice}));
  const a=plan.settlement;
  if(!!choice.confirmVatDate!==!!(vat && vat.date!==b.date) ||
    !!choice.confirmVatDate!==!!a.bankDate || choice.vatLine!==vat?.line || a.vatBank?.line!==vat?.line ||
    (vat && (!sameStatement(b,vat) || !pairAmounts(b.nominal,vat.nominal,a.fee) ||
      !Object.entries(vat).every(([k,v])=>Reflect.get(a.vatBank!,k)===v))) ||
    !verifyEntry(x,plan) || !sameFee(a.fee,choice.fee) || b.line!==a.line || b.clearing!==a.clearing ||
    b.statement!==a.statement || b.version!==a.version || b.support!==a.support || b.date!==(a.bankDate??plan.date) ||
    b.currency!==a.bankCurrency || b.rate!==a.bankRate || cents(outflowTotal(b,vat))!==cents(a.bankAmount) ||
    cents(b.mxn)+cents(vat?.mxn??'0')!==cents(a.paidMxn)) throw Error(failure);
  return plan;
}
export type Invoice=z.infer<typeof invoice>;
export type Transfer=z.infer<typeof transfer>;
export async function openInvoices(x:PostingList,search:string,offset:number) {
  if(!Number.isSafeInteger(offset) || offset<0 || search.length>100) throw Error(failure);
  const {items}=z.object({items:z.array(invoice).max(26)}).parse(await consult(x,{search,offset,kind:'foreign'}));
  if(items.some(i=>i.warning || !i.date.startsWith(x.year+'-') || cents(i.balance)<=0n || cents(i.balance)>cents(i.total)) ||
    new Set(items.map(i=>i.id)).size!==items.length) throw Error(failure);
  return items;
}
export async function availableTransfers(x:PostingList,d:Invoice) {
  const {options}=z.object({document:z.literal(d.id),options:z.array(transfer)})
    .parse(await consult(x,{document:d.id,kind:'foreign'}));
  if(options.some(o=>!o.date.startsWith(x.year+'-') || o.date<d.date || cents(o.nominal)<=0n) ||
    new Set(options.map(o=>o.line)).size!==options.length) throw Error(failure);
  return options;
}
export async function payForeign(x:PostingList,d:Invoice,t:Transfer,applied:string,fee?:FeeChoice) {
  if(!value.safeParse(applied).success || cents(applied)<=0n || cents(applied)>cents(d.balance)) throw Error(failure);
  if(fee && !checkFeeSplit({amount:t.nominal,currency:t.currency,rate:t.rate},fee)) throw Error(failure);
  const choice={id:d.id,line:t.line,clearing:t.clearing,applied,...(fee?{fee}:{})};
  const {plan}=z.object({plan:foreignSchema}).parse(await consult(x,{choice}));
  const a=plan.settlement,s=plan.invoiceSource;
  if(!verifyEntry(x,plan) || !sameFee(a.fee,fee) || s.id!==d.id || s.uuid!==d.uuid || s.name!==d.name || s.folio!==d.folio ||
    d.currency!==plan.currency || cents(s.total)!==cents(d.total) || cents(a.before)!==cents(d.balance) ||
    cents(a.amount)!==cents(applied) || t.line!==a.line || t.clearing!==a.clearing || t.date!==plan.date ||
    t.currency!==a.bankCurrency || Number(t.rate)!==Number(a.bankRate) ||
    cents(t.nominal)!==cents(a.bankAmount) || cents(t.mxn)!==cents(a.paidMxn)) throw Error(failure);
  return {choice,plan};
}
export async function valuePortfolio(x:PostingList,rate:string) {
  if(!validRate(rate) || x.valuationIssue || !x.valuationDue || x.taxAlerts?.length) throw Error(failure);
  const choice={valuation:x.year+'-12-31',rate};
  const {plan}=z.object({plan:valuationSchema}).parse(await consult(x,{choice}));
  if(!verifyEntry(x,plan) || plan.date!==choice.valuation || plan.valuation.rate!==rate) throw Error(failure);
  return {choice,plan};
}

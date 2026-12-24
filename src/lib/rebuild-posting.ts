import { checkDiaryRevision, withApprovalLock } from './rebuild-approval';
import { pairAmounts } from './rebuild-bank-pair';
import { z } from 'zod';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { type RebuildWorkspace } from './rebuild-workspace';
import { cents, mxnCents, validRate } from './rebuild-fx';
import { verifyPortfolio } from './rebuild-portfolio';
import { reservedFeeAccount, verifyFee } from './rebuild-payment-fee';
import { selection, portfolioChoice, previewSchema, foreignSchema, standaloneSchema, valuationSchema, result, list, type PostingList, type PostingStep, type JournalLine, type PostingCommand } from './rebuild-posting-schema';
export { type StandaloneChoice, type PortfolioChoice, type DocumentChoice, previewSchema, foreignSchema, standaloneSchema, valuationSchema, type PostingList, type PostingKind, type PostingStep, type JournalLine, type PostingCommand } from './rebuild-posting-schema';

function ensure(value:unknown): asserts value {
  if(!value) throw Error('Actualiza el diario y verifica el libro vigente, el soporte y las autorizaciones.');
}
export function readPosting(w:RebuildWorkspace,value:unknown) {
  const parsed=list.safeParse(value);
  ensure(parsed.success);
  const x=parsed.data;
  ensure(w.yearEnabled && w.frozen && w.model && x.company===w.company && x.year===w.year &&
    x.book===w.activeBook && x.run===w.model.run && x.generation===w.generation && x.permission===w.permission &&
    (w.recovery ? x.kind==='C' : x.kind==='B' && x.book===w.model.books.draft.id) &&
    x.closed===!!x.nextBook && x.history.length===x.revision &&
    x.history.every((h,i)=>h.revision===x.revision-i) &&
    new Set(x.accounts.map(a=>a.id)).size===x.accounts.length);
  const p=x.pending;
  if (p) {
    ensure(!x.closed && x.history[0]?.packet===p.request && x.history[0].step===p.step && x.history[0].kind===p.kind);
    if(p.kind==='recover') ensure(x.kind==='B' && p.detail.basis===w.model.books.snapshot.id &&
      p.detail.changes?.length && p.detail.carry?.length && p.detail.changes.every(c=>p.detail.carry!.includes(c.packet)));
    else ensure(p.detail.lines && p.detail.date?.startsWith(w.year+'-') && p.detail.period &&
      (p.kind==='entry' ? (p.detail.lines.length>=2 || !!p.detail.valuation) : p.detail.period===13 && p.detail.gain!==undefined) &&
      (p.kind==='close' ? p.detail.lines.every(l=>x.accounts.some(a=>a.id===l.account)) : verifyEntry(x,p.detail)));
  }
  return x;
}
export function postingSteps(x:PostingList):PostingStep[] {
  if (x.closed || x.permission==='read') return [];
  const p=x.pending;
  if(!p) return !x.alerts.length && x.permission==='prepare' && !x.owner ? ['prepare'] : [];
  if(x.permission!=='review') return [];
  if(p.detail.restricted || x.alerts.length || (x.taxAlerts?.length && (p.kind!=='entry'||p.detail.valuation)) ||
    (x.valuationDue && p.kind==='close') || (x.valued && p.kind==='entry')) return ['reject'];
  if(p.kind==='entry' || (p.step==='review' && x.owner)) return ['approve','reject'];
  return x.owner || p.step==='review' ? ['reject'] : ['review','reject'];
}
// El pago cancela la cuenta transitoria al TC del día y la cartera al TC histórico.
// Los impuestos y la diferencia cambiaria ya están expresados en pesos.
function verifyPayment(d:z.infer<typeof previewSchema>) {
  const a=d.settlement;
  const [transit,account,...adjustments]=d.lines;
  if(a?.kind!=='payment' || !transit || !account || d.source.foreign) return false;
  const incoming=d.source.direction==='EMITIDO';
  const day=cents(a.paidMxn),book=cents(a.bookAmount);
  if(cents(incoming?transit.debit:transit.credit)!==day || cents(incoming?account.credit:account.debit)!==book ||
     cents(a.vat)<cents(a.withheldVat) || cents(a.bookVat)<cents(a.bookWithheldVat)) return false;
  const difference=(day-cents(a.vat)+cents(a.withheldVat))-(book-cents(a.bookVat)+cents(a.bookWithheldVat));
  if(cents(a.fx)!==(incoming?difference:-difference)) return false;
  if(d.currency==='MXN') return day===book && difference===0n && d.lines.every(l=>!l.nominal && !l.rate);
  return [transit,account].every(l=>l.nominal && cents(l.nominal)===cents(a.amount) && l.rate) &&
    transit.rate===d.rate && adjustments.every(l=>!l.nominal && !l.rate);
}
export function verifyEntry(x:PostingList,d:NonNullable<PostingList['pending']>['detail']) {
  if(!d.lines || !d.date?.startsWith(x.year+'-') ||
    (d.period===13 ? d.date!==x.year+'-12-31' : Number(d.date.slice(5,7))!==d.period)) return false;
  if(d.restricted) return !d.source && !d.invoiceSource && !d.settlement && !d.valuation &&
    d.lines.every(l=>x.accounts.some(a=>a.id===l.account && a.bank===false)) &&
    d.lines.reduce((total,l)=>total+cents(l.debit)-cents(l.credit),0n)===0n;
  if(d.settlement?.kind==='standalone') {
    const a=d.settlement,l=d.lines[0],acc=x.accounts.find(v=>v.id===l?.account);
    return standaloneSchema.safeParse(d).success && !!acc && !!l && !d.source && !d.invoiceSource && !d.valuation &&
      (!a.bankDate || (a.vatBank && a.bankCurrency==='MXN' && a.bankDate!==a.vatBank.date &&
        a.bankDate.slice(0,7)===a.vatBank.date.slice(0,7))) &&
      (!a.vatBank || (a.vatBank.line!==a.line && a.vatBank.statement===a.statement &&
        a.vatBank.support===a.support && a.vatBank.version===a.version && a.vatBank.currency===a.bankCurrency &&
        (a.bankDate && a.bankDate>a.vatBank.date?a.bankDate:a.vatBank.date)===d.date && a.vatBank.clearing!==a.clearing && a.vatBank.account===l.account &&
        Number(a.vatBank.rate)===Number(a.bankRate) && cents(a.vatBank.mxn)===cents(a.fee.vatMxn) &&
        pairAmounts(a.fee.amount,a.vatBank.nominal,a.fee))) &&
      d.currency===a.bankCurrency && d.rate===a.bankRate && a.support!==a.fee.digest &&
      (acc.currency==='USD'?l.rate===a.bankRate && !!l.nominal && cents(l.nominal)===cents(a.bankAmount)
        : acc.currency==='MXN' && !l.rate && !l.nominal) && !d.lines.slice(1).some(t=>t.nominal||t.rate) &&
      new Set(d.lines.map(t=>t.account)).size===d.lines.length &&
      d.lines.every(t=>x.accounts.some(v=>v.id===t.account && v.bank===false) && (cents(t.debit)>0n)!==(cents(t.credit)>0n)) &&
      cents(l.credit)===cents(a.paidMxn) && verifyFee({amount:a.bankAmount,currency:a.bankCurrency,rate:a.bankRate},
        a.fee,d.lines,x.accounts,true);
  }
  if(d.valuation || d.invoiceSource || d.settlement?.kind==='group' || d.settlement?.kind==='foreign') {
    const schema=d.valuation?valuationSchema:d.invoiceSource?foreignSchema:previewSchema;
    return schema.safeParse(d).success && verifyPortfolio(x,d);
  }
  if(d.source || d.settlement) {
    const parsed=previewSchema.safeParse(d);
    if(!parsed.success) return false;
    if(d.settlement?.kind==='payment') {
      if(!verifyPayment(parsed.data)) return false;
    } else {
      const counterpart=d.lines[1];
      if(!counterpart?.nominal || cents(counterpart.nominal)!==cents(parsed.data.source.total)) return false;
    }
  }
  if(!d.currency) return !d.rate && d.lines.every(l=>!l.nominal) && canPost(d.lines,x);
  const fx=d.rate;
  if(!fx || !validRate(fx) || (d.currency==='MXN' && Number(fx)!==1)) return false;
  if(d.source && mxnCents(d.source.total,fx)!==cents(d.source.totalMxn)) return false;
  const applied=d.settlement;
  if(applied && (!d.source || cents(applied.amount)<=0n || cents(applied.bookAmount)<=0n ||
      cents(applied.amount)!==cents(d.source.total) || cents(applied.before)-cents(applied.amount)!==cents(applied.after) ||
      (applied.kind==='paid' && (cents(applied.after)!==0n || applied.invoice!==d.source.uuid)) ||
      cents(applied.kind==='payment'?applied.paidMxn:applied.bookAmount)!==cents(d.source.totalMxn))) return false;
  let usd=0n,mxn=0n;
  for(const l of d.lines) {
    const a=x.accounts.find(a=>a.id===l.account);
    if(!a || a.bank!==false || (!d.source && a.currency!==d.currency) ||
       (cents(l.debit)>0n)===(cents(l.credit)>0n)) return false;
    if(l.rate && applied?.kind!=='payment' && l.rate!==fx) return false;
    if(l.nominal){
      if(mxnCents(l.nominal,l.rate??fx)!==cents(l.debit)+cents(l.credit)) return false;
      usd+=(cents(l.debit)>0n?1n:-1n)*cents(l.nominal);
    } else if(applied?.kind!=='payment' || l.rate) return false;
    mxn+=cents(l.debit)-cents(l.credit);
  }
  return usd===0n && mxn===0n && new Set(d.lines.map(l=>l.account)).size===d.lines.length;
}
export function canPost(lines:JournalLine[],x:PostingList,fx?:string) {
  return (fx===undefined || validRate(fx)) && lines.length>=2 && lines.length<=100 &&
    new Set(lines.map(l=>l.account)).size===lines.length &&
    lines.every(l=>!l.nominal && !l.rate && x.accounts.some(a=>a.id===l.account && !a.bank &&
      (fx===undefined ? a.selectable : a.currency==='USD' && a.bank===false)) &&
      [l.debit,l.credit].every(m=>/^(0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(m)) &&
      ((cents(l.debit)>0n)!==(cents(l.credit)>0n)) && (!fx || [l.debit,l.credit].every(m=>
        cents(m)===0n || (mxnCents(m,fx)>0n && mxnCents(m,fx)<=999999999999999n)))) &&
    (!fx || lines.reduce((s,l)=>s+mxnCents(l.debit,fx)-mxnCents(l.credit,fx),0n)===0n) &&
    lines.reduce((s,l)=>s+cents(l.debit)-cents(l.credit),0n)===0n;
}
export async function loadPosting(w:RebuildWorkspace) {
  ensure(isCloudBackendActive() && !isGuestDemoMode() && w.frozen && w.yearEnabled);
  const {data,error}=await getRequiredSupabase().rpc('exercise_posting',{
    p_company:w.company,p_year:w.year,p_action:'list',p_data:{}
  });
  checkDiaryRevision(error);
  ensure(!error);
  return readPosting(w,data);
}
export async function confirmPosting(w:RebuildWorkspace,view:PostingList,cmd:PostingCommand) {
  ensure(isCloudBackendActive() && !isGuestDemoMode());
  const x=readPosting(w,view);
  const {step,request}=cmd;
  const reason=cmd.reason.trim();
  ensure(postingSteps(x).includes(step) && z.guid().safeParse(request).success && reason.length>=12 && reason.length<=400);
  const p_data:Record<string,unknown>={run:x.run,generation:x.generation,revision:x.revision,book:x.book,
    digest:x.digest,request,reason};
  if(cmd.step==='prepare'){
    ensure(w.documents.some(d=>d.id===cmd.document && d.kind==='support' && Math.floor(d.month/100)===w.year &&
      (cmd.kind==='entry' || d.month===w.year*100+12)));
    ensure(cmd.kind!=='recover' || x.recoverable);
    ensure(!(cmd.kind==='close' && x.valuationDue) && !(cmd.kind==='entry' && x.valued));
    Object.assign(p_data,{kind:cmd.kind,document:cmd.document});
    if(cmd.kind!=='entry') ensure(!x.taxAlerts?.length);
    else if('choice' in cmd) {
      const c=cmd.choice;
      ensure(selection.safeParse(c).success || portfolioChoice.safeParse(c).success);
      if('valuation' in c) ensure(x.valuationDue && !x.valuationIssue && !x.taxAlerts?.length &&
        c.valuation===x.year+'-12-31' && w.documents.some(d=>d.id===cmd.document && d.month===w.year*100+12));
      if('applied' in c) ensure(cents(c.applied)>0n && (!c.fee || (c.fee.document!==cmd.document &&
        w.documents.some(d=>d.id===c.fee?.document && d.kind==='support' && Math.floor(d.month/100)===w.year))));
      if('standalone' in c) ensure(c.fee.document!==cmd.document &&
        w.documents.some(d=>d.id===c.fee.document && d.kind==='support' && Math.floor(d.month/100)===w.year));
      if('operation' in c) ensure(x.accounts.some(a=>a.id===c.operation && a.bank===false && !reservedFeeAccount(a)));
      if('counter' in c) ensure(c.operation!==c.counter && x.accounts.some(a=>a.id===c.counter && a.bank===false));
      p_data.choice=cmd.choice;
    } else {
      ensure(cmd.lines.every(l=>!x.accounts.some(a=>a.id===l.account && reservedFeeAccount(a))) &&
        z.iso.date().safeParse(cmd.date).success && cmd.date.startsWith(w.year+'-') &&
        (cmd.period===13 ? cmd.date===w.year+'-12-31' : Number(cmd.date.slice(5,7))===cmd.period) && canPost(cmd.lines,x,cmd.rate));
      if(cmd.rate) p_data.rate=cmd.rate;
      Object.assign(p_data,{date:cmd.date,period:cmd.period,lines:cmd.lines});
    }
  } else p_data.packet=x.pending!.request;
  const {data,error}=await withApprovalLock(step,()=>getRequiredSupabase().rpc('exercise_posting',{p_company:w.company,p_year:w.year,p_action:step,p_data}));
  const parsed=result.safeParse(data);
  checkDiaryRevision(error);
  ensure(!error && parsed.success);
  const r=parsed.data;
  const recovering=step==='approve' && x.pending?.kind==='recover';
  ensure(r.request===request && r.step===step && r.packet===(x.pending?.request??request) &&
    r.kind===(cmd.step==='prepare'?cmd.kind:x.pending?.kind) && r.run===x.run && r.revision===x.revision+1 &&
    r.company===x.company && r.year===x.year && r.generation===x.generation+(recovering?1:0) &&
    (recovering ? r.book!==x.book && r.book!==w.model?.books.snapshot.id : r.book===x.book));
  return r;
}

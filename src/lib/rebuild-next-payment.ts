import { yearTransferChoice, yearTransferDetail, verifyYearTransferChoice } from './rebuild-year-transfer';
import { refundChoice, refundDetail, verifyRefundChoice } from './rebuild-refunds';
import { transitDetail, transferChoice, verifyTransferChoice } from './rebuild-bank-transfer';
import { outflowAmount, outflowTotal, pairAmounts, sameStatement } from './rebuild-bank-pair';
import { z } from 'zod';
import { cents, mxnCents, validRate } from './rebuild-fx';
import { checkFeeSplit, exactCharge, feeChoice, feeDetail, feeNet } from './rebuild-payment-fee';
import { type NextDiary, type NextDetail } from './rebuild-next';
import { check, unique } from './rebuild-next-payment-check';
export { verifyPayment } from './rebuild-next-payment-check';

const id=z.string().min(1),currency=z.enum(['MXN','USD']);
const rate=z.string().refine(validRate);
const amount=z.string().regex(/^\d{1,16}(?:\.\d{1,2})?$/);
const signed=z.string().regex(/^-?\d{1,16}(?:\.\d{1,2})?$/);
const digest=z.string().regex(/^[0-9a-f]{64}$/);
const source=z.object({line:z.guid(),statement:z.guid(),version:z.int().min(2)});
export const bank=source.extend({account:z.guid(),date:z.iso.date(),currency,amount:signed,label:id,
  support:z.string().regex(/^sha256:[a-f0-9]{64}$/),bankId:z.guid(),previous:z.guid(),hash:digest});
const invoice=z.object({id,invoice:id,account:z.guid(),foreign:z.boolean(),direction:z.enum(['EMITIDO','RECIBIDO']),
  name:z.string(),folio:z.string(),sourceYear:z.int(),sourceVersion:z.enum(['B','C']),sourceBook:z.guid(),
  sourcePacket:z.guid(),sourceSupport:z.guid(),sourceHash:digest,currency,rate,closingRate:rate,original:amount,
  opening:amount,openingMxn:amount,balance:amount,bookBalance:amount,partial:z.int().nonnegative(),lastDate:z.iso.date()});
const receipt=z.object({id,uuid:z.guid(),name:z.string(),folio:z.string()});
export const paymentFields={
  bankLines:z.array(bank),portfolio:z.array(invoice),
  receipts:z.array(receipt.extend({date:z.iso.date(),currency,amount,rate,incoming:z.boolean()}))
};
const gross=z.string().regex(/^(0|[1-9]\d{0,12})(?:\.\d{1,2})?$/).refine(n=>/[1-9]/.test(n));
const paymentChoice=z.union([
  transferChoice,refundChoice,yearTransferChoice,
  source.extend({rep:id}).strict(),
  source.extend({standalone:z.literal(true),vatLine:z.guid().optional(),confirmVatDate:z.literal(true).optional(),rate,fee:feeChoice}).strict(),
  source.extend({rate,fee:feeChoice.optional(),allocations:z.array(z.strictObject({invoice:id,amount:gross,paid:gross})).min(1).max(50)}).strict()
]);
export type PaymentChoice=z.infer<typeof paymentChoice>;
export type PaymentBank=z.infer<typeof bank>;
export const payment=z.object({
  yearTransfer:yearTransferDetail.optional(),refund:refundDetail.optional(),transit:transitDetail.optional(),
  fee:feeDetail.optional(),vatBank:bank.optional(),splitDates:z.literal(true).optional(),
  kind:z.enum(['rep','foreign','standalone','transfer','refund']),bank,targetBank:bank.optional(),rep:receipt.extend({hash:digest}).optional(),incoming:z.boolean(),currency,
  rate,amount,paidMxn:amount,fx:signed,
  items:z.array(z.object({invoice:id,amount,before:amount,after:amount,partial:z.int().positive(),
    paid:amount.optional(),currency:currency.optional(),account:z.guid().optional(),bookAmount:amount,bookRate:rate,
    paidMxn:amount,fx:signed,historicalRate:rate,historicalAmount:amount.optional(),decision:z.string().optional(),
    equivalence:z.string().regex(/^\d{1,6}(?:\.\d{1,12})?$/).optional(),reviewVersion:id.optional(),
    vat:amount.optional(),withheldVat:amount.optional(),bookVat:amount.optional(),bookWithheldVat:amount.optional()
  }))
});
const absolute=(s:string)=>s.replace(/^-/,'');
export function verifyCarry(x:NextDiary) {
  check(unique(x.portfolio.map(i=>i.invoice.toUpperCase())) && unique(x.bankLines.map(l=>l.line)) &&
    unique(x.receipts.map(r=>r.uuid.toUpperCase())));
  const entries=new Map(x.accounts.map(a=>[a.id,a]));
  for(const inv of x.portfolio) {
    const a=entries.get(inv.account);
    check(a && !a.selectable && a.currency===inv.currency && inv.sourceYear===x.year-1 && inv.sourceBook!==x.book &&
      cents(inv.balance)<=cents(inv.opening) && cents(inv.opening)<=cents(inv.original) &&
      mxnCents(inv.opening,inv.closingRate)===cents(inv.openingMxn) &&
      mxnCents(inv.balance,inv.closingRate)===cents(inv.bookBalance) &&
      (inv.currency==='MXN')===/^1(?:\.0+)?$/.test(inv.closingRate));
  }
  for(const l of x.bankLines) {
    const a=entries.get(l.account);
    check(a && !a.selectable && a.currency===l.currency && l.date.startsWith(x.year+'-') && cents(l.amount)!==0n);
  }
  check(x.receipts.every(r=>r.date.startsWith(x.year+'-') && cents(r.amount)>0n));
}
export function matchesReceipt(b:PaymentBank,r:NextDiary['receipts'][number]) {
  return b.date===r.date && b.currency===r.currency && (cents(b.amount)>0n)===r.incoming &&
    cents(absolute(b.amount))===cents(r.amount);
}
export function verifyChoice(x:NextDiary,value:unknown) {
  const result=paymentChoice.safeParse(value);
  check(result.success);
  const c=result.data,b=x.bankLines.find(l=>l.line===c.line);
  if('refund' in c || 'undoRefund' in c){verifyRefundChoice(x,c);return c;}
  check(b && b.statement===c.statement && b.version===c.version);
  if('yearTransfer' in c){verifyYearTransferChoice(x,c);return c;}
  if('transfer' in c){verifyTransferChoice(x,c);return c;}
  if('rep' in c) check(x.receipts.some(r=>r.id===c.rep && matchesReceipt(b,r)));
  else if('standalone' in c) {
    const tax=x.bankLines.find(l=>l.line===c.vatLine);
    check(!!c.confirmVatDate===!!(tax && b.date!==tax.date));
    if(c.vatLine) check(tax && sameStatement(b,tax) && pairAmounts(outflowAmount(b),outflowAmount(tax),c.fee));
    check(cents(b.amount)<0n && exactCharge({currency:b.currency,amount:outflowTotal(b,tax),rate:c.rate},c.fee) &&
      x.documents.some(d=>d.id===c.fee.document && d.month===Number(b.date.slice(0,7).replace('-','')) &&
        d.digest!==b.support) && !approvedSupports(x).has(c.fee.document));
  } else {
    check(cents(b.amount)<0n && (b.currency==='MXN')===/^1(?:\.0+)?$/.test(c.rate) &&
      unique(c.allocations.map(a=>a.invoice)));
    let total=0n;
    for(const a of c.allocations) {
      const inv=x.portfolio.find(i=>i.invoice===a.invoice);
      check(inv && inv.foreign && inv.direction==='RECIBIDO' && inv.lastDate<=b.date &&
        cents(a.amount)<=cents(inv.balance) && (b.currency!==inv.currency || cents(a.amount)===cents(a.paid)));
      total+=cents(a.paid);
    }
    if(c.fee) {
      const doc=c.fee.document;
      check(checkFeeSplit({currency:b.currency,amount:absolute(b.amount),rate:c.rate},c.fee) &&
        x.documents.some(d=>d.id===doc && d.month===Number(b.date.slice(0,7).replace('-','')) && d.digest!==b.support) &&
        !approvedSupports(x).has(doc));
    }
    check(total===feeNet(absolute(b.amount),c.fee));
  }
  return c;
}
export function eligibleTransferSupport(detail:NextDetail|undefined,digest:string) {
  const p=detail?.payment;
  return (p?.kind!=='transfer' && p?.kind!=='refund') || (digest!==p.bank.support && digest!==p.targetBank?.support);
}
export function approvedSupports(x:NextDiary,onlyFees=false) {
  const taken=new Set<string>(x.manifests);
  const approved=new Set(x.history.filter(h=>h.step==='approve').map(h=>h.packet));
  for(const h of x.history) if(h.step==='prepare' && approved.has(h.packet)) {
    if(!onlyFees || h.detail?.adjustSat || h.detail?.manifest || h.detail?.payment?.kind==='transfer' || h.detail?.payment?.kind==='refund') taken.add(h.document);
    const doc=h.detail?.payment?.fee?.document;
    if(doc) taken.add(doc);
  }
  return taken;
}

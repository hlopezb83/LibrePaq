import { satCorrection, validCorrection } from './rebuild-sat-correction';
import { yearTransferState } from './rebuild-year-transfer';
import { mandateFields, validMandates } from './rebuild-mandates';
import { fxFields, fxDetail, validBankBalances, validBankFx } from './rebuild-bank-valuation';
import { mixedHistory } from './rebuild-bank-pair';
import { z } from 'zod';
import { cents, mxnCents } from './rebuild-fx';
import { reservedFeeAccount } from './rebuild-payment-fee';
import { paymentFields, payment, verifyPayment, verifyCarry, type PaymentChoice } from './rebuild-next-payment';

export const stamp=z.object({company:z.string().min(1),year:z.int(),permission:z.enum(['read','prepare','review'])});
const step=z.enum(['prepare','review','approve','reject']);
const kind=z.enum(['entry','close']);
const amount=z.string().regex(/^\d{1,16}(?:\.\d{1,2})?$/);
const signed=z.string().regex(/^-?\d{1,16}(?:\.\d{1,2})?$/);
const money=z.enum(['MXN','USD']);
const gross=z.string().regex(/^(0|[1-9]\d{0,12})(?:\.\d{1,2})?$/);
const fx=z.string().regex(/^(0|[1-9]\d{0,5})(?:\.\d{1,8})?$/);
const line=z.strictObject({account:z.guid(),side:z.enum(['debit','credit']),nominal:gross,rate:fx});
export const detail=z.object({
  ...mandateFields,adjustSat:satCorrection.optional(),
  bankFx:fxDetail.optional(),payment:payment.optional(),restricted:z.literal(true).optional(),
  date:z.iso.date(),period:z.int().min(1).max(13),gain:signed.optional(),
  lines:z.array(z.object({account:z.guid(),bookRounding:z.literal(true).optional(),debit:amount,credit:amount,currency:money.optional(),nominal:gross.optional(),rate:fx.optional()}))
});
export const header=z.object({simulation:z.literal(true),company:z.string(),year:z.int(),book:z.guid(),
  revision:z.int().nonnegative(),generation:z.int().positive(),nextBook:z.guid().nullable()});
export const event=header.extend({request:z.guid(),packet:z.guid(),kind,step});
const state=header.extend({
  satOnly:z.boolean().optional(),satOptions:z.array(z.strictObject({adjustSat:satCorrection,lines:detail.shape.lines})).optional(),
  ...paymentFields,...fxFields,yearTransfers:yearTransferState.optional(),capturable:z.array(z.guid()).optional(),manifests:z.array(z.guid()).optional(),
  feesPending:z.boolean().optional(),closeReasons:z.array(z.string().min(1)).optional(),closedReview:z.boolean().optional(),
  permission:stamp.shape.permission,owner:z.boolean(),enabled:z.boolean(),closed:z.boolean(),closeBlocked:z.boolean(),
  digest:z.string().regex(/^[a-f0-9]{64}$/),
  accounts:z.array(z.object({id:z.guid(),name:z.string(),code:z.string(),opening:signed,balance:signed,
    currency:money,selectable:z.boolean(),transitEligible:z.boolean().optional(),group:z.string().nullish()})),
  documents:z.array(z.object({id:z.guid(),month:z.int(),label:z.string(),kind:z.literal('support'),digest:z.string().regex(/^sha256:[a-f0-9]{64}$/)})),
  alerts:z.array(z.string()),
  history:z.array(z.object({request:z.guid(),packet:z.guid(),step,kind,mixedService:mixedHistory,document:z.guid(),detail:detail.nullable(),
    revision:z.int().positive(),reason:z.string(),actor:z.guid(),at:z.iso.datetime({offset:true})})),
  pending:z.object({packet:z.guid(),step:z.enum(['prepare','review']),kind,document:z.guid(),detail,
    reason:z.string(),mine:z.boolean()}).nullable()
});
export type NextAccess=z.infer<typeof stamp>;
export type NextDiary=z.infer<typeof state>;
export type NextLine=z.infer<typeof line>;
export type NextStep=z.infer<typeof step>;
export type NextDetail=z.infer<typeof detail>;
export type NextCommand={request:string;reason:string} & (
  {step:'prepare';kind:'entry';document:string;adjustSat:string;date:string} |
  {step:'prepare';kind:'entry';document:string;manifest:string;plan:NextDetail} |
  {step:'prepare';kind:'entry';document:string;choice:PaymentChoice;plan:NextDetail} |
  {step:'prepare';kind:'entry';document:string;date:string;period:number;lines:NextLine[]} |
  {step:'prepare';kind:'close';document:string;bankFx?:{rate:string;checked:true}} | {step:'review'|'approve'|'reject';verified?:true}
);
const invalid='Actualiza el ejercicio y verifica el libro, los permisos y el soporte.';
export function check(value:unknown):asserts value { if(!value) throw Error(invalid); }
export function pesos(item:NextLine,currency:'MXN'|'USD') {
  if (!line.safeParse(item).success) return null;
  if ((currency==='MXN')!==/^1(?:\.0+)?$/.test(item.rate)) return null;
  const value=mxnCents(item.nominal,item.rate);
  return value>0n && value<1000000000000000n?value:null;
}
export function entryTotals(x:NextDiary,lines:NextLine[]) {
  if (lines.length<2 || lines.length>100 || new Set(lines.map(l=>l.account)).size!==lines.length) return null;
  let debit=0n,credit=0n;
  for (const item of lines) {
    const a=x.accounts.find(a=>a.selectable && a.id===item.account && !reservedFeeAccount(a));
    const cents=a && pesos(item,a.currency);
    if (!cents) return null;
    if (item.side==='debit') debit+=cents; else credit+=cents;
  }
  return {debit,credit,valid:debit===credit && debit<1000000000000000n};
}
export function sameDate(year:number,date:string,period:number) {
  return z.iso.date().safeParse(date).success && date.startsWith(year+'-') &&
    (period===13?date===year+'-12-31':Number(date.slice(5,7))===period);
}
export function verifyLines(x:NextDiary,d:NextDetail,k:'entry'|'close') {
  check(sameDate(x.year,d.date,d.period));
  if(d.adjustSat) check(k==='entry' && d.period<=12 && !d.payment && !d.restricted && !d.bankFx && validCorrection(x,d));
  if(d.restricted) check(!d.payment && !d.bankFx);
  if(d.batch || d.mandates || d.manifest) {
    check(k==='entry' && (d.batch?d.restricted && !d.mandates && !d.manifest && !d.lines.length:
      validMandates(x,d)));
    return;
  }
  if(d.bankFx) check(k==='close' && validBankFx(d.bankFx,x.accounts));
  if(d.payment) check(k==='entry');
  check(k==='entry'?d.lines.length>=2 && d.gain===undefined:d.period===13 && d.gain!==undefined);
  check(new Set(d.lines.map(l=>l.account+(l.bookRounding?'/rounding':''))).size===d.lines.length);
  let net=0n;
  for (const l of d.lines) {
    const a=x.accounts.find(a=>a.id===l.account);
    const dr=cents(l.debit),cr=cents(l.credit);
    check(a && (dr>0n)!==(cr>0n));
    if(l.bookRounding) check(k==='entry' && (d.payment?.kind==='foreign' || d.restricted) &&
      a.currency==='USD' && l.currency==='MXN' && l.rate==='1' && dr+cr<=50n &&
      d.lines.some(m=>m.account===l.account && m.currency==='USD' && !m.bookRounding && cents(m.debit)>0n));
    if (k==='entry') {
      check((a.selectable || d.payment || d.restricted) && (l.currency===a.currency || l.bookRounding) && l.nominal && l.rate && l.currency);
      const nominal={account:a.id,side:dr>0n?'debit' as const:'credit' as const,nominal:l.nominal,rate:l.rate};
      check(pesos(nominal,l.currency)===dr+cr);
    }
    net+=dr-cr;
  }
  check(net===0n);
  if(d.payment) verifyPayment(x,d);
}
export function readNext(data:unknown,access:NextAccess) {
  const parsed=state.safeParse(data);
  check(parsed.success);
  const x=parsed.data;
  verifyCarry(x);
  if(x.satOnly) check(x.closeBlocked && !x.closed && x.alerts.length===1 && !!x.satOptions?.length &&
    x.satOptions.every(o=>validCorrection(x,o)) && (!x.pending || x.satOptions.some(o=>
      JSON.stringify(o.adjustSat)===JSON.stringify(x.pending?.detail.adjustSat) &&
      JSON.stringify(o.lines)===JSON.stringify(x.pending?.detail.lines))));
  check(validBankBalances(x));
  check(x.company===access.company && x.year===access.year && x.permission===access.permission &&
    x.closed===!!x.nextBook && x.nextBook!==x.book && x.accounts.length &&
    new Set(x.accounts.map(a=>a.id)).size===x.accounts.length &&
    x.documents.every(d=>Math.floor(d.month/100)===x.year) && x.history.length===x.revision);
  for (const [i,h] of x.history.entries()) {
    check(h.revision===x.revision-i && (h.step==='prepare')===!!h.detail);
    if (h.detail) {
      verifyLines(x,h.detail,h.kind);
      if(h.detail.manifest) check(h.document===h.detail.manifest);
    }
  }
  const p=x.pending,latest=x.history[0];
  check(!!p===(latest?.step==='prepare'||latest?.step==='review'));
  if (p) {
    const prepared=x.history.find(h=>h.request===p.packet && h.step==='prepare');
    check(!x.closed && latest?.step===p.step && latest.packet===p.packet && prepared?.kind===p.kind &&
      prepared.document===p.document && prepared.reason===p.reason && JSON.stringify(prepared.detail)===JSON.stringify(p.detail));
    verifyLines(x,p.detail,p.kind);
    if(p.detail.manifest && !x.alerts.length) check((x.permission==='read' || x.manifests?.includes(p.document) || x.capturable?.includes(p.document)) &&
      validMandates(x,p.detail,x.bankLines) && x.documents.some(d=>d.id===p.document && d.month===x.year*100+p.detail.period));
    const fee=p.detail.payment?.fee;
    if(fee) check(fee.document!==p.document && (x.alerts.length ||
      x.documents.some(d=>d.id===fee.document && d.digest===fee.digest && d.month===x.year*100+p.detail.period)));
  }
  return x;
}

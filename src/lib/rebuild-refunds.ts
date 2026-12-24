import {z} from 'zod';
import {cents,mxnCents} from './rebuild-fx';
import type {NextDetail,NextDiary} from './rebuild-next';
import type {PaymentBank,PaymentChoice} from './rebuild-next-payment';
import type {FeeDetail} from './rebuild-payment-fee';

const source=z.strictObject({line:z.guid(),statement:z.guid(),version:z.int().min(2)});
const rate=z.string().regex(/^(0|[1-9]\d{0,5})(?:\.\d{1,8})?$/).refine(s=>/[1-9]/.test(s));
const money=z.string().regex(/^(0|[1-9]\d{0,12})\.\d{2}$/);
const refund=z.strictObject({packet:z.guid(),amount:money,vat:money});
export const refundChoice=z.union([source.extend({rate,refund}),source.extend({undoRefund:z.guid()})]);
export const refundDetail=refund.extend({amountMxn:money,vatMxn:money,expense:z.guid(),vatAccount:z.guid().nullable(),
  status:z.literal('pending'),reverse:z.guid().optional()});
export type RefundChoice=z.infer<typeof refundChoice>;
type Fee={packet:string;date:string;bank:PaymentBank;fee:FeeDetail;rate:string;amountLeft:bigint;vatLeft:bigint};
type Active={packet:string;bank:PaymentBank;detail:NextDetail;refund:z.infer<typeof refundDetail>};

function check(value:unknown):asserts value {
  if(!value) throw Error('Verifica el abono, el saldo de la comisión y el importe de IVA devuelto.');
}
const moneyText=(n:bigint)=>(n/100n)+'.'+String(n%100n).padStart(2,'0');
const sameBank=(a:PaymentBank,b:PaymentBank)=>Object.keys(a).length===Object.keys(b).length &&
  Object.entries(a).every(([k,v])=>Reflect.get(b,k)===v);

// Una devolución pendiente o rechazada no consume saldo. La reversión más
// reciente restaura sólo lo absorbido por esa aplicación.
export function refundSources(x:NextDiary,before=Infinity) {
  const applied=new Set(x.history.filter(h=>h.step==='approve' && h.revision<before).map(h=>h.packet));
  const fees=new Map<string,Fee>(),active=new Map<string,Active>();
  const undone=new Set<string>();
  for(const h of x.history){
    if(h.step!=='prepare' || h.revision>=before || !applied.has(h.packet) || !h.detail?.payment) continue;
    const p=h.detail.payment;
    if(p.fee) fees.set(h.packet,{packet:h.packet,bank:p.bank,rate:p.rate,fee:p.fee,
      date:p.vatBank && p.vatBank.date>p.bank.date?p.vatBank.date:p.bank.date,
      amountLeft:cents(p.fee.amount),vatLeft:cents(p.fee.vat)});
    if(p.refund?.reverse) undone.add(p.refund.reverse);
    else if(p.refund) active.set(h.packet,{packet:h.packet,bank:p.bank,detail:h.detail,refund:p.refund});
  }
  const latest=new Map<string,Active>();
  for(const event of active.values()){
    if(undone.has(event.packet))continue;
    const r=event.refund,original=fees.get(r.packet);
    check(original);
    original.amountLeft-=cents(r.amount);original.vatLeft-=cents(r.vat);
    check(original.amountLeft>=0n && original.vatLeft>=0n);
    if(!latest.has(r.packet))latest.set(r.packet,event);
  }
  return {fees:[...fees.values()].filter(f=>f.amountLeft+f.vatLeft>0n),undo:[...latest.values()]};
}

export function matchesRefund(f:Fee,b:PaymentBank) {
  return b.bankId===f.bank.bankId && b.account===f.bank.account && f.bank.currency===b.currency &&
    b.previous===f.bank.previous && f.date<=b.date && cents(b.amount)>0n && cents(b.amount)<=f.amountLeft+f.vatLeft;
}
export function validRefund(f:Fee,b:PaymentBank,amount:string,vat:string,fx:string) {
  return matchesRefund(f,b) && money.safeParse(amount).success && money.safeParse(vat).success &&
    cents(amount)<=f.amountLeft && cents(vat)<=f.vatLeft && cents(amount)+cents(vat)===cents(b.amount) &&
    rate.safeParse(fx).success && (b.currency==='MXN')===/^1(?:\.0+)?$/.test(fx) &&
    mxnCents(b.amount,fx)>0n && mxnCents(b.amount,fx)<1000000000000000n;
}
export function verifyRefundChoice(x:NextDiary,c:RefundChoice) {
  const {fees,undo}=refundSources(x);
  const b='undoRefund' in c?undo.find(v=>v.packet===c.undoRefund)?.bank:x.bankLines.find(l=>l.line===c.line);
  check(b && b.line===c.line && b.statement===c.statement && b.version===c.version);
  if('refund' in c){
    const f=fees.find(s=>s.packet===c.refund.packet);
    check(f && validRefund(f,b,c.refund.amount,c.refund.vat,c.rate));
  }else check(!x.bankLines.some(v=>v.line===b.line));
  return b;
}
export function verifyRefund(x:NextDiary,d:NextDetail,choice?:PaymentChoice) {
  const p=d.payment,r=p?.refund;
  check(p && r && p.kind==='refund' && !p.fee && !p.rep && !p.vatBank && !p.targetBank && !p.transit &&
    !p.splitDates && !p.items.length && !d.restricted && p.incoming===!r.reverse &&
    p.bank.date===d.date && p.bank.currency===p.currency && p.bank.amount===p.amount &&
    x.accounts.some(a=>a.id===p.bank.account && !a.selectable && a.currency===p.currency && /^102[.-]/.test(a.code)));
  if(choice) {
    const c=refundChoice.parse(choice);
    check(sameBank(verifyRefundChoice(x,c),p.bank));
    if('undoRefund' in c) check(r.reverse===c.undoRefund);
    else check(!r.reverse && p.rate===c.rate && r.packet===c.refund.packet && r.amount===c.refund.amount && r.vat===c.refund.vat);
  }
  const cutoff=x.history.find(h=>h.step==='prepare' && h.detail===d)?.revision;
  const {fees,undo}=refundSources(x,cutoff);
  if(r.reverse) {
    const old=undo.find(row=>row.packet===r.reverse)?.detail,prior=old?.payment;
    check(old && prior && sameBank(p.bank,prior.bank) && old.lines.length===d.lines.length &&
      prior.rate===p.rate && prior.fx===p.fx && prior.paidMxn===p.paidMxn && prior.refund &&
      Object.entries(prior.refund).every(([k,v])=>Reflect.get(r,k)===v) &&
      old.lines.every((l,i)=>{
        const t=d.lines[i];
        return t && t.account===l.account && t.debit===l.credit && t.credit===l.debit &&
          l.nominal===t.nominal && l.rate===t.rate && l.currency===t.currency;
      }));
    return;
  }
  const f=fees.find(s=>s.packet===r.packet),bank=d.lines[0];
  check(f && validRefund(f,p.bank,r.amount,r.vat,p.rate) && r.expense===f.fee.expense && r.vatAccount===f.fee.vatAccount &&
    bank && bank.account===p.bank.account && bank.nominal===p.amount && bank.rate===p.rate &&
    bank.debit===p.paidMxn && mxnCents(p.amount,p.rate)===cents(p.paidMxn));
  const historical=(original:string,left:bigint,part:string)=>{
    const used=cents(original)-left;
    return mxnCents(moneyText(used+cents(part)),f.rate)-mxnCents(moneyText(used),f.rate);
  };
  const amount=historical(f.fee.amount,f.amountLeft,r.amount),vat=historical(f.fee.vat,f.vatLeft,r.vat);
  const diff=cents(p.paidMxn)-amount-vat;
  check(amount===cents(r.amountMxn) && vat===cents(r.vatMxn) && diff===cents(p.fx) &&
    (amount>0n)===(cents(r.amount)>0n) && (vat>0n)===(cents(r.vat)>0n));
  let i=1;
  for(const [id,mxn] of [[r.expense,amount],[r.vatAccount,vat]] as const)if(mxn){
    const l=d.lines[i++];
    check(l && l.account===id && cents(l.credit)===mxn && l.currency==='MXN' && l.rate==='1');
  }
  if(diff) {
    const l=d.lines[i++];
    check(l && l.currency==='MXN' && l.rate==='1' && cents(l.credit)-cents(l.debit)===diff &&
      x.accounts.some(a=>a.id===l.account && a.code===(diff>0n?'702-01-001':'701-01-001')));
  }
  check(d.lines.length===i);
}

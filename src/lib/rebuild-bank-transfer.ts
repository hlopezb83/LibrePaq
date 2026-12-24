import {z} from 'zod';
import {cents,mxnCents} from './rebuild-fx';
import type {NextDetail,NextDiary} from './rebuild-next';
import type {PaymentBank,PaymentChoice} from './rebuild-next-payment';

const source=z.strictObject({line:z.guid(),statement:z.guid(),version:z.int().min(2)});
const fx=z.string().regex(/^(0|[1-9]\d{0,5})(?:\.\d{1,8})?$/).refine(v=>/[1-9]/.test(v));
export const transitDetail=z.strictObject({account:z.guid(),code:z.string().min(1),name:z.string().min(1)});
export const transferChoice=source.extend({transfer:source.extend({
  rate:fx,transit:z.guid().optional(),confirmTransit:z.literal(true).optional()
})});
export type TransferChoice=z.infer<typeof transferChoice>;
const absolute=(b:PaymentBank)=>b.amount.replace(/^-/,'');
const sameBank=(a:PaymentBank,b:PaymentBank)=>Object.entries(a).every(([k,v])=>Reflect.get(b,k)===v)
  && Object.keys(a).length===Object.keys(b).length;

function check(ok:unknown):asserts ok {
  if(!ok) throw Error('Revisa las dos cuentas propias, los importes, el mes y el tipo de cambio documentado.');
}
export const usesDollars=(out:PaymentBank,into:PaymentBank)=>out.currency==='USD' || into.currency==='USD';
export const crossesMonth=(out:PaymentBank,into:PaymentBank)=>out.date.slice(0,7)!==into.date.slice(0,7);
export function transitAccounts(x:NextDiary) {
  return x.accounts.filter(a=>a.transitEligible && a.selectable && a.currency==='MXN' &&
    cents(a.balance)===0n && cents(a.opening)===0n && !x.portfolio.some(b=>b.account===a.id));
}
export function transferTarget(out:PaymentBank,into:PaymentBank,allowTransit=false){
  return out.account!==into.account && out.bankId!==into.bankId && out.previous!==into.previous &&
    out.line!==into.line && out.statement!==into.statement && out.support!==into.support &&
    out.date<=into.date && out.date.slice(0,4)===into.date.slice(0,4) &&
    (allowTransit || !crossesMonth(out,into)) &&
    /^-\d{1,12}\.\d{2}$/.test(out.amount) && /^\d{1,12}\.\d{2}$/.test(into.amount) &&
    cents(out.amount)<0n && cents(into.amount)>0n && (out.currency!==into.currency ||
      -cents(out.amount)===cents(into.amount));
}
export function transferAmount(out:PaymentBank,into:PaymentBank,rate:string,allowTransit=false){
  if(!transferTarget(out,into,allowTransit) || !fx.safeParse(rate).success ||
    usesDollars(out,into)===/^1(?:\.0+)?$/.test(rate)) return null;
  const sent=mxnCents(absolute(out),out.currency==='MXN'?'1':rate);
  const received=mxnCents(into.amount,into.currency==='MXN'?'1':rate);
  return sent>0n && sent<1000000000000000n && sent===received?sent:null;
}
export function createTransfer(out:PaymentBank,into:PaymentBank,rate:string,transit?:string):TransferChoice{
  return {line:out.line,statement:out.statement,version:out.version,
    transfer:{line:into.line,statement:into.statement,version:into.version,rate,...(transit?{transit,confirmTransit:true}:{})}};
}
const bankAccount=(x:NextDiary,b:PaymentBank)=>x.accounts.some(a=>a.id===b.account && !a.selectable &&
  a.currency===b.currency && /^102([.-]|$)/.test(a.code));
export function verifyTransferChoice(x:NextDiary,c:TransferChoice){
  const [out,duplicateOut]=x.bankLines.filter(b=>b.line===c.line);
  const [into,duplicateInto]=x.bankLines.filter(b=>b.line===c.transfer.line);
  check(out && into && !duplicateOut && !duplicateInto && out.date.startsWith(x.year+'-') &&
    [out,into].every(b=>bankAccount(x,b)) && c.statement===out.statement && c.version===out.version &&
    c.transfer.statement===into.statement && c.transfer.version===into.version &&
    transferAmount(out,into,c.transfer.rate,!!c.transfer.transit));
  const via=c.transfer.transit;
  check(!!via===crossesMonth(out,into) && !!via===!!c.transfer.confirmTransit && (!via ||
    transitAccounts(x).some(a=>a.id===via && a.id!==out.account && a.id!==into.account)));
  return {out,into};
}
export function verifyTransfer(x:NextDiary,d:NextDetail,choice?:PaymentChoice){
  const p=d.payment,[credit,debit]=d.lines;
  check(p?.kind==='transfer' && !p.fee && !p.rep && !p.vatBank && !p.splitDates && p.targetBank &&
    p.items.length===0 && !p.incoming && cents(p.fx)===0n && !d.restricted && credit && debit &&
    d.lines.length===2 && credit.rate && debit.rate && credit.nominal && debit.nominal);
  const out=p.bank,into=p.targetBank,rate=out.currency==='USD'?credit.rate:debit.rate;
  const via=p.transit;
  check(!!via===crossesMonth(out,into) && (!via || x.accounts.some(a=>a.id===via.account &&
    a.code===via.code && a.name===via.name && a.transitEligible && a.currency==='MXN' &&
    a.id!==out.account && a.id!==into.account)));
  const paid=transferAmount(out,into,rate,!!via);
  check(paid && d.date===out.date && d.date.startsWith(x.year+'-') && d.period===Number(d.date.slice(5,7)) &&
    p.currency===out.currency && cents(p.amount)===-cents(out.amount) && cents(p.paidMxn)===paid &&
    p.rate===credit.rate && credit.rate===(out.currency==='MXN'?'1':rate) &&
    debit.rate===(out.currency==='USD' && into.currency==='MXN'?'1':rate) &&
    credit.account===out.account && credit.currency===out.currency && cents(credit.nominal)===-cents(out.amount) &&
    debit.account===into.account && debit.currency===into.currency && cents(debit.nominal)===cents(into.amount) &&
    cents(credit.debit)===0n && cents(credit.credit)===paid && cents(debit.debit)===paid && cents(debit.credit)===0n &&
    [out,into].every(b=>bankAccount(x,b)));
  if(choice){
    check('transfer' in choice && choice.transfer.rate===rate && choice.transfer.transit===via?.account);
    const source=verifyTransferChoice(x,choice);
    check(sameBank(source.out,out) && sameBank(source.into,into));
  }
}

export function transferGroups(d:NextDetail):{title:string;lines:NextDetail['lines']}[]|null {
  const payment=d.payment,via=payment?.transit,[source,target]=d.lines;
  if(payment?.kind!=='transfer' || !via || !source || !target || !payment.targetBank) return null;
  const base={account:via.account,currency:'MXN' as const,nominal:payment.paidMxn,rate:'1'};
  return [
    {title:'Póliza de salida · '+payment.bank.date,lines:[source,{...base,debit:source.credit,credit:'0.00'}]},
    {title:'Póliza de recepción · '+payment.targetBank.date,lines:[target,{...base,debit:'0.00',credit:target.debit}]}
  ];
}

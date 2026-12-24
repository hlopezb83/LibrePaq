import {z} from 'zod';
import {cents} from './rebuild-fx';
import type {NextDiary,NextDetail} from './rebuild-next';
import type {PaymentBank,PaymentChoice} from './rebuild-next-payment';

const ref=z.string().regex(/^[A-Z0-9][A-Z0-9._/-]{3,63}$/);
const amount=z.string().regex(/^\d{1,12}\.\d{2}$/).refine(n=>cents(n)>0n);
const account=z.strictObject({bankId:z.guid(),previous:z.guid()});
const outgoing=account.extend({reference:ref,transit:z.guid(),destination:z.guid()});
const pending=outgoing.extend({packet:z.guid(),amount,sourceBankId:z.guid(),sourceDate:z.iso.date()});
export const yearTransferState=z.strictObject({
  destinations:z.array(account.extend({account:z.guid(),bank:z.string().min(1),last4:z.string().regex(/^\d{4}$/)})),
  pending:z.array(pending)
});
export const yearTransferDetail=z.discriminatedUnion('direction',[
  outgoing.extend({direction:z.literal('out')}),pending.extend({direction:z.literal('in')})
]);
export const yearTransferChoice=z.strictObject({
  line:z.guid(),statement:z.guid(),version:z.int().min(2),
  yearTransfer:z.discriminatedUnion('direction',[
    z.strictObject({direction:z.literal('out'),confirmed:z.literal(true),destination:z.guid(),transit:z.guid(),reference:ref}),
    z.strictObject({direction:z.literal('in'),confirmed:z.literal(true),packet:z.guid()})
  ])
});
export type YearTransferChoice=z.infer<typeof yearTransferChoice>;
function check(ok:unknown):asserts ok{
  if(!ok) throw Error('Revisa el folio, las cuentas en pesos y el saldo de fondos en tránsito.');
}
const same=(a:object,b:object)=>Object.entries(a).every(([k,v])=>Reflect.get(b,k)===v);
const isBank=(x:NextDiary,id:string)=>x.accounts.some(a=>a.id===id && !a.selectable &&
  a.currency==='MXN' && /^102[.-]/.test(a.code));
export function isYearLine(b:PaymentBank,year:number,incoming:boolean) {
  return b.date.startsWith(year+(incoming?'-01-':'-12-')) && b.currency==='MXN' &&
    b.amount.startsWith('-')!==incoming && amount.safeParse(b.amount.replace(/^-/,'')).success;
}
export function receivedInJanuary(b:PaymentBank,t:z.infer<typeof pending>,yr:number){
  return isYearLine(b,yr,true) && t.sourceDate.startsWith((yr-1)+'-12-') && t.amount===b.amount &&
    b.bankId===t.bankId && b.account===t.destination && t.previous===b.previous && b.bankId!==t.sourceBankId;
}

export function verifyYearTransferChoice(x:NextDiary,c:YearTransferChoice){
  const [b,other]=x.bankLines.filter(v=>v.line===c.line),cmd=c.yearTransfer;
  const state=x.yearTransfers;
  check(state && b && !other && b.statement===c.statement && b.version===c.version && isBank(x,b.account) &&
    isYearLine(b,x.year,cmd.direction==='in') && cmd.confirmed===true);
  if(cmd.direction==='out'){
    const target=state.destinations.find(v=>v.account===cmd.destination);
    check(target && target.account!==b.account && target.bankId!==b.bankId && target.previous!==b.previous &&
      isBank(x,target.account) && x.year<9998 && ref.safeParse(cmd.reference).success &&
      x.accounts.some(a=>a.id===cmd.transit && a.selectable && a.transitEligible && a.currency==='MXN' &&
        cents(a.opening)===0n && cents(a.balance)===0n) &&
      !x.portfolio.some(i=>i.account===cmd.transit));
    return {bank:b,route:{bankId:target.bankId,previous:target.previous,reference:cmd.reference,
      destination:cmd.destination,transit:cmd.transit,direction:cmd.direction}};
  }
  const t=state.pending.find(v=>v.packet===cmd.packet);
  check(t && receivedInJanuary(b,t,x.year) && x.accounts.some(a=>a.id===t.transit &&
    a.currency==='MXN' && a.selectable && cents(a.opening)===cents(t.amount) && cents(a.balance)===cents(t.amount)));
  return {bank:b,route:{...t,direction:cmd.direction}};
}

// Las pólizas ya aprobadas también se leen cuando el abono se liquidó
// y dejó de aparecer en la selección de movimientos disponibles.
export function verifyYearTransfer(x:NextDiary,d:NextDetail,c?:PaymentChoice){
  const p=d.payment,t=p?.yearTransfer;
  check(p && t && p.kind==='transfer' && !p.targetBank && !p.fee && !p.rep && !p.transit && !p.splitDates &&
    !p.vatBank && !p.items.length && !d.restricted && p.currency==='MXN' && p.rate==='1' && cents(p.fx)===0n);
  const b=p.bank,arrives=t.direction==='in',value=b.amount.replace(/^-/,'');
  const [bankLine,holding]=d.lines;
  check(isYearLine(b,x.year,arrives) && d.date===b.date && d.period===(arrives?1:12) &&
    p.incoming===arrives && value===p.paidMxn && value===p.amount && isBank(x,b.account) && isBank(x,t.destination) &&
    (t.direction==='in'?receivedInJanuary(b,t,x.year):
      b.account!==t.destination && b.bankId!==t.bankId && b.previous!==t.previous) &&
    x.accounts.some(a=>a.id===t.transit && a.selectable && a.currency==='MXN' && /^121[.-]/.test(a.code) &&
      (arrives?cents(a.opening)===cents(value):a.transitEligible)) &&
    bankLine && holding && d.lines.length===2 && bankLine.account===b.account && holding.account===t.transit &&
    d.lines.every(l=>l.nominal===value && l.currency==='MXN' && l.rate==='1' && !l.bookRounding) &&
    bankLine.debit===(arrives?value:'0.00') && bankLine.credit===(arrives?'0.00':value) &&
    holding.credit===bankLine.debit && holding.debit===bankLine.credit);
  if(c){
    check('yearTransfer' in c);
    const result=verifyYearTransferChoice(x,c);
    check(same(result.bank,b) && same(result.route,t));
  }
}

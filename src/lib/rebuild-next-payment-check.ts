import { verifyYearTransfer } from './rebuild-year-transfer';
import { verifyRefund } from './rebuild-refunds';
import { verifyTransfer } from './rebuild-bank-transfer';
import { outflowAmount, outflowTotal, pairAmounts, sameStatement } from './rebuild-bank-pair';
import { cents, mxnCents } from './rebuild-fx';
import { sameFee, verifyFee } from './rebuild-payment-fee';
import { type NextDiary, type NextDetail } from './rebuild-next';
import type { PaymentChoice } from './rebuild-next-payment';

export function check(ok:unknown):asserts ok {
  if(!ok) throw Error('Verifica el movimiento, las facturas y los saldos del ejercicio de origen.');
}
export const unique=(keys:string[])=>keys.length===new Set(keys).size;


// Una partida USD conserva el nominal y su TC original. La única segunda
// partida admisible en el mismo auxiliar es el residuo calculado en MXN.
function verifySupplierRounding(x:NextDiary,d:NextDetail) {
  const p=d.payment!;
  const groups=new Map<string,{amount:bigint;value:bigint;rate:string;count:number}>();
  let gains=0n,losses=0n;
  for(const i of p.items) {
    const id=i.account!;
    check(id!==p.bank.account);
    const g=groups.get(id)??{amount:0n,value:0n,rate:i.bookRate,count:0};
    check(mxnCents('1000000',g.rate)===mxnCents('1000000',i.bookRate));
    g.amount+=cents(i.amount);g.value+=cents(i.bookAmount);g.count++;
    groups.set(id,g);
    const diff=cents(i.fx);
    if(diff>0n) gains+=diff; else losses-=diff;
  }
  const used=new Set([p.bank.account]);
  if(p.fee) {
    used.add(p.fee.expense);
    if(p.fee.vatAccount) used.add(p.fee.vatAccount);
  }
  for(const [code,net] of [['701-01-001',losses],['702-01-001',-gains]] as const) {
    if(!net) continue;
    const acc=x.accounts.find(a=>a.code===code && a.currency==='MXN' && a.selectable);
    const line=d.lines.find(l=>l.account===acc?.id);
    check(acc && line && !line.bookRounding && cents(line.debit)-cents(line.credit)===net);
    used.add(acc.id);
  }
  for(const [id,g] of groups) {
    const lines=d.lines.filter(l=>l.account===id);
    const line=lines.find(l=>!l.bookRounding);
    check(!used.has(id) && line?.nominal && line.rate && cents(line.credit)===0n &&
      cents(line.nominal)===g.amount && mxnCents('1000000',line.rate)===mxnCents('1000000',g.rate) &&
      cents(line.debit)===mxnCents(line.nominal,g.rate));
    const delta=g.value-cents(line.debit);
    check(lines.length===(delta===0n?1:2));
    if(delta!==0n) {
      const adjustment=lines.find(l=>l.bookRounding);
      check(adjustment && adjustment.currency==='MXN' && adjustment.rate==='1' && line.currency==='USD' &&
        delta<=BigInt(g.count) && delta>=-BigInt(g.count) &&
        cents(adjustment.debit)-cents(adjustment.credit)===delta);
    }
    used.add(id);
  }
  check(d.lines.every(l=>used.has(l.account) && (!l.bookRounding || groups.has(l.account))));
}
export function verifyPayment(x:NextDiary,d:NextDetail,choice?:PaymentChoice) {
  const p=d.payment,l=d.lines[0];
  check(!d.lines.some(row=>row.bookRounding) || p?.kind==='foreign');
  if(p?.yearTransfer || (choice && 'yearTransfer' in choice)) {
    check(!p?.refund);
    verifyYearTransfer(x,d,choice);
    return;
  }
  if(p?.kind==='refund' || p?.refund || (choice && ('refund' in choice || 'undoRefund' in choice))){verifyRefund(x,d,choice);return;}
  if(p?.kind==='transfer' || (choice && 'transfer' in choice)){verifyTransfer(x,d,choice);return;}
  check(!p?.targetBank && !p?.transit);
  check(p && l && !d.restricted && p.bank.date===d.date && p.bank.currency===p.currency && d.period<=12 &&
    p.bank.account===l.account && !x.accounts.find(a=>a.id===l.account)?.selectable &&
    p.incoming===(cents(p.bank.amount)>0n) && cents(p.amount)===cents(outflowTotal(p.bank,p.vatBank)) &&
    l.nominal && l.rate && mxnCents(p.amount,p.rate)===cents(p.paidMxn) && cents(l.nominal)===cents(p.amount) && (p.incoming?cents(l.debit):cents(l.credit))===cents(p.paidMxn) &&
    (p.kind==='rep')===!!p.rep && unique(p.items.map(i=>i.invoice.toUpperCase())));
  check(!!p.splitDates===!!(p.vatBank && p.bank.date!==p.vatBank.date));
  if(p.vatBank) check(p.kind==='standalone' && p.fee && sameStatement(p.bank,p.vatBank) &&
    pairAmounts(outflowAmount(p.bank),outflowAmount(p.vatBank),p.fee));
  if(choice) {
    check(('standalone' in choice?choice.confirmVatDate:undefined)===p.splitDates);
    check(('standalone' in choice?choice.vatLine:undefined)===p.vatBank?.line);
    if(p.vatBank) check(x.bankLines.some(b=>b.line===p.vatBank?.line &&
      Object.entries(b).every(([k,v])=>Reflect.get(p.vatBank!,k)===v)));
    const bank=x.bankLines.find(b=>b.line===choice.line);
    check(bank && Object.keys(bank).length===Object.keys(p.bank).length &&
      Object.entries(bank).every(([k,v])=>Reflect.get(p.bank,k)===v));
    if('rep' in choice) check(choice.rep===p.rep?.id && p.rep.uuid===x.receipts.find(r=>r.id===choice.rep)?.uuid);
    else {
      check(!p.rep && choice.rate===p.rate && sameFee(p.fee,choice.fee) &&
        ('standalone' in choice?p.kind==='standalone':p.kind==='foreign' && choice.allocations.length===p.items.length));
      if(p.fee) check(x.documents.some(d=>d.id===p.fee?.document && d.digest===p.fee.digest));
    }
  }
  if(p.kind==='standalone') {
    check(!p.incoming && p.items.length===0 && cents(p.fx)===0n && p.fee && l.rate===p.rate &&
      p.fee.digest!==p.bank.support && verifyFee(p,p.fee,d.lines,x.accounts,true) &&
      d.lines.slice(1).every(t=>x.accounts.some(a=>a.id===t.account && a.selectable)));
    return;
  }
  check(p.items.length>0);
  let total=0n,paid=0n,fx=0n;
  const reduced=new Map<string,bigint>();
  for(const i of p.items) {
    const inv=x.portfolio.find(a=>a.invoice===i.invoice);
    const value=i.paid??i.amount;
    check(cents(i.amount)>0n && cents(i.before)-cents(i.amount)===cents(i.after) &&
      (p.kind==='foreign'?mxnCents(i.before,i.bookRate)-mxnCents(i.after,i.bookRate):mxnCents(i.amount,i.bookRate))===cents(i.bookAmount)
      && cents(i.bookAmount)>0n && mxnCents(value,p.rate)===cents(i.paidMxn));
    if(p.kind==='foreign') check(!p.incoming && i.paid && i.currency && i.account && i.decision &&
      cents(i.fx)===cents(i.bookAmount)-cents(i.paidMxn));
    else check(i.vat && i.withheldVat && !i.paid);
    if(choice) {
      check(inv && cents(inv.balance)===cents(i.before) && inv.partial+1===i.partial && inv.lastDate<=d.date);
      if('allocations' in choice) check(choice.allocations.some(a=>a.invoice===i.invoice && a.amount===i.amount && a.paid===i.paid));
    }
    if(inv) {
      check(inv.foreign===(p.kind==='foreign') && p.incoming===(inv.direction==='EMITIDO') &&
        inv.currency===(i.currency??p.currency) && (!i.account || inv.account===i.account) &&
        (p.kind==='foreign'?mxnCents('1000000',inv.closingRate)===mxnCents('1000000',i.bookRate):
          mxnCents(i.amount,inv.closingRate)===cents(i.bookAmount)));
      reduced.set(inv.account,(reduced.get(inv.account)??0n)+cents(i.bookAmount));
    } else check(!choice && x.alerts.length);
    total+=cents(value);paid+=cents(i.paidMxn);fx+=cents(i.fx);
  }
  if(p.fee) check(p.kind==='foreign' && verifyFee(p,p.fee,d.lines,x.accounts));
  check(total===cents(p.fee?.principal??p.amount) && paid===cents(p.fee?.principalMxn??p.paidMxn) && fx===cents(p.fx));
  if(p.kind==='foreign') {
    verifySupplierRounding(x,d);
    return;
  }
  for(const [account,mxn] of reduced) {
    const line=d.lines.find(l=>l.account===account);
    check(line && cents(p.incoming?line.credit:line.debit)===mxn);
  }
  for(const l of d.lines.slice(1)) check(x.accounts.find(a=>a.id===l.account)?.selectable || reduced.has(l.account));
}

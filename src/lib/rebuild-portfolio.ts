import { cents,mxnCents } from './rebuild-fx';
import type { PostingList } from './rebuild-posting';
import { verifyFee } from './rebuild-payment-fee';

type Detail=NonNullable<PostingList['pending']>['detail'];
const net=(l:{debit:string;credit:string})=>cents(l.debit)-cents(l.credit);
const applied=(a:{amount:string;before:string;after:string;bookAmount:string})=>
  cents(a.amount)>0n && cents(a.bookAmount)>0n && cents(a.before)-cents(a.amount)===cents(a.after);
const unique=(items:{invoice:string}[])=>new Set(items.map(i=>i.invoice.toUpperCase())).size===items.length;
// Equivalencia de la transferencia, con hasta 12 decimales. El TC contable usa 8.
function converted(usd:string,rate:string) {
  const [whole,fraction='']=rate.split('.');
  return (cents(usd)*BigInt(whole+fraction.padEnd(12,'0'))+500000000000n)/1000000000000n;
}

function verifyValuation(x:PostingList,d:Detail) {
  const v=d.valuation;
  if(!v || !d.lines || d.source || d.invoiceSource || d.settlement || !unique(v.items)) return false;
  // Contrastar por auxiliar y sentido. Una utilidad no compensa una pérdida de otra factura.
  const expected=new Map<string,bigint>();
  let fx=0n,loss=0n,gain=0n;
  for(const item of v.items){
    const acct=x.accounts.find(a=>a.id===item.account);
    if(acct?.currency!=='USD' || acct.bank!==false || !['105','201'].includes(acct.group?.split('.')[0]??'') ||
      cents(item.balance)<=0n || cents(item.bookBalance)<=0n || cents(item.valued)<=0n ||
      mxnCents(item.balance,v.rate)!==cents(item.valued)) return false;
    const delta=(cents(item.valued)-cents(item.bookBalance))*(acct.group?.startsWith('201')?-1n:1n);
    if(delta!==cents(item.fx)) return false;
    fx+=delta;
    if(!delta) continue;
    if(delta>0n) gain+=delta;
    else loss-=delta;
    const key=item.account+(delta>0n?'+':'-');
    expected.set(key,(expected.get(key)??0n)+delta);
  }
  if(fx!==cents(v.fx)) return false;
  for(const l of d.lines){
    const acct=x.accounts.find(a=>a.id===l.account);
    if(l.nominal || l.rate || !acct) return false;
    const n=net(l);
    if(acct.code==='701-01-001' && n===loss){loss=0n;continue;}
    if(acct.code==='702-01-001' && n===-gain){gain=0n;continue;}
    const key=l.account+(n>0n?'+':'-');
    if(expected.get(key)!==n) return false;
    expected.delete(key);
  }
  return !expected.size && gain===0n && loss===0n;
}

export function verifyPortfolio(x:PostingList,d:Detail) {
  const l=d.lines;
  if(!l || !d.rate || !d.currency || (!d.valuation && l.length>100) ||
    l.some(m=>!x.accounts.some(a=>a.id===m.account && a.bank===false) ||
      (cents(m.debit)>0n)===(cents(m.credit)>0n) ||
      (m.nominal ? !m.rate || mxnCents(m.nominal,m.rate)!==cents(m.debit)+cents(m.credit) : !!m.rate)) ||
    l.reduce((sum,m)=>sum+net(m),0n)!==0n) return false;
  if(d.valuation) return verifyValuation(x,d);
  const a=d.settlement;
  const [transit,account]=l;
  if(!transit || !account || new Set(l.map(m=>m.account)).size!==l.length ||
    (d.currency==='MXN' && Number(d.rate)!==1)) return false;
  if(a?.kind==='foreign'){
    const s=d.invoiceSource;
    const netBank=a.fee?.principal??a.bankAmount;
    if(a.fee && (a.fee.document===a.invoiceSupport ||
        !verifyFee({amount:a.bankAmount,rate:a.bankRate,currency:a.bankCurrency},a.fee,l,x.accounts))) return false;
    if(!s?.foreign || d.source || s.direction!=='RECIBIDO' || s.uuid!==a.invoice || !applied(a) ||
      cents(s.total)<cents(a.before) || mxnCents(s.total,d.rate)!==cents(s.totalMxn) ||
      cents(a.bankAmount)<=0n || mxnCents(a.bankAmount,a.bankRate)!==cents(a.paidMxn) ||
      (a.bankCurrency==='MXN' && Number(a.bankRate)!==1) ||
      net(transit)!==-cents(a.paidMxn) || net(account)!==cents(a.bookAmount) ||
      cents(a.bookAmount)-cents(a.fee?.principalMxn??a.paidMxn)!==cents(a.fx)) return false;
    if(a.bankCurrency===d.currency ? cents(a.amount)!==cents(netBank) : !a.equivalence ||
      (d.currency==='USD'?converted(a.amount,a.equivalence)!==cents(netBank):
        converted(netBank,a.equivalence)!==cents(a.amount))) return false;
    const checkUsd=(i:number,value:string,tc:string)=>{
      const m=l[i]!;
      return x.accounts.find(c=>c.id===m.account)?.currency==='USD' ?
        !!m.nominal && cents(m.nominal)===cents(value) && Number(m.rate)===Number(tc) : !m.nominal;
    };
    return checkUsd(0,a.bankAmount,a.bankRate) && checkUsd(1,a.amount,d.rate) &&
      l.slice(2).every(m=>!m.nominal) && l.length===(cents(a.fx)===0n?2:3)+(a.fee?(a.fee.vatAccount?2:1):0);
  }
  if(a?.kind!=='group' || !d.source || d.source.foreign || d.invoiceSource || !unique(a.items)) return false;
  const sign=d.source.direction==='EMITIDO'?1n:-1n;
  if(net(transit)!==sign*cents(a.paidMxn) || cents(a.amount)!==cents(d.source.total) ||
    cents(a.paidMxn)!==cents(d.source.totalMxn) || mxnCents(a.amount,d.rate)!==cents(a.paidMxn)) return false;
  let amount=0n,total=0n,fx=0n;
  for(const part of a.items){
    const day=cents(part.paidMxn)-cents(part.vat)+cents(part.withheldVat);
    const book=cents(part.bookAmount)-cents(part.bookVat)+cents(part.bookWithheldVat);
    if(!applied(part) || sign*(day-book)!==cents(part.fx) || !part.bookRate ||
      mxnCents(part.amount,part.bookRate)!==cents(part.bookAmount) ||
      mxnCents(part.amount,d.rate)!==cents(part.paidMxn)) return false;
    amount+=cents(part.amount);total+=cents(part.paidMxn);fx+=cents(part.fx);
  }
  if(amount!==cents(a.amount) || total!==cents(a.paidMxn) || fx!==cents(a.fx)) return false;
  return d.currency==='MXN' ? l.every(m=>!m.nominal) :
    !!transit.nominal && cents(transit.nominal)===amount &&
    l.reduce((sum,m)=>sum+(net(m)>0n?1n:-1n)*cents(m.nominal??'0'),0n)===0n;
}

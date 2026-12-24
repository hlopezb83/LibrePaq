import { z } from 'zod';
import type { NextDetail, NextDiary } from './rebuild-next';
import { cents, mxnCents, validRate } from './rebuild-fx';

const party=z.string().min(3).max(100).regex(/^[^\p{Cc}]+$/u).refine(v=>v===v.trim());
const order=z.strictObject({
  ref:z.string().regex(/^[A-Z0-9][A-Z0-9/_-]{2,59}$/), client:party, supplier:party, date:z.iso.date(),
  currency:z.enum(['MXN','USD']), amount:z.string().regex(/^(0|[1-9]\d{0,11})\.\d{2}$/),
  rate:z.string().refine(validRate), deposit:z.guid(), payout:z.guid(), account:z.guid()
});
type Order=z.infer<typeof order>;
type Input=Pick<NextDiary,'year'|'accounts'|'documents'|'bankLines'|'capturable'>;
export type MandateChoice={manifest:string;orders?:Order[]};
export const mandateAccounts=(x:Input)=>x.accounts.filter(a=>a.selectable && /^205[.-]/.test(a.code) &&
  a.group==='205.02' && a.name==='Fondos de terceros en administración '+a.currency);

export function parseMandateRows(x:Input,text:string) {
  const lines=text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n');
  if(!text || lines.length>30) throw Error('Indica de 1 a 30 instrucciones en la relación.');
  const accounts=mandateAccounts(x);
  return lines.map((line,i)=>{
    const cells=line.split('\t').map(s=>s.trim());
    const [ref,client,supplier,date,currency,amount,rate,deposit,payout,code]=cells;
    const [account,other]=accounts.filter(a=>a.code===code && a.currency===currency);
    const parsed=order.safeParse({ref,client,supplier,date,currency,amount,rate,deposit,payout,account:account?.id});
    if(cells.length!==10 || other || !parsed.success) throw Error('Fila '+(i+1)+' · Revisa las diez columnas y el código del pasivo.');
    return parsed.data;
  });
}
export function mandateInput(x:Input,manifest:string,rows:Order[]) {
  const doc=x.documents.find(d=>d.id===manifest);
  if(!doc || !x.capturable?.includes(manifest) || rows.length<1 || rows.length>30)
    throw Error('Revisa la relación vigente y el número de instrucciones.');
  const seen=new Set<string>(),accounts=mandateAccounts(x);
  const banks=new Map(x.bankLines.map(b=>[b.line,b]));
  const orders=rows.map((row,i)=>{
    const o=order.parse(row);
    const incoming=banks.get(o.deposit),outgoing=banks.get(o.payout);
    if(seen.has(o.ref)||seen.has(o.deposit)||seen.has(o.payout))
      throw Error('Fila '+(i+1)+' · Ya usaste ese folio o movimiento.');
    if(!incoming || !outgoing || !accounts.some(a=>a.id===o.account && a.currency===o.currency) ||
      o.client.toLowerCase()===o.supplier.toLowerCase() || doc.month!==Number(o.date.slice(0,7).replace('-','')) ||
      !o.date.startsWith(x.year+'-') || (o.currency==='MXN')!==/^1(?:\.0+)?$/.test(o.rate) ||
      mxnCents(o.amount,o.rate)<=0n || [incoming,outgoing].some(b=>b.currency!==o.currency || b.date!==o.date) ||
      cents(incoming.amount)!==cents(o.amount) || cents(outgoing.amount)!==-cents(o.amount))
      throw Error('Fila '+(i+1)+' · Verifica contrapartes, bancos, fecha, divisa, importes y tipo de cambio.');
    seen.add(o.ref);seen.add(o.deposit);seen.add(o.payout);
    return o;
  });
  return {manifest,orders,support:doc.digest,checked:true as const};
}
export function mandateRows(plan:NextDetail):Order[] {
  return (plan.mandates??[]).map(({ref,client,supplier,date,currency,amount,rate,deposit,payout,account})=>
    ({ref,client,supplier,date,currency,amount,rate,deposit,payout,account}));
}

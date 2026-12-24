import {z} from 'zod';
import {specialSchema} from './rebuild-mixed-payments';
import {cents} from './rebuild-fx';
import {decimalAmount} from './rebuild-payment-fee';

type Line={line:string;statement:string;version:number;date:string;currency:string;support:string};
type Amount=Line & ({amount:string;account:string;bankId:string;previous:string} |
  {nominal:string;rate:string;clearing:string});

export function sameStatement(a:Amount,b:Amount){
  if(a.line===b.line || a.currency!==b.currency ||
    (a.date!==b.date && (a.currency!=='MXN' || a.date.slice(0,7)!==b.date.slice(0,7))) || a.statement!==b.statement ||
    a.version!==b.version || a.support!==b.support) return false;
  if('amount' in a) return 'amount' in b && a.account===b.account && a.bankId===b.bankId &&
    a.previous===b.previous && cents(a.amount)<0n && cents(b.amount)<0n;
  return 'nominal' in b && a.clearing!==b.clearing && Number(a.rate)===Number(b.rate) &&
    cents(a.nominal)>0n && cents(b.nominal)>0n;
}
export const outflowAmount=(b:Amount)=>'amount' in b?b.amount.replace(/^-/,''):b.nominal;
export function outflowTotal(b:Amount,vat?:Amount){
  return decimalAmount(cents(outflowAmount(b))+(vat?cents(outflowAmount(vat)):0n));
}
export function pairAmounts(primary:string,vat:string,fee:{amount:string;vat:string;vatRate?:'8'}){
  const net=cents(primary),tax=cents(vat);
  return net>0n && tax>0n && cents(fee.amount)===net && cents(fee.vat)===tax &&
    tax===(net*(fee.vatRate==='8'?8n:16n)+50n)/100n;
}
const value=z.string().regex(/^\d{1,16}(?:\.\d{1,2})?$/);
export const mixedHistory=z.object({uuid:z.guid(),n:z.int().positive(),description:z.string().min(1),
  expense:z.guid(),line:z.guid(),label:z.string(),base:value,vat:value,reverse:z.guid().optional(),
  special:specialSchema.optional()}).nullish();
export type MixedHistory=NonNullable<z.infer<typeof mixedHistory>>;

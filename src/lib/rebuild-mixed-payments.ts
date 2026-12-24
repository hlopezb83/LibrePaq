import {z} from 'zod';
import {cents,mxnCents,validRate} from './rebuild-fx';
import type {MixedState,Service} from './rebuild-mixed-services';

const id=z.guid(),text=z.string().min(1),money=z.string().regex(/^\d{1,14}\.\d{2}$/);
const rate=z.string().refine(validRate);
export const paymentBank=z.object({
  line:id,account:id,label:text,bankId:id,amount:money,date:z.iso.date(),currency:z.enum(['MXN','USD']),
  accountCurrency:z.enum(['MXN','USD']).optional(),opening:z.boolean(),rate:rate.optional(),mxn:money.optional()
});
const item=z.object({uuid:id,n:z.int().positive(),invoice:text,digest:z.string().regex(/^[a-f0-9]{64}$/),
  bankId:id,issuerPacket:id,issuer:text,description:text,vatRate:z.enum(['0','8','16']),base:money,vat:money,
  day:z.iso.date(),other:z.literal(true)});
const account=z.object({id,code:text,name:text});
const special=z.object({
  services:z.array(z.object({item,account})).min(1).max(20),
  banks:z.array(z.object({bank:paymentBank,rate,mxn:money})).min(1).max(20)
});
export type Special=z.infer<typeof special>;
export type GroupChoice={invoice:string;document:string;special:{
  services:{n:number;expense:string}[];banks:{line:string;rate:string}[]}};
export const totalDue=(i:Service)=>cents(i.base)+cents(i.vat);
export const groupedTotals=(s:Special)=>({
  due:s.services.reduce((sum,p)=>sum+totalDue(p.item),0n),
  paid:s.banks.reduce((sum,p)=>sum+cents(p.mxn),0n)
});
const unique=<T,>(a:T[])=>new Set(a).size===a.length;
const numericRate=(r:string)=>mxnCents('1000000.00',r);
function validSpecial(s:Special) {
  const ref=s.services[0]?.item,start=s.banks[0];
  if(!ref || !start || !unique(s.services.map(p=>p.item.n)) || !unique(s.banks.map(p=>p.bank.line))) return false;
  const {due,paid}=groupedTotals(s),b=start.bank;
  if(due!==paid || paid<=0n || paid>=1000000000000000n ||
     (s.banks.length===1 && s.services.length===1 && b.currency==='MXN')) return false;
  if(!s.services.every(({item:i})=>i.uuid===ref.uuid && i.invoice===ref.invoice && i.digest===ref.digest &&
    i.bankId===ref.bankId && i.issuerPacket===ref.issuerPacket && i.issuer===ref.issuer &&
    i.day===ref.day && cents(i.base)>0n && cents(i.vat)===(cents(i.base)*BigInt(i.vatRate)+50n)/100n)) return false;
  const foreign=(b.accountCurrency??b.currency)==='USD';
  let nominal=0n;
  for(const {bank,rate,mxn} of s.banks){
    const fx=numericRate(rate);
    if(bank.bankId!==ref.bankId || bank.date.slice(0,7)!==ref.day.slice(0,7) ||
      bank.currency!==b.currency || bank.opening!==b.opening || bank.account!==b.account ||
      bank.accountCurrency!==b.accountCurrency || cents(mxn)<=0n || cents(mxn)!==mxnCents(bank.amount,rate) ||
      (fx===100000000n)!==(bank.currency==='MXN') || fx>99999900000000n ||
      (foreign && fx!==numericRate(start.rate)) ||
      (!bank.opening && (!bank.rate || !bank.mxn || numericRate(bank.rate)!==fx || cents(bank.mxn)!==cents(mxn)))) return false;
    nominal+=cents(bank.amount);
  }
  return nominal<1000000000000000n && (!foreign || (nominal*numericRate(start.rate)+50000000n)/100000000n===paid);
}
export const specialSchema=special.refine(validSpecial);
export function previewGroup(x:MixedState,choice:GroupChoice) {
  const group=special.safeParse({
    services:choice.special.services.map(p=>({
      item:x.services.find(i=>i.invoice===choice.invoice && i.n===p.n),
      account:x.accounts.find(a=>a.id===p.expense)
    })),
    banks:choice.special.banks.map(p=>{
      const bank=x.paymentBanks?.find(b=>b.line===p.line);
      const paid=bank && validRate(p.rate)?mxnCents(bank.amount,p.rate):0n;
      return {...p,bank,mxn:String(paid/100n)+'.'+String(paid%100n).padStart(2,'0')};
    })
  });
  return group.success?group.data:undefined;
}
export function validGroupChoice(x:MixedState,choice:GroupChoice) {
  const p=previewGroup(x,choice),i=p?.services[0]?.item;
  return !!p && !!i && validSpecial(p) && x.documents.some(d=>d.id===choice.document &&
    d.month===Number(i.day.slice(0,7).replace('-','')));
}

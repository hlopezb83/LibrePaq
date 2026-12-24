import { z } from 'zod';
import { cents, mxnCents, validRate } from './rebuild-fx';
import type { NextDiary } from './rebuild-next';

const money=z.string().regex(/^-?\d{1,13}(?:\.\d{1,2})?$/);
const basis=z.strictObject({account:z.guid(),code:z.string().min(1),nominal:money,bookMxn:money});
const rate=z.string().refine(s=>validRate(s) && !/^0\d|^1(?:\.0+)?$/.test(s) && mxnCents('1000000',s)<=99999900000000n);
export const fxFields={
  fxBalances:z.array(basis).optional(),
  openingFx:z.array(basis.extend({rate})).optional()
};
export const fxDetail=z.strictObject({
  rate,items:z.array(basis.extend({delta:money,finalMxn:money})).min(1),
  lines:z.array(z.strictObject({account:z.guid(),debit:money,credit:money}))
});
export type BankFx=z.infer<typeof fxDetail>;
type Basis=z.infer<typeof basis>;
type Catalog=NextDiary['accounts'];
const limit=1000000000000000n;

// Redondear la magnitud de cada cuenta y restituir el signo, como round(numeric,2).
export function bankProjection(rows:Basis[],tc:string) {
  if(!rows.length || !rate.safeParse(tc).success || !z.array(basis).safeParse(rows).success) return null;
  const items=rows.map(row=>{
    const final=row.nominal.startsWith('-')?-mxnCents(row.nominal.slice(1),tc):mxnCents(row.nominal,tc);
    return {...row,final,change:final-cents(row.bookMxn)};
  });
  const gain=items.reduce((sum,i)=>i.change>0n?sum+i.change:sum,0n);
  const loss=items.reduce((sum,i)=>i.change<0n?sum-i.change:sum,0n);
  if(gain>=limit || loss>=limit || items.some(i=>i.final<=-limit || i.final>=limit ||
    (cents(i.nominal)!==0n && i.final===0n))) return null;
  return {items,gain,loss};
}

function matches(rows:Basis[],catalog:Catalog,field?:'opening'|'balance') {
  return new Set(rows.map(i=>i.account)).size===rows.length && new Set(rows.map(i=>i.code)).size===rows.length &&
    rows.every(i=>catalog.some(a=>a.id===i.account && a.code===i.code && a.currency==='USD' && /^102([.-]|$)/.test(a.code)
      && (!field || cents(a[field])===cents(i.bookMxn))));
}
export function validBankBalances(x:NextDiary) {
  return matches(x.fxBalances??[],x.accounts,'balance') && matches(x.openingFx??[],x.accounts,'opening') &&
    (x.openingFx??[]).every(({rate:tc,...row})=>bankProjection([row],tc)?.items[0]?.change===0n);
}
export function validBankFx(fx:BankFx,catalog:Catalog) {
  const basis=fx.items.map(({account,code,nominal,bookMxn})=>({account,code,nominal,bookMxn}));
  const preview=bankProjection(basis,fx.rate);
  if(!preview || !matches(basis,catalog)) return false;
  const expected=new Map<string,bigint>();
  for(const [index,row] of preview.items.entries()) {
    const item=fx.items[index]!;
    if(cents(item.delta)!==row.change || cents(item.finalMxn)!==row.final) return false;
    if(row.change!==0n) expected.set(row.account,row.change);
  }
  for(const [code,amount] of [['702-01-001',-preview.gain],['701-01-001',preview.loss]] as const) {
    if(amount===0n) continue;
    const accounts=catalog.filter(a=>a.code===code && a.currency==='MXN');
    if(accounts.length!==1) return false;
    expected.set(accounts[0]!.id,amount);
  }
  return expected.size===fx.lines.length && fx.lines.every(l=>{
    const dr=cents(l.debit),cr=cents(l.credit);
    return dr>=0n && cr>=0n && (dr===0n || cr===0n) && expected.get(l.account)===dr-cr && expected.delete(l.account);
  });
}

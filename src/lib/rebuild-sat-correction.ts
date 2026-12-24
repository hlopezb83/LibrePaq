import {z} from 'zod';
import type {NextDetail,NextDiary} from './rebuild-next';
import {cents} from './rebuild-fx';

export const satCorrection=z.strictObject({
  observation:z.string().regex(/^[1-9]\d*$/),year:z.int(),book:z.guid(),packet:z.guid(),
  uuid:z.guid(),amount:z.string().regex(/^\d{1,13}\.\d{2}$/),status:z.literal('pending')
});
export function validCorrection(x:NextDiary,d:Pick<NextDetail,'adjustSat'|'lines'>) {
  const correction=d.adjustSat;
  if(!correction || correction.year!==x.year-1 || correction.book===x.book ||
    ![2,4].includes(d.lines.length)) return false;
  const rates=new Set<string>();
  let credit=0n;
  for(let i=0;i<d.lines.length;i+=2) {
    const cr=d.lines[i]!,dr=d.lines[i+1]!;
    const a=x.accounts.find(a=>a.id===cr.account),b=x.accounts.find(b=>b.id===dr.account);
    const suffix=a?.code.slice(-3);
    if(!a || !b || !suffix || !['001','008'].includes(suffix) || rates.has(suffix) ||
      !a.selectable || !b.selectable || a.currency!=='MXN' || b.currency!=='MXN' ||
      a.code!=='118-01-'+suffix || b.code!=='119-01-'+suffix || a.group!=='118.01' || b.group!=='119.01' ||
      [cr,dr].some(l=>l.currency!=='MXN'||l.rate!=='1'||l.bookRounding||l.nominal!==cr.credit) ||
      cents(cr.credit)<=0n || cr.credit!==dr.debit || cents(cr.debit)!==0n || cents(dr.credit)!==0n) return false;
    rates.add(suffix);
    credit+=cents(cr.credit);
  }
  return credit===cents(correction.amount);
}

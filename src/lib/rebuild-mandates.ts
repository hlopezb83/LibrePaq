import { z } from 'zod';
import { bank } from './rebuild-next-payment';
import { cents, mxnCents, validRate } from './rebuild-fx';
import type { NextDiary, NextDetail } from './rebuild-next';

const party=z.string().trim().min(3).max(100);
const mandate=z.strictObject({
  ref:z.string().regex(/^[A-Z0-9][A-Z0-9/_-]{2,59}$/),client:party,supplier:party,
  date:z.iso.date(),currency:z.enum(['MXN','USD']),rate:z.string().refine(validRate),
  amount:z.string().regex(/^\d{1,12}\.\d{2}$/),mxn:z.string().regex(/^\d{1,13}\.\d{2}$/),
  account:z.guid(),deposit:z.guid(),payout:z.guid(),depositBank:bank,payoutBank:bank
});
export const mandateFields={
  batch:z.literal(true).optional(),manifest:z.guid().optional(),mandates:z.array(mandate).min(1).max(30).optional()
};

export function validMandates(x:Pick<NextDiary,'year'|'accounts'>,d:NextDetail,available?:NextDiary['bankLines']) {
  if(!d.mandates?.length || !d.manifest || d.batch || d.payment || d.bankFx || d.gain!==undefined ||
      d.restricted || d.lines.length || d.period>12) return false;
  const used=new Set<string>(),refs=new Set<string>();
  let last='';
  for(const o of d.mandates) {
    if(refs.has(o.ref) || o.client.toLowerCase()===o.supplier.toLowerCase() ||
       o.date.slice(0,7)!==x.year+'-'+String(d.period).padStart(2,'0') ||
       mxnCents(o.amount,o.rate)!==cents(o.mxn) || cents(o.mxn)<=0n ||
       (o.currency==='MXN')!==/^1(?:\.0+)?$/.test(o.rate) ||
       !x.accounts.some(a=>a.id===o.account && a.selectable && a.currency===o.currency && /^205[.-]/.test(a.code) &&
         a.group==='205.02' && a.name==='Fondos de terceros en administración '+o.currency))return false;
    last=last>o.date?last:o.date;
    refs.add(o.ref);
    for(const [b,id,sign] of [[o.depositBank,o.deposit,1n],[o.payoutBank,o.payout,-1n]] as const) {
      if(used.has(id) || b.line!==id || b.currency!==o.currency || b.date!==o.date ||
         cents(b.amount)!==sign*cents(o.amount) ||
         !x.accounts.some(a=>a.id===b.account && !a.selectable && a.currency===b.currency && /^102[.-]/.test(a.code)) ||
         (available && !available.some(l=>l.line===id && l.hash===b.hash && l.account===b.account &&
           l.version===b.version && l.statement===b.statement && l.amount===b.amount && l.currency===b.currency &&
           l.date===b.date && l.support===b.support && l.bankId===b.bankId))) return false;
      used.add(id);
    }
  }
  return last===d.date;
}

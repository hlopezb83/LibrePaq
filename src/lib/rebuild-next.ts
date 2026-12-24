import { mandateInput, mandateRows, type MandateChoice } from './rebuild-mandate-input';
import { validMandates } from './rebuild-mandates';
import { checkDiaryRevision, withApprovalLock } from './rebuild-approval';
import { bankProjection } from './rebuild-bank-valuation';
import { z } from 'zod';
import { getRequiredSupabase } from './supabase';
import { canReadExerciseReports } from './rebuild-year';
import { verifyChoice, verifyPayment, approvedSupports, eligibleTransferSupport, type PaymentChoice } from './rebuild-next-payment';
import { stamp, detail, header, event, type NextAccess, type NextDiary, type NextStep, type NextCommand, check, entryTotals, sameDate, verifyLines, readNext } from './rebuild-next-state';
export { type NextAccess, type NextDiary, type NextLine, type NextStep, type NextDetail, type NextCommand, pesos, entryTotals, readNext } from './rebuild-next-state';

export function nextSteps(x:NextDiary):NextStep[] {
  if (x.closed || !x.enabled || x.permission==='read') return [];
  const p=x.pending;
  if (!p) return x.permission==='prepare' && !x.owner && (!x.alerts.length || x.satOnly)?['prepare']:[];
  if (x.permission!=='review' || p.mine) return [];
  if ((x.alerts.length && !x.satOnly) || (p.detail.adjustSat && !x.satOnly) || p.detail.restricted || (p.kind==='close' && x.closeBlocked)) return ['reject'];
  if (p.kind==='entry' || (p.step==='review' && x.owner)) return ['approve','reject'];
  return p.step==='prepare' && !x.owner?['review','reject']:['reject'];
}
async function rpc(company:string,year:number,action:NextStep|'list'|'access'|'preview',payload:Record<string,unknown>) {
  check(canReadExerciseReports());
  const {data,error}=await withApprovalLock(action,()=>getRequiredSupabase().rpc('exercise_next',{
    p_company:company,p_year:year,p_action:action,p_data:payload
  }));
  if(action==='access' && error?.code==='42501') return null;
  checkDiaryRevision(error);
  check(!error);
  return data;
}
export async function nextAccess(company:string,year:number) {
  const data=await rpc(company,year,'access',{});
  if(data===null) return null;
  const result=stamp.safeParse(data);
  check(result.success && result.data.company===company && result.data.year===year);
  return result.data;
}
export async function loadNext(access:NextAccess) {
  return readNext(await rpc(access.company,access.year,'list',{}),access);
}
export async function previewNext(view:NextDiary,selection:PaymentChoice|MandateChoice) {
  const x=readNext(view,view);
  check(nextSteps(x).includes('prepare'));
  const choice='manifest' in selection?
    (selection.orders?mandateInput(x,selection.manifest,selection.orders):{manifest:selection.manifest}):verifyChoice(x,selection);
  if('manifest' in choice && !('orders' in choice)) check(x.manifests?.includes(choice.manifest));
  const parsed=header.extend({digest:z.string(),plan:detail}).safeParse(await rpc(x.company,x.year,'preview',{
    book:x.book,generation:x.generation,revision:x.revision,digest:x.digest,choice
  }));
  check(parsed.success);
  const h=parsed.data;
  check(h.company===x.company && h.year===x.year && h.book===x.book && h.generation===x.generation &&
    h.revision===x.revision && h.digest===x.digest && !h.nextBook);
  verifyLines(x,h.plan,'entry');
  if('manifest' in choice) {
    check(h.plan.manifest===choice.manifest && validMandates(x,h.plan,x.bankLines));
    if('orders' in choice) check(JSON.stringify(choice.orders)===JSON.stringify(mandateRows(h.plan)));
  }
  else verifyPayment(x,h.plan,choice);
  return h.plan;
}
export async function sendNext(access:NextAccess,view:NextDiary,cmd:NextCommand) {
  const x=readNext(view,access),reason=cmd.reason.trim();
  check(nextSteps(x).includes(cmd.step) && z.guid().safeParse(cmd.request).success && reason.length>=12 && reason.length<=400);
  const payload:Record<string,unknown>={book:x.book,revision:x.revision,generation:x.generation,
    digest:x.digest,request:cmd.request,reason};
  if(cmd.step==='prepare'){
    check(('adjustSat' in cmd)===!!x.satOnly && (cmd.kind!=='close' || !x.closeBlocked));
    const transfer='choice' in cmd && ('transfer' in cmd.choice || 'yearTransfer' in cmd.choice || 'refund' in cmd.choice || 'undoRefund' in cmd.choice);
    const valuation=cmd.kind==='close' && !!x.fxBalances?.length;
    if(!('manifest' in cmd)) check(!approvedSupports(x,!transfer && !valuation && !x.satOnly).has(cmd.document));
    if('manifest' in cmd) check(x.manifests?.includes(cmd.document) || x.capturable?.includes(cmd.document));
    else check(!x.manifests?.includes(cmd.document));
    if(valuation && cmd.kind==='close') {
      check(cmd.bankFx?.checked===true && bankProjection(x.fxBalances!,cmd.bankFx.rate));
      payload.bankFx={rate:cmd.bankFx.rate,checked:true};
    } else check(!('bankFx' in cmd));
    check(x.documents.some(d=>d.id===cmd.document && (cmd.kind==='entry'||(!x.closeBlocked && d.month===x.year*100+12))));
    Object.assign(payload,{kind:cmd.kind,document:cmd.document});
    if('adjustSat' in cmd) {
      const month=Number(cmd.date.slice(5,7));
      check(sameDate(x.year,cmd.date,month) && x.satOptions?.some(o=>o.adjustSat.observation===cmd.adjustSat) &&
        x.documents.some(d=>d.id===cmd.document && d.month===x.year*100+month));
      Object.assign(payload,{adjustSat:cmd.adjustSat,date:cmd.date});
    } else if('manifest' in cmd) {
      check(cmd.document===cmd.manifest && cmd.plan.manifest===cmd.manifest && validMandates(x,cmd.plan,x.bankLines) &&
        x.documents.some(d=>d.id===cmd.document && d.month===x.year*100+cmd.plan.period));
      payload.choice=x.manifests?.includes(cmd.manifest)?{manifest:cmd.manifest}:mandateInput(x,cmd.manifest,mandateRows(cmd.plan));
    } else if('choice' in cmd) {
      const choice=verifyChoice(x,cmd.choice);
      check(!('fee' in choice) || choice.fee?.document!==cmd.document);
      verifyLines(x,cmd.plan,'entry');
      verifyPayment(x,cmd.plan,choice);
      check(x.documents.some(d=>d.id===cmd.document && d.month===x.year*100+cmd.plan.period && eligibleTransferSupport(cmd.plan,d.digest)));
      Object.assign(payload,{choice});
    } else if(cmd.kind==='entry'){
      check(sameDate(x.year,cmd.date,cmd.period) && entryTotals(x,cmd.lines)?.valid);
      Object.assign(payload,{date:cmd.date,period:cmd.period,lines:cmd.lines});
    }
  } else {
    payload.packet=x.pending?.packet;
    if((x.pending?.detail.manifest || x.pending?.detail.adjustSat) && cmd.step==='approve') {
      check(cmd.verified===true);
      payload.verified=true;
    }
  }
  const result=event.safeParse(await rpc(x.company,x.year,cmd.step,payload));
  check(result.success);
  const ack=result.data;
  check(ack.company===x.company && ack.year===x.year && ack.book===x.book && ack.generation===x.generation &&
    ack.revision===x.revision+1 && ack.step===cmd.step && ack.request===cmd.request &&
    ack.packet===(x.pending?.packet??cmd.request) && ack.kind===(cmd.step==='prepare'?cmd.kind:x.pending?.kind) &&
    !!ack.nextBook===(cmd.step==='approve' && x.pending?.kind==='close') && ack.nextBook!==x.book);
  return ack;
}

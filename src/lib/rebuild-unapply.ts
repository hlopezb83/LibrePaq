import { z } from 'zod';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import type { RebuildWorkspace } from './rebuild-workspace';

const digest=z.string().regex(/^sha256:[a-f0-9]{64}$/);
const signature=z.string().regex(/^[a-f0-9]{64}$/);
const signed=z.string().regex(/^-?\d+\.\d{2}$/);
const amount=z.string().regex(/^\d+\.\d{2}$/);
const currency=z.enum(['MXN','USD']);
const status=z.enum(['pending','approved','rejected']);
const timestamp=z.iso.datetime({offset:true});
const record=z.object({proposal:z.guid(),line:z.guid(),status,date:z.iso.date(),amount:signed});
const planFields=z.object({
  statement:z.guid(),version:z.int().positive(),support:digest,account:z.string(),currency,signature,
  changes:z.array(z.object({line:z.guid(),version:z.int().positive(),date:z.iso.date(),amount:signed,
    reference:z.string(),nextDate:z.iso.date().nullable(),nextAmount:signed.nullable()})),
  parts:z.array(record.extend({currency,journal:z.string(),movement:z.string(),nominal:amount,
    rate:z.string().regex(/^\d+\.\d{8}$/),mxn:amount})),
  transit:z.array(record.extend({transit:z.string()})),journals:z.array(z.string())
});
const documentPlan=planFields.extend({kind:z.undefined().optional()}).refine(p=>
  p.changes.length>0 && p.parts.length+p.transit.length>0 &&
  p.changes.every(c=>c.version<p.version && (c.nextDate===null)===(c.nextAmount===null)) &&
  p.journals.every(j=>p.parts.some(r=>r.journal===j && r.status==='approved')));
const groupPlan=planFields.extend({kind:z.literal('allocation_group'),targetGroup:z.guid(),bookId:z.guid(),
  impact:z.array(z.object({line:z.guid(),date:z.iso.date(),amount:signed,currency,appliedBefore:amount,
    appliedAfter:amount,remainingBefore:amount,remainingAfter:amount})).min(1)
}).refine(p=>p.changes.length===0 && p.transit.length===0 && p.parts.length>0 &&
  p.parts.every(part=>part.proposal===p.targetGroup && part.status==='approved') &&
  p.impact.every(item=>item.currency===p.currency && p.parts.some(part=>part.line===item.line)) &&
  p.parts.every(part=>p.impact.some(item=>item.line===part.line)) &&
  new Set(p.impact.map(item=>item.line)).size===p.impact.length);
const plan=z.union([documentPlan,groupPlan]);
const scope=z.object({company:z.string(),year:z.int(),run:z.guid(),revision:z.int().nonnegative(),
  permission:z.enum(['prepare','review','read'])});
const report=scope.extend({
  stop:z.enum(['sealed','locked','source','evidence']).nullable(),options:z.array(plan),
  history:z.array(z.object({
    proposal:z.guid(),status,details:plan,evidence:digest,reason:z.string(),canApprove:z.boolean(),
    preparedBy:z.guid(),preparedAt:timestamp,reviewedBy:z.guid().nullable(),reviewedAt:timestamp.nullable(),
    reviewReason:z.string().nullable(),decision:z.guid().nullable()
  }))
});
const receipt=scope.extend({
  action:z.enum(['prepare','approve','reject']),proposal:z.guid(),request:z.guid(),signature,evidence:digest
});
export type UnapplyPlan=z.infer<typeof plan>;
export type UnapplyReport=z.infer<typeof report>;
export type UnapplyAction={request:string;signature:string;reason:string;evidence:string;targetGroup?:string} &
  ({action:'prepare'} | {action:'approve'|'reject';proposal:string});
const invalid='Actualiza el ejercicio y verifica la propuesta, la versión y tu autorización.';
function context(w:RebuildWorkspace,info:z.infer<typeof scope>,step:number) {
  const m=w.model;
  if (!m?.simulation || m.company!==w.company || m.year!==w.year || m.permission!==w.permission ||
    info.company!==w.company || info.year!==w.year || info.permission!==w.permission ||
    info.run!==m.run || info.revision!==m.revision+step) throw Error(invalid);
}

export function readUnapply(data:unknown,w:RebuildWorkspace) {
  const q=report.safeParse(data);
  if (!q.success) throw Error(invalid);
  const r=q.data;
  context(w,r,0);
  if ((r.stop && r.options.length) || r.options.some(p=>p.kind==='allocation_group' &&
    p.bookId!==w.model?.books.draft.id)) throw Error(invalid);
  for (const h of r.history) {
    const pending=h.status==='pending';
    if ([h.decision,h.reviewReason,h.reviewedBy,h.reviewedAt].some(x=>pending!==(x===null)) ||
      h.preparedBy===h.reviewedBy || (h.canApprove && (!pending || r.permission!=='review' ||
        !r.options.some(p=>p.signature===h.details.signature && p.statement===h.details.statement)))) throw Error(invalid);
  }
  return r;
}

async function call(w:RebuildWorkspace,cmd?:UnapplyAction,targetGroup?:string) {
  if (!w.model || w.frozen || !isCloudBackendActive() || isGuestDemoMode()) throw Error(invalid);
  context(w,w.model,0);
  const payload:Record<string,unknown>={run:w.model.run,revision:w.model.revision};
  const group=cmd?.targetGroup??targetGroup;
  if (group!==undefined && !z.guid().safeParse(group).success) throw Error(invalid);
  if (group!==undefined && (!cmd || cmd.action==='prepare')) payload.targetGroup=group;
  if (cmd) {
    // En workspace, sourceChanged también incluye el propio bloqueo de la lectura.
    // La RPC distingue un cambio del diario de una corrección bancaria verificable.
    if ((!w.blocked && !group) || !z.guid().safeParse(cmd.request).success || !signature.safeParse(cmd.signature).success ||
      !digest.safeParse(cmd.evidence).success) throw Error(invalid);
    if (group && cmd.action!=='reject' && (w.blocked || w.model.sourceChanged)) throw Error(invalid);
    if (cmd.action==='prepare') {
      if (w.permission!=='prepare' || !w.documents.some(d=>d.digest===cmd.evidence && Math.floor(d.month/100)===w.year))
        throw Error(invalid);
      payload.evidence=cmd.evidence;
    } else {
      if (w.permission!=='review' || !z.guid().safeParse(cmd.proposal).success) throw Error(invalid);
      payload.proposal=cmd.proposal;
    }
    const reason=cmd.reason.trim();
    if (reason.length<8 || reason.length>300 || /\p{Cc}/u.test(reason))
      throw Error('Escribe el motivo en una sola línea de 8 a 300 caracteres.');
    Object.assign(payload,{signature:cmd.signature,reason,request:cmd.request});
  }
  const {data,error}=await getRequiredSupabase().rpc('unapply_exercise',{
    p_company:w.company,p_year:w.year,p_action:cmd?.action??'list',p_data:payload
  });
  if (error) throw Error(invalid);
  return data;
}

export async function listUnapply(w:RebuildWorkspace,targetGroup?:string) {
  const result=readUnapply(await call(w,undefined,targetGroup),w);
  if (targetGroup && result.options.some(option=>option.kind!=='allocation_group' || option.targetGroup!==targetGroup))
    throw Error(invalid);
  return result;
}
export async function confirmUnapply(w:RebuildWorkspace,cmd:UnapplyAction) {
  const result=receipt.safeParse(await call(w,cmd));
  if (!result.success) throw Error(invalid);
  const ack=result.data;
  context(w,ack,1);
  if (ack.request!==cmd.request || ack.proposal!==(cmd.action==='prepare'?cmd.request:cmd.proposal) ||
    ack.action!==cmd.action || ack.evidence!==cmd.evidence || ack.signature!==cmd.signature) throw Error(invalid);
  return ack;
}

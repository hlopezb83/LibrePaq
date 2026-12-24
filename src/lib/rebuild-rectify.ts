import { z } from 'zod';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import type { RebuildWorkspace } from './rebuild-workspace';

const signature = z.string().regex(/^[a-f0-9]{64}$/);
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const amount = z.string().regex(/^-?\d+\.\d{2}$/);
const timestamp = z.iso.datetime({offset:true});
const change = z.discriminatedUnion('kind',[
  z.object({ kind:z.literal('support'),signature,target:z.guid(),replacement:z.guid(),
    before:z.string(),after:z.string(),oldDigest:digest,newDigest:digest,revisions:z.array(z.int().positive()).min(1) }),
  z.object({ kind:z.literal('statement'),signature,target:z.guid(),support:digest,version:z.int().positive(),
    account:z.string(),currency:z.enum(['MXN','USD']),reserved:z.boolean(),
    lines:z.array(z.object({
      id:z.guid(),line:z.guid(),version:z.int().positive(),amount,date:z.iso.date(),
      page:z.int().positive(),reference:z.string(),nextDate:z.iso.date().nullable(),
      nextAmount:amount.nullable(),nextReference:z.string().nullable(),nextPage:z.int().positive().nullable()
    })).min(1) })
]);
const receipt = z.object({
  company:z.string(),year:z.int(),run:z.guid(),permission:z.enum(['read','prepare','review']),
  revision:z.int().nonnegative(),receiptRevision:z.int().positive().nullable(),request:z.guid().nullable(),
  sourceChanged:z.boolean(),options:z.array(change),
  history:z.array(z.object({
    proposal:z.guid(),decision:z.guid().nullable(),status:z.enum(['approved','pending','rejected']),
    preparedBy:z.guid(),preparedAt:timestamp,reviewedBy:z.guid().nullable(),reviewedAt:timestamp.nullable(),
    reason:z.string(),reviewReason:z.string().nullable(),canApprove:z.boolean(),details:change
  }))
});
export type Rectification = z.infer<typeof change>;
export type RectificationReport = z.infer<typeof receipt>;
export type RectificationAction = { action:'prepare'|'approve'|'reject'; request:string; reason:string; id:string };

const invalid = 'Actualiza el ejercicio para verificar la rectificación y los permisos del despacho.';
export function readRectifications(data: unknown, w: RebuildWorkspace, cmd?: RectificationAction): RectificationReport {
  const model = w.model;
  const result = receipt.safeParse(data);
  if (!result.success || !model) throw Error(invalid);
  const s = result.data;
  if (s.run !== model.run || s.company !== w.company || s.year !== w.year || s.permission !== w.permission ||
      (cmd ? (s.request !== cmd.request || s.receiptRevision !== model.revision+1 || s.revision < model.revision+1)
        : (s.request !== null || s.receiptRevision !== null || s.revision !== model.revision))) throw Error(invalid);
  for (const item of s.history) {
    const pending = item.status === 'pending';
    if (pending !== (item.decision === null) || pending !== (item.reviewedBy === null) ||
        pending !== (item.reviewedAt === null) || pending !== (item.reviewReason === null) ||
        item.preparedBy === item.reviewedBy || (item.canApprove && (!pending || s.permission !== 'review' || s.sourceChanged)))
      throw Error(invalid);
  }
  if (cmd && !s.history.some(h => cmd.action==='prepare' ?
      h.proposal === cmd.request && h.details.signature === cmd.id :
      h.proposal === cmd.id && h.decision === cmd.request && h.status === (cmd.action==='approve'?'approved':'rejected')))
    throw Error(invalid);
  return s;
}

export async function rectify(w: RebuildWorkspace, cmd?: RectificationAction) {
  const model = w.model;
  if (!model?.simulation || model.company !== w.company || model.year !== w.year || model.permission !== w.permission ||
    !isCloudBackendActive() || isGuestDemoMode()) throw Error(invalid);
  const payload:Record<string,unknown> = { run:model.run,revision:model.revision };
  if (cmd) {
    const preparing = cmd.action === 'prepare';
    if (w.frozen || !w.blocked || (preparing ? w.permission !== 'prepare' : w.permission !== 'review') ||
      !z.guid().safeParse(cmd.request).success || !(preparing ? signature : z.guid()).safeParse(cmd.id).success)
      throw Error(invalid);
    const reason = cmd.reason.trim();
    if (reason.length < 8 || reason.length > 300 || /\p{Cc}/u.test(reason))
      throw Error('Escribe el motivo en una sola línea de 8 a 300 caracteres.');
    payload.reason = reason;
    payload.request = cmd.request;
    payload[preparing ? 'signature' : 'proposal'] = cmd.id;
  }
  const { data,error } = await getRequiredSupabase().rpc('rectify_exercise',{
    p_company:w.company,p_year:w.year,p_action:cmd?.action ?? 'list',p_data:payload
  });
  if (error) {
    if (error.code==='42501') throw Error('Comprueba tu autorización y que la revisión la haga otra persona.');
    if (error.code==='40001') throw Error('Cambió el corte o la evidencia. Actualiza y revisa las versiones.');
    throw Error(invalid);
  }
  return readRectifications(data,w,cmd);
}

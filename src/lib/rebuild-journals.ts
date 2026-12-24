import { z } from 'zod';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { formatAmount } from '../shared/rebuild-comparison';
import type { RebuildWorkspace } from './rebuild-workspace';

const amount = z.string().regex(/^\d+\.\d{2}$/);
const journal = z.object({
  id:z.string().min(1), kind:z.string().min(1), folio:z.string().min(1), period:z.int().min(1).max(13),
  date:z.iso.date(), lines:z.int().min(2), debit:amount, credit:amount
}).refine(j=>j.debit===j.credit && BigInt(j.debit.replace('.',''))>0n);
const scope = z.object({
  company:z.string(),year:z.int(),run:z.guid(),revision:z.int().nonnegative(),
  permission:z.enum(['prepare','review','read'])
});
const preview = scope.extend({items:z.array(journal),blocked:z.boolean()});
const receipt = scope.extend({
  request:z.guid(),firstRevision:z.int().positive(),evidence:z.string(),journals:z.array(z.string())
});
export type JournalPreview = z.infer<typeof preview>;
export type JournalSelection = { request:string; journals:string[]; evidence:string };

const invalid='Actualiza el ejercicio para comprobar la selección y la autorización del despacho.';
function validate(w:RebuildWorkspace, info:z.infer<typeof scope>) {
  if (!w.model?.simulation || info.run!==w.model.run || info.company!==w.company || info.year!==w.year ||
      info.permission!==w.permission || w.model.permission!==w.permission ||
      w.model.company!==w.company || w.model.year!==w.year) throw Error(invalid);
}

export function journalTotal(items:JournalPreview['items']) {
  return formatAmount(items.reduce((sum,j)=>sum+BigInt(j.debit.replace('.','')),0n));
}

export function readJournals(data:unknown,w:RebuildWorkspace) {
  const result=preview.safeParse(data);
  if (!result.success) throw Error(invalid);
  const q=result.data;
  validate(w,q);
  if (q.revision!==w.model?.revision || new Set(q.items.map(j=>j.id)).size!==q.items.length ||
    q.items.some(j=>Number(j.date.slice(0,4))!==q.year)) throw Error(invalid);
  return q;
}

async function call(w:RebuildWorkspace,selection?:JournalSelection) {
  if (!w.model || w.frozen || !isCloudBackendActive() || isGuestDemoMode()) throw Error(invalid);
  validate(w,w.model);
  const {data,error}=await getRequiredSupabase().rpc('exercise_journals',{
    p_company:w.company,p_year:w.year,p_action:selection?'confirm':'preview',
    p_data:{run:w.model.run,revision:w.model.revision,...selection}
  });
  if (error) throw Error(invalid);
  return data;
}

export async function previewJournals(w:RebuildWorkspace) {
  return readJournals(await call(w),w);
}

export async function confirmJournals(w:RebuildWorkspace,preview:JournalPreview,selection:JournalSelection) {
  const q=readJournals(preview,w);
  const {request,evidence,journals}=selection;
  if (w.permission!=='prepare' || w.blocked || q.blocked || w.model?.sourceChanged ||
    !z.guid().safeParse(request).success || journals.length<1 || journals.length>100 ||
    new Set(journals).size!==journals.length || !journals.every(id=>q.items.some(j=>j.id===id)) ||
    !w.documents.some(d=>d.digest===evidence && Math.floor(d.month/100)===w.year))
    throw Error(invalid);
  const result=receipt.safeParse(await call(w,{request,evidence,journals}));
  if (!result.success) throw Error(invalid);
  const ack=result.data;
  validate(w,ack);
  if (ack.firstRevision!==q.revision+1 || ack.revision!==q.revision+journals.length || ack.request!==request ||
    ack.evidence!==evidence || ack.journals.length!==journals.length || ack.journals.some((id,i)=>id!==journals[i]))
    throw Error(invalid);
  return ack;
}

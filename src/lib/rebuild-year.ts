import { z } from 'zod';
import { getRequiredSupabase, isCloudBackendActive, isCiMockSupabaseMode } from './supabase';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import type { RebuildWorkspace } from './rebuild-workspace';
import { pilot2027 } from '../shared/pilot2027';

export function canReadExerciseReports() {
  // En la nube cada RPC valida piloto, empresa, ejercicio y rol. El indicador local solo habilita el simulador.
  return isCloudBackendActive() && !isGuestDemoMode() && (pilot2027 || !isCiMockSupabaseMode());
}

const count = z.int().nonnegative();
const number = z.string().regex(/^\d+(?:\.\d{1,2})?$/);
const step = z.enum(['seal','review','reject','activate']);
const period = z.object({period:z.int().min(1).max(13),journals:count,lines:count,debit:number,credit:number});
const header = z.object({
  company:z.string(),year:z.int(),run:z.guid(),revision:count,generation:count,active:z.guid(),
  digest:z.string().regex(/^[0-9a-f]{64}$/),simulation:z.literal(true)
});
const preview = header.extend({
  snapshotId:z.guid(),draftId:z.guid(),target:z.guid(),owner:z.boolean(),enabled:z.boolean(),
  stage:z.enum(['draft','sealed','reviewed']),document:z.guid().nullable(),packet:z.guid().nullable(),
  snapshot:z.array(period).length(13),draft:z.array(period).length(13),nextJournals:count,
  alerts:z.array(z.string()),history:z.array(z.object({
    step,at:z.iso.datetime({offset:true}),generation:count,reason:z.string(),request:z.guid(),
    target:z.guid(),document:z.guid(),packet:z.guid()
  }))
});
const receipt = header.extend({request:z.guid(),step,packet:z.guid()});

export type YearPreview = z.infer<typeof preview>;
export type YearStep = z.infer<typeof step>;
type Decision = { step:YearStep; request:string; document:string; reason:string };

function valid(ok:unknown): asserts ok {
  if (!ok) throw Error('Actualiza el ejercicio y comprueba de nuevo la generación y sus autorizaciones.');
}

export function verifyYear(w:RebuildWorkspace,data:unknown): YearPreview {
  const parsed = preview.safeParse(data);
  valid(parsed.success);
  const x = parsed.data;
  const {model:m} = w;
  valid(w.yearEnabled && m && x.company===w.company && x.year===w.year && x.run===m.run &&
    x.revision===m.revision && x.generation===w.generation && x.active===w.activeBook &&
    x.snapshotId===m.books.snapshot.id && x.draftId===m.books.draft.id &&
    x.target===(x.active===x.snapshotId ? x.draftId : x.snapshotId) && x.active!==x.target &&
    (x.stage==='draft' ? !x.packet && !x.document : x.packet && x.document));
  for (const [periods,book] of [[x.snapshot,m.books.snapshot],[x.draft,m.books.draft]] as const) {
    valid(periods.every((p,i)=>p.period===i+1) &&
      periods.reduce((sum,p)=>sum+p.journals,0)===book.journals);
  }
  return x;
}

export function stepsFor(w:RebuildWorkspace,x:YearPreview): YearStep[] {
  if (!x.enabled || w.permission==='read') return [];
  const ok = !x.alerts.length && !w.blocked && !w.model?.sourceChanged;
  if (x.stage==='draft') return ok && w.permission==='prepare' && !x.owner ? ['seal'] : [];
  if (w.permission!=='review') return [];
  if (!ok) return ['reject'];
  if (x.stage==='sealed' && !x.owner) return ['review','reject'];
  if (x.stage==='reviewed' && x.owner) return ['activate','reject'];
  return ['reject'];
}

export async function loadYear(w:RebuildWorkspace) {
  valid(w.yearEnabled && isCloudBackendActive() && !isGuestDemoMode());
  const {data,error} = await getRequiredSupabase().rpc('exercise_version',{
    p_company:w.company,p_year:w.year,p_action:'preview',p_data:{}
  });
  valid(!error);
  return verifyYear(w,data);
}

export async function confirmYear(w:RebuildWorkspace,report:YearPreview,choice:Decision) {
  valid(isCloudBackendActive() && !isGuestDemoMode());
  const x=verifyYear(w,report);
  const {step,request,document}=choice;
  const reason=choice.reason.trim();
  valid(stepsFor(w,x).includes(step) && z.guid().safeParse(request).success &&
    reason.length>=12 && reason.length<=400 && (step==='seal'
      ? w.documents.some(d=>d.id===document && d.month===w.year*100+12 && d.kind==='support')
      : document===x.document));
  const {data,error} = await getRequiredSupabase().rpc('exercise_version',{
    p_company:w.company,p_year:w.year,p_action:step,p_data:{
      run:x.run,revision:x.revision,generation:x.generation,target:x.target,digest:x.digest,document,request,reason,
      ...(x.packet ? {packet:x.packet} : {})
    }
  });
  const result=receipt.safeParse(data);
  valid(!error && result.success);
  const r=result.data;
  valid(r.request===request && r.step===step && r.packet===(x.packet ?? request) &&
    r.company===w.company && r.year===w.year && r.run===x.run && r.revision===x.revision &&
    r.digest===x.digest && r.generation===x.generation+(step==='activate' ? 1 : 0) &&
    r.active===(step==='activate' ? x.target : x.active));
  return r;
}

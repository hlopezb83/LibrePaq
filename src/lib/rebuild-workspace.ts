import { z } from 'zod';
import { readRebuildComparison, type RebuildComparison, type RebuildScope } from '../shared/rebuild-comparison';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { statementReceiptSchema } from './librecarga/estados';
import type { CashRequest } from './rebuild-cash';
import type { DatabaseFunctions } from './database-rpcs.types';

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const currency = z.enum(['MXN','USD']);
const document = z.object({
  id:z.guid(), month:z.int(), name:z.string().min(1), label:z.string().min(1), digest,
  kind:z.string().regex(/^(?:support|receipt)$/)
});
const statement = z.object({
  statement:z.guid(), version:z.int().positive(), bankId:z.guid(), accountId:z.guid().nullable(),
  currency, from:z.iso.date(), to:z.iso.date(), support:digest,
  status:z.enum(['received','review','verified','withdrawn']),
  receipt:statementReceiptSchema.optional(),
  previous:z.array(z.object({
    id:z.guid(),version:z.int().positive(),date:z.iso.date(),amount:z.string().regex(/^-?\d+(?:\.\d{1,2})?$/)
  })).optional(),
  canImport:z.boolean(), needsReview:z.boolean(), reason:z.string().nullable(),
  lines:z.array(z.object({
    id:z.guid(), date:z.iso.date(), amount:z.string().regex(/^-?\d+(?:\.\d{1,2})?$/),
    reference:z.string(), page:z.int().positive(), imported:z.boolean()
  }))
});
const link = z.object({
  revision:z.int().nonnegative(), operation:z.string().min(1), documentId:z.guid().nullable(),
  valid:z.boolean(), request:z.guid()
});
const access = z.strictObject({
  company:z.string().min(1), year:z.int(), permission:z.enum(['prepare','review','read'])
});
const envelope = z.object({
  workspace:z.object({
    ...access.shape,
    documents:z.array(document), links:z.array(link), statements:z.array(statement), blocked:z.boolean(),
    yearEnabled:z.literal(true).optional(),generation:z.int().nonnegative().optional(),
    frozen:z.boolean().optional(),activeBook:z.guid().optional(),recovery:z.literal(true).optional(),
    banks:z.array(z.object({ bankId:z.guid(), bank:z.string().min(1), last4:z.string().regex(/^\d{4}$/), currency }))
  })
});

export type RebuildDocument = z.infer<typeof document>;
export type RebuildWorkspace = z.infer<typeof envelope>['workspace'] & { model:RebuildComparison | null };
export type WorkspaceCommand =
  | { action:'start'; request:string }
  | { action:'bank'; request:string; code:string; bankId:string; validFrom:string; validTo?:string; evidence:string }
  | { action:'cash'; request:CashRequest }
  | { action:'import'; request:string; statementId:string; version:number; accountId:string; lines:string[] };

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw Error('Actualiza el ejercicio y comprueba la cuenta, el soporte y tu autorización.');
}

// La RPC de consulta puede acreditar al usuario aunque todavía no haya un corte.
// Solo la respuesta sin comparativo puede representar ese estado inicial.
export function readWorkspace(data: unknown, scope: RebuildScope): RebuildWorkspace {
  try {
    const { workspace:w } = envelope.parse(data);
    const { company, year } = scope;
    requireValid(w.company === company && w.year === year);
    const initial = Object.keys(data as object).length === 1;
    const model = initial ? null : readRebuildComparison(data,scope);
    if (!model) requireValid(!scope.run && scope.minimumRevision === undefined && !w.links.length && !w.statements.length);
    else requireValid(model.permission === w.permission && model.cash);
    if (w.recovery) requireValid(w.yearEnabled);
    if (w.yearEnabled) requireValid(model && w.generation !== undefined && w.frozen === (w.generation>0) &&
      (w.recovery ? w.generation>=2 && !!w.activeBook && w.activeBook!==model.books.snapshot.id &&
        w.activeBook!==model.books.draft.id :
        w.activeBook === (w.generation%2 ? model.books.draft.id : model.books.snapshot.id)));
    const ids = new Set(w.documents.map(d => d.id));
    requireValid(ids.size === w.documents.length && w.documents.every(d =>
      d.month === (year-1)*100+12 || (d.month >= year*100+1 && d.month <= year*100+12)));
    requireValid(w.links.every(l => l.revision <= (model?.revision ?? -1) &&
      (l.valid ? l.documentId === null || ids.has(l.documentId) : w.blocked)));
    requireValid(new Set(w.statements.map(s => s.statement)).size === w.statements.length);
    for (const s of w.statements) {
      requireValid(s.from <= s.to && s.from <= year+'-12-31' && s.to >= year+'-01-01');
      requireValid(s.status === 'verified' || !s.lines.length);
      if (s.receipt) requireValid(s.receipt.id === s.statement && s.receipt.version === s.version &&
        s.receipt.status === s.status && s.receipt.support === s.support && s.receipt.from === s.from &&
        s.receipt.to === s.to && s.receipt.currency === s.currency);
      if (s.previous?.length) requireValid(w.blocked && !s.canImport &&
        s.previous.every(p => p.version < s.version && p.date.startsWith(year+'-')));
      requireValid(new Set(s.lines.map(l => l.id)).size === s.lines.length &&
        s.lines.every(l => l.date >= s.from && l.date <= s.to && l.date.startsWith(year+'-')));
      if (s.canImport) requireValid(w.permission === 'prepare' && !s.needsReview && !s.reason &&
        s.status === 'verified' && s.lines.some(l => !l.imported) &&
        model?.books.draft.accounts.some(a => a.id === s.accountId && a.bankId === s.bankId &&
          a.currency === s.currency && a.isBank && a.postable) &&
        model.cash?.openings.some(o => o.accountId === s.accountId && o.status === 'approved'));
    }
    return { ...w,model };
  } catch {
    // Ni datos del expediente ni fragmentos de las respuestas llegan al mensaje del operador.
    throw Error('No se pudo verificar el ejercicio y sus soportes. Actualiza antes de continuar.');
  }
}

async function query(company:string, year:number, action:'access'|'workspace') {
  if (isGuestDemoMode() || !isCloudBackendActive()) return null;
  const { data,error } = await getRequiredSupabase().rpc('rebuild_exercise',{
    p_company:company, p_year:year, p_action:action, p_data:{}
  });
  if (error) {
    if (['42501','42883','PGRST202'].includes(error.code)) return null;
    throw Error('No se pudo consultar el ejercicio. Verifica tu conexión.');
  }
  return data;
}

// El panel cerrado solo comprueba la autorización del despacho para ese ejercicio.
export async function hasWorkspaceAccess(company:string, year:number): Promise<boolean> {
  const data = await query(company,year,'access');
  if (data === null) return false;
  const result = access.safeParse(data);
  requireValid(result.success && result.data.company === company && result.data.year === year);
  return true;
}

export async function loadWorkspace(company:string, year:number): Promise<RebuildWorkspace | null> {
  const data = await query(company,year,'workspace');
  if (data === null) return null;
  const w = readWorkspace(data,{company,year});
  requireValid(!w.model || (w.model.request === null && w.model.receiptRevision === null));
  return w;
}

type Request = DatabaseFunctions['rebuild_exercise']['Args'];

function buildRequest(w: RebuildWorkspace, cmd: WorkspaceCommand): Request {
  const { model, permission, company, year } = w;
  const scope = { p_company:company,p_year:year };
  requireValid(!w.blocked && !w.frozen && permission !== 'read');
  if (cmd.action === 'start') {
    requireValid(!model && permission === 'prepare');
    return { ...scope,p_action:'start',p_data:{request:cmd.request} };
  }
  requireValid(model?.simulation && model.cash && !model.sourceChanged && model.permission === permission &&
    model.company === company && model.year === year);
  if (cmd.action === 'cash') {
    const { p_company,p_year,p_action,p_data } = cmd.request;
    const actions = permission === 'review' ? ['reviewOpening','reviewGroup','reviewTransit'] :
      ['opening','record','allocate','clearTransit'];
    requireValid(p_company === company && p_year === year && actions.includes(p_action) &&
      p_data.run === model.run && p_data.revision === model.revision);
    const proof = w.documents.find(d => d.digest === p_data.evidence);
    const fromPriorYear = ['opening','reviewOpening','clearTransit','reviewTransit'].includes(p_action);
    requireValid(proof && (Math.floor(proof.month/100) === year || fromPriorYear && proof.month === (year-1)*100+12));
    if (p_action === 'opening' && Array.isArray(p_data.transit)) {
      requireValid(p_data.transit.every(t => w.documents.some(d => d.digest === t?.evidence)));
    }
    return { ...scope,p_action,p_data };
  }
  const base = { request:cmd.request,run:model.run,revision:model.revision };
  if (cmd.action === 'bank') {
    const { code,bankId,validFrom,validTo,evidence } = cmd;
    requireValid(permission === 'review' && w.banks.some(b => b.bankId === bankId) &&
      w.documents.some(d => d.digest === evidence) &&
      !model.books.draft.accounts.some(a => a.code === code || a.bankId === bankId));
    return { ...scope,p_action:'bank',p_data:{ ...base,code,bankId,validFrom,...(validTo ? {validTo} : {}),evidence } };
  }
  const s = w.statements.find(row => row.statement === cmd.statementId && row.version === cmd.version);
  requireValid(permission === 'prepare' && s?.canImport && s.status === 'verified' && !s.reason &&
    !s.needsReview && s.accountId === cmd.accountId && cmd.lines.length > 0 && cmd.lines.length <= 100 &&
    new Set(cmd.lines).size === cmd.lines.length &&
    cmd.lines.every(id => s.lines.some(l => l.id === id && !l.imported)));
  return { ...scope,p_action:'importBridge',p_data:{ ...base,statement:s.statement,version:s.version,
    accountId:s.accountId,lines:cmd.lines,evidence:s.support } };
}

export async function submitWorkspace(w: RebuildWorkspace, cmd: WorkspaceCommand): Promise<RebuildWorkspace> {
  requireValid(isCloudBackendActive() && !isGuestDemoMode());
  const request = buildRequest(w,cmd);
  const id = request.p_data.request;
  requireValid(z.guid().safeParse(id).success);
  const revision = w.model ? w.model.revision+1 : 0;
  const { data,error } = await getRequiredSupabase().rpc('rebuild_exercise',request);
  if (error) {
    if (error.code === '40001') throw Error('Cambió el corte o su revisión. Actualiza el comparativo.');
    if (error.code === '42501') throw Error('Verifica tu autorización con el despacho.');
    throw Error('Verifica el ejercicio y los soportes antes de repetir la solicitud.');
  }
  const next = readWorkspace(data,{company:w.company,year:w.year,run:w.model?.run,minimumRevision:revision});
  // En una reentrega la revisión actual puede haber avanzado, el acuse siempre es el original.
  if (next.permission !== w.permission || !next.model || next.model.request !== id ||
    next.model.receiptRevision !== revision || (w.model && (next.model.sourceDigest !== w.model.sourceDigest ||
      next.model.books.snapshot.id !== w.model.books.snapshot.id || next.model.books.draft.id !== w.model.books.draft.id))) {
    throw Error('No se pudo verificar el acuse. Consulta el ejercicio antes de repetir la operación.');
  }
  return next;
}

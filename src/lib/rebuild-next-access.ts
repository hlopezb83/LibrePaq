import {z} from 'zod';
import {canReadExerciseReports} from './rebuild-year';
import {getRequiredSupabase} from './supabase';

const id=z.guid(),permission=z.enum(['read','prepare','review','none']);
const header=z.object({company:z.string().min(1),year:z.int(),book:id,generation:z.int().positive(),
  revision:z.int().nonnegative(),simulation:z.literal(true),owner:id,closed:z.boolean()});
const member=z.object({actor:id,label:z.string().min(1),owner:z.boolean(),eligible:z.boolean(),canReview:z.boolean(),permission});
const change=z.object({request:id,actor:id,previous:permission,permission});
const receipt=header.extend(change.shape);
const view=header.extend({digest:z.string().regex(/^[a-f0-9]{64}$/),members:z.array(member),
  history:z.array(change.extend({signedBy:id.nullable(),expired:z.boolean().optional(),label:z.string().min(1).nullish(),
    at:z.iso.datetime({offset:true}),revision:z.int().positive(),reason:z.string()}))});
export type AccessScope={company:string;year:number;owner:string};
export type AccessView=z.infer<typeof view>;
export type AccessMode=z.infer<typeof permission>;
export type AccessChange={actor:string;permission:AccessMode;reason:string;verified:boolean};
export const accessNames={read:'Consultar',prepare:'Preparar',review:'Revisar y autorizar',none:'Sin acceso'};
function check(ok:unknown):asserts ok {
  if(!ok) throw Error('Actualiza los permisos del ejercicio y confirma la acreditación del despacho.');
}
function checkScope(x:AccessScope,s:AccessScope){check(x.company===s.company && x.year===s.year && x.owner===s.owner);}
export function readAccessView(data:unknown,s:AccessScope){
  const x=view.parse(data);
  checkScope(x,s);
  check(x.members.filter(m=>m.owner).length===1 && x.members.every(m=>m.owner===(m.actor===s.owner) &&
    (!m.owner || (m.eligible && m.canReview))) && new Set(x.members.map(m=>m.actor)).size===x.members.length &&
    x.revision===x.history.length && x.history.every((h,i)=>
      (h.expired?h.signedBy===null && h.permission==='none' && h.actor!==s.owner:h.signedBy===s.owner) &&
      h.revision===x.revision-i &&
      h.permission!==h.previous) && new Set(x.history.map(h=>h.request)).size===x.history.length);
  return x;
}
export function accessOptions(x:AccessView,m:AccessView['members'][number]):AccessMode[]{
  const modes:AccessMode[]=[];
  if(m.owner) return m.permission==='review'?[]:['review'];
  if(m.eligible){
    modes.push('read');
    if(!x.closed){
      modes.push('prepare');
      if(m.canReview) modes.push('review');
    }
  }
  if(m.permission!=='none') modes.push('none');
  return modes.filter(a=>a!==m.permission);
}
export class AccessConflict extends Error {
  constructor(code:'55P03'|'40001'){
    super(code==='55P03'?'Hay otra revisión en curso. Consulta la bitácora y actualiza los permisos antes de reintentar.':
      'Cambió el libro o la autorización. Actualiza los permisos y verifica de nuevo el cambio.');
  }
}
async function rpc(s:AccessScope,action:'status'|'list'|'set',data:Record<string,unknown>){
  check(canReadExerciseReports());
  const r=await getRequiredSupabase().rpc('exercise_next_access',{p_company:s.company,p_year:s.year,p_action:action,p_data:data});
  if(r.error?.code==='55P03' || r.error?.code==='40001') throw new AccessConflict(r.error.code);
  check(!r.error);
  return r.data;
}
export async function openingGrant(s:AccessScope){
  const data=await rpc(s,'status',{});
  if(data===null) return null;
  const status=header.pick({company:true,year:true,owner:true,simulation:true}).extend({authorized:z.boolean()}).parse(data);
  checkScope(status,s);
  return status.authorized;
}
export async function loadAccessView(s:AccessScope){
  const data=await rpc(s,'list',{});
  return data===null?null:readAccessView(data,s);
}
export async function changeAccess(x:AccessView,cmd:AccessChange){
  const m=x.members.find(a=>a.actor===cmd.actor);
  const reason=cmd.reason.trim();
  check(m && accessOptions(x,m).includes(cmd.permission) && cmd.verified && reason.length>=12 && reason.length<=400);
  const request=crypto.randomUUID();
  const ack=receipt.parse(await rpc(x,'set',{request,book:x.book,generation:x.generation,revision:x.revision,digest:x.digest,
    actor:m.actor,permission:cmd.permission,reason,verified:true}));
  checkScope(ack,x);
  check(ack.book===x.book && ack.generation===x.generation && ack.request===request && ack.revision===x.revision+1 &&
    ack.actor===m.actor && ack.previous===m.permission && ack.permission===cmd.permission && x.closed===ack.closed);
  return ack;
}

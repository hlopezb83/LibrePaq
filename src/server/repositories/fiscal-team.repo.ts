import { db } from '../connection';
import { isUserSuspended } from '../auth-actor';
import { resolveCallerPlatformRoleRepo, tableColumns } from './admin-company-schema';
import type { FiscalChange, FiscalTeam } from '../../shared/fiscal-dossier';

type Firm = { owner: string; workspace: string; verified: number; rfc: string };
function active(id: string, email: string) {
  return !isUserSuspended(id,email) && resolveCallerPlatformRoleRepo(id,email)==='NONE' &&
    (!tableColumns('user_profiles').has('status') ||
      !!db.query("SELECT 1 FROM user_profiles WHERE id=? AND status='ACTIVO'").get(id));
}

function firmFor(company: string) {
  return db.query<Firm,[string]>(`
    SELECT c.user_id owner,c.rfc,f.workspace_id workspace,
      f.revoked_at IS NULL AND julianday(f.verified_at)<=julianday('now') AND c.user_id NOT IN ('','demo')
        AND (f.workspace_id=c.user_id OR (f.workspace_id='ws_'||substr(c.user_id,1,8)
          AND NOT EXISTS (SELECT 1 FROM companies other WHERE other.user_id<>c.user_id
            AND substr(other.user_id,1,8)=substr(c.user_id,1,8)))) verified
    FROM companies c JOIN fiscal_firms f ON f.owner_user_id=c.user_id WHERE c.id=?
  `).get(company);
}

function members(company: string, f: Firm) {
  const rows = db.query<{
    id: string; userId: string; email: string; review: number; granted: number;
  },[string,string,string]>(`
    WITH team AS (
      SELECT *, count(*) OVER (PARTITION BY user_id) n FROM workspace_members
      WHERE workspace_id=? AND status='ACTIVO'
    )
    SELECT m.id,m.user_id userId,m.email,g.id IS NOT NULL granted,
      m.role IN ('SOCIO','CONTADOR') AND coalesce(a.role_override,m.role) IN ('SOCIO','CONTADOR')
        AND coalesce(g.can_approve,1) review
    FROM team m JOIN fiscal_firms f ON f.workspace_id=m.workspace_id
    LEFT JOIN company_member_access a ON a.member_id=m.id AND a.company_id=?
    LEFT JOIN fiscal_company_grants g ON g.workspace_id=m.workspace_id AND g.company_id=?
      AND g.member_id=m.id AND g.user_id=m.user_id AND g.granted_by=f.owner_user_id
      AND g.revoked_at IS NULL AND julianday(g.granted_at)>=julianday(f.verified_at)
    WHERE m.n=1 AND m.user_id<>f.owner_user_id AND trim(m.user_id)<>''
      AND m.role IN ('SOCIO','CONTADOR','AUXILIAR') AND coalesce(a.role_override,m.role)<>'CLIENTE_LECTURA'
      AND CASE WHEN a.member_id IS NOT NULL THEN a.user_id IS NULL OR a.user_id=m.user_id
        ELSE m.access_scope='ALL_COMPANIES' AND NOT EXISTS (
          SELECT 1 FROM company_member_access x WHERE x.member_id=m.id) END ORDER BY m.id
  `).all(f.workspace,company,company);
  return rows.filter(m=>active(m.userId,m.email)).map(m=>({
    id:m.id,userId:m.userId,canApprove:!!m.review,authorized:!!m.granted
  }));
}

// undefined preserva la vía histórica sólo si nunca se verificó este despacho.
export function firmAccess(company: string, actor: string) {
  const f=firmFor(company);
  if (!f) return undefined;
  if (!f.verified || !active(f.owner,'')) return null;
  if (f.owner===actor) return { rfc:f.rfc,canApprove:true };
  const member=members(company,f).find(m=>m.userId===actor);
  return member?.authorized ? { rfc:f.rfc,canApprove:member.canApprove } : null;
}

export function manageTeam(company: string, actor: string, email: string, change?: FiscalChange): FiscalTeam|null {
  return db.transaction(()=>{
    if (!active(actor,email) || !db.query('SELECT 1 FROM companies WHERE id=? AND user_id=?').get(company,actor))
      return null;
    const f=firmFor(company);
    if (!f?.verified) return change===undefined ? { verified:false,members:[] } : null;
    if (change!==undefined) {
      const {id,userId,allow}=change ?? {};
      const member=members(company,f).find(m=>m.id===id && m.userId===userId);
      if (!member || typeof allow!=='boolean') return null;
      if (!allow || !member.authorized) {
        db.run(`UPDATE fiscal_company_grants SET revoked_at=CURRENT_TIMESTAMP,revoked_by=?
          WHERE workspace_id=? AND company_id=? AND member_id=? AND revoked_at IS NULL`,[actor,f.workspace,company,id]);
        if (allow) db.run(`INSERT INTO fiscal_company_grants
          (id,workspace_id,company_id,member_id,user_id,granted_by,can_approve) VALUES (?,?,?,?,?,?,?)`,
          [crypto.randomUUID(),f.workspace,company,id,userId,actor,Number(member.canApprove)]);
      }
    }
    return { verified:true,members:members(company,f) };
  }).immediate();
}

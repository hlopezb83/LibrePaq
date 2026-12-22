import { createHash } from 'node:crypto';
import { firmAccess } from './fiscal-team.repo';
import { db } from '../connection';
import { isUserSuspended } from '../auth-actor';
import { resolveCallerPlatformRoleRepo, tableColumns } from './admin-company-schema';
import { assertPeriodOpen } from './period-locks.repo';
import { canRoleWrite, hasMinDespachoRole, type DespachoRole } from '../../shared/types/despacho-rbac.types';
import { maxPdfBytes, nextMonth, validateApproval, validateEvidence,
  type Dossier, type DossierCommand, type JournalRow } from '../../shared/fiscal-dossier';

function readMonth(company: string, month: number, canApprove: boolean): Dossier {
  const rows = db.query<{ target: number | null; payload: string }, [string,number]>(
    'SELECT target,payload FROM fiscal_evidence WHERE company_id=? AND month=? ORDER BY seq DESC'
  ).all(company,month);
  const result: Dossier = { documents: [], reviews: [], canApprove, journal: [] };
  for (const row of rows) (row.target ? result.reviews : result.documents).push(JSON.parse(row.payload));
  return result;
}

// Sólo los cargos del origen en la cuenta exclusiva pueden respaldar esta aplicación.
// Los abonos IVA-M del origen liberan saldos de un mes anterior.
function checkBooks(company: string, month: number, target: number, cents?: number) {
  const rows = db.query<JournalRow,[string,number,number]>(
    'SELECT m.id,a.code,p.ejercicio*100+p.periodo period,round(m.cargo*100) dr,round(m.abono*100) cr,' +
    'm.referencia ref,coalesce(m.cfdi_uuid,p.cfdi_uuid) uuid,p.id voucher,c.emisor_rfc supplier FROM poliza_movements m ' +
    'JOIN polizas p ON p.id=m.poliza_id JOIN accounts a ON a.id=m.account_id AND a.company_id=p.company_id ' +
    "LEFT JOIN cfdi_documents c ON c.company_id=p.company_id AND c.uuid=coalesce(m.cfdi_uuid,p.cfdi_uuid) AND c.direction='RECIBIDO' " +
    'WHERE p.company_id=? AND p.ejercicio*100+p.periodo IN (?,?) AND a.is_affectable=1 ' +
    "AND ((a.code='119-01-002' AND a.sat_group_code='119.01' AND a.type='ACTIVO') " +
    "OR (a.code='216-01-002' AND a.sat_group_code='216.10' AND a.type='PASIVO') OR trim(m.referencia) LIKE 'IVA-M%' OR trim(m.referencia) LIKE 'ISR-M%')"
  ).all(company, month, target);
  const provision = (ref: string) => /^(IVA|ISR)-M\d+$/i.test(ref.trim());
  if (cents !== undefined && rows.some(r => r.period === target && provision(r.ref)))
    throw new Error('El destino ya tiene provisión. Revise la póliza antes de cambiar la aplicación.');
  const origin = rows.filter(r => r.period === month && !provision(r.ref));
  const deferred = origin.filter(r => r.code === '119-01-002').reduce((s,r)=>s+r.dr-r.cr,0);
  const payable = origin.filter(r => r.code === '216-01-002').reduce((s,r)=>s+r.cr,0);
  const used = rows.filter(r=>r.period===target && r.code==='119-01-002').reduce((s,r)=>s+r.cr,0);
  if (cents !== undefined && cents > 0 && cents > Math.min(deferred-used,payable))
    throw new Error('Saldo insuficiente en 119-01-002 o 216-01-002 del origen. Revise las pólizas.');
  return origin;
}

function execute(company: string, rfc: string, author: string, month: number, cmd: DossierCommand, canApprove: boolean) {
  const target = nextMonth(month);
  if (cmd.action === 'download') {
    const row = db.query<{ pdf: Uint8Array }, [string,number,string]>(
      'SELECT pdf FROM fiscal_evidence WHERE company_id=? AND month=? AND id=? AND pdf IS NOT NULL'
    ).get(company, month, cmd.id);
    if (!row) throw new Error('Documento no disponible.');
    return { pdf: Buffer.from(row.pdf).toString('base64') };
  }
  const state = readMonth(company, month, canApprove);
  if (cmd.action === 'list') return { ...state,journal:checkBooks(company,month,target) };
  const stamp = { id: crypto.randomUUID(), author, created: new Date().toISOString() };
  if (cmd.action === 'upload') {
    if (typeof cmd.pdf !== 'string' || cmd.pdf.length > maxPdfBytes * 4 / 3) throw new Error('PDF muy grande.');
    const pdf = Buffer.from(cmd.pdf, 'base64');
    if (pdf.toString('base64') !== cmd.pdf || !pdf.subarray(0,5).equals(Buffer.from('%PDF-')) ||
      !pdf.subarray(-1024).includes('%%EOF')) throw new Error('PDF inválido.');
    const hash = createHash('sha256').update(pdf).digest('hex');
    const duplicate = db.query<{id: string; month: number; payload: string},[string,string]>(
      'SELECT id,month,payload FROM fiscal_evidence WHERE company_id=? AND digest=?'
    ).get(company,hash);
    if (duplicate) {
      const old = JSON.parse(duplicate.payload);
      if (duplicate.month !== month || old.kind !== cmd.data.kind || old.folio !== cmd.data.folio)
        throw new Error('El original ya existe con otra clasificación.');
      return { id: duplicate.id, duplicate: true };
    }
    validateEvidence(cmd.data, rfc, state.documents);
    const ref = cmd.data.kind === 'receipt' ? cmd.data.reference : null;
    if (ref && db.query('SELECT 1 FROM fiscal_evidence WHERE company_id=? AND bank_ref=?').get(company,ref))
      throw new Error('Referencia bancaria ya registrada.');
    db.run('INSERT INTO fiscal_evidence(id,company_id,month,payload,digest,pdf,bank_ref) VALUES(?,?,?,?,?,?,?)',
      [stamp.id,company,month,JSON.stringify({ ...cmd.data,...stamp,hash }),hash,pdf,ref]);
  } else if (cmd.action === 'approve') {
    validateApproval(cmd.data, state, month);
    const year = Math.floor(target / 100);
    assertPeriodOpen(company, year, target % 100);
    assertPeriodOpen(company, year, 13);
    if (readMonth(company,target,false).documents.some(d => d.kind === 'declaration' && d.concepts.some(c => c.code === 'IVA')))
      throw new Error('El destino ya tiene declaración de IVA. Requiere revisión por separado.');
    const journal = checkBooks(company,month,target,cmd.data.credit+cmd.data.expense);
    db.run('INSERT INTO fiscal_evidence(id,company_id,month,target,payload) VALUES(?,?,?,?,?)',
      [stamp.id,company,month,target,JSON.stringify({ ...cmd.data,...stamp,target,journal })]);
  } else throw new Error('Operación inválida.');
  return { id: stamp.id };
}

// En SQLite sólo existen los dos identificadores de despacho de workspace-permissions.
// Sólo un despacho sin registro conserva el flujo previo de acreditación independiente.
function dossierAccess(company: string, author: string, email: string) {
  if (isUserSuspended(author,email) || resolveCallerPlatformRoleRepo(author,email) !== 'NONE') return null;
  if (tableColumns('user_profiles').has('status') &&
    !db.query("SELECT 1 FROM user_profiles WHERE id=? AND status='ACTIVO'").get(author)) return null;

  const access = firmAccess(company,author);
  if (access !== undefined) return access;
  const members = db.query<{
    rfc: string; role: DespachoRole; effective: DespachoRole; assigned: number; accredited: number;
  }, [string,string]>(`
    SELECT c.rfc, m.role, COALESCE(a.role_override,m.role) effective,
      EXISTS (
        SELECT 1 FROM fiscal_staff_accreditations f
        WHERE f.workspace_id=m.workspace_id AND f.user_id=m.user_id
          AND f.revoked_at IS NULL AND julianday(f.approved_at)<=julianday('now')
          AND lower(f.approved_by) NOT IN (lower(m.user_id),lower(c.user_id))
      ) accredited,
      CASE WHEN a.member_id IS NOT NULL THEN a.user_id IS NULL OR a.user_id=m.user_id
        ELSE m.access_scope='ALL_COMPANIES' AND NOT EXISTS (
          SELECT 1 FROM company_member_access other WHERE other.member_id=m.id
        ) END assigned
    FROM companies c JOIN workspace_members m ON m.workspace_id=c.user_id OR (
      m.workspace_id='ws_' || substr(c.user_id,1,8) AND NOT EXISTS (
        SELECT 1 FROM companies other WHERE other.user_id<>c.user_id
          AND substr(other.user_id,1,8)=substr(c.user_id,1,8)
      )
    )
    LEFT JOIN company_member_access a ON a.member_id=m.id AND a.company_id=c.id
    WHERE c.id=? AND c.user_id<>'demo' AND trim(c.user_id)<>''
      AND m.user_id=? AND m.status='ACTIVO'
    LIMIT 2
  `).all(company,author);
  const member = members[0];
  if (members.length !== 1 || !member?.assigned || !member.accredited ||
    !canRoleWrite(member.role) || !canRoleWrite(member.effective)) return null;
  return { rfc: member.rfc, canApprove: hasMinDespachoRole(member.effective,'CONTADOR') };
}

export function runDossierCommand(company: string, author: string, email: string, month: number, cmd: DossierCommand) {
  return db.transaction(() => {
    const access = dossierAccess(company,author,email);
    if (!access || (cmd.action === 'approve' && !access.canApprove)) return null;
    return execute(company,access.rfc,author,month,cmd,access.canApprove);
  }).immediate();
}

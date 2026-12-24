import { db, mapCompanyRow, type CompanyDbRow } from '../connection';
import type { Company } from '../../shared/types';
import { getEffectiveCompanyRoleRepo, isWorkspaceSocioRepo } from './workspace-members.repo';
import { getCompanyById, createCompanyRecord } from './company-registration';
export { companyExistsById, getCompanyById, createCompanyRecord } from './company-registration';

export function getCompanies(
  userId?: string | null,
  userEmail?: string | null,
  fullName?: string | null
): Company[] {
  if (userId) {
    const userRows = db
      .query<CompanyDbRow, [string]>('SELECT * FROM companies WHERE user_id = ? ORDER BY created_at ASC')
      .all(userId);

    const candidateShared = db
      .query<CompanyDbRow, [string]>("SELECT * FROM companies WHERE user_id IS NOT NULL AND user_id != 'demo' AND user_id != ? ORDER BY created_at ASC")
      .all(userId);
    const sharedRows = candidateShared.filter(
      (row) => getEffectiveCompanyRoleRepo(row.id, userId, userEmail).role !== null
    );
    const allRows = [...userRows, ...sharedRows];

    // Si el usuario es nuevo y aún no tiene empresas propias ni compartidas, auto-crear su empresa inicial limpia
    if (allRows.length === 0) {
      const displayName = fullName || (userEmail ? userEmail.split('@')[0] : 'Mi Despacho');
      const cleanCompany = createCompanyRecord({
        name: `Despacho Contable - ${displayName}`,
        rfc: 'XAXX010101000',
        regimenFiscal: '601 - General de Ley Personas Morales',
        codigoPostal: '06000',
        userId
      }, 'onboarding');
      return [cleanCompany];
    }
    return allRows.map(mapCompanyRow);
  }

  const demoRows = db
    .query<CompanyDbRow, []>('SELECT * FROM companies WHERE user_id IS NULL OR user_id = "demo" ORDER BY created_at ASC')
    .all();
  return demoRows.map(mapCompanyRow);
}

function canMutateCompanyRecord(
  id: string,
  userId?: string | null,
  userEmail?: string | null,
  requireSocioForDelete = false
): boolean {
  const row = db.query('SELECT user_id FROM companies WHERE id = ?').get(id) as {
    user_id: string | null;
  } | null;
  if (!row) return false;
  if (row.user_id && row.user_id !== 'demo') {
    if (userId && row.user_id === userId) return true;
    if (!userId && !userEmail) return false;
    const eff = getEffectiveCompanyRoleRepo(id, userId, userEmail);
    return requireSocioForDelete ? eff.role === 'SOCIO' : eff.canWrite;
  }
  if (row.user_id === 'demo' && userId) {
    return isWorkspaceSocioRepo('ws_demo', userId, userEmail);
  }
  return true;
}

export function updateCompanyRecord(
  id: string,
  input: { name: string; rfc: string; regimenFiscal: string; codigoPostal: string },
  userId?: string | null,
  userEmail?: string | null
): Company | null {
  if (!canMutateCompanyRecord(id, userId, userEmail)) return null;
  const result = db
    .prepare(
      'UPDATE companies SET name = ?, rfc = ?, regimen_fiscal = ?, codigo_postal = ? WHERE id = ?'
    )
    .run(input.name, input.rfc, input.regimenFiscal, input.codigoPostal, id);

  if (result.changes === 0) return null;
  return getCompanyById(id, userId, userEmail);
}

export function deleteCompanyRecord(
  id: string,
  userId?: string | null,
  userEmail?: string | null
): boolean {
  if (!canMutateCompanyRecord(id, userId, userEmail, true)) return false;
  return db.transaction(() => {
    // Delete polizas first so poliza_movements.account_id ON DELETE RESTRICT does not block cascading accounts delete
    db.prepare('DELETE FROM polizas WHERE company_id = ?').run(id);
    const result = db.prepare('DELETE FROM companies WHERE id = ?').run(id);
    return result.changes > 0;
  })();
}

export function updateCompanyPeriodRecord(
  id: string,
  currentYear: number,
  currentPeriod: number,
  userId?: string | null,
  userEmail?: string | null
): Company | null {
  if (!canMutateCompanyRecord(id, userId, userEmail)) return null;
  const result = db
    .prepare('UPDATE companies SET current_year = ?, current_period = ? WHERE id = ?')
    .run(currentYear, currentPeriod, id);

  if (result.changes === 0) return null;
  return getCompanyById(id, userId, userEmail);
}

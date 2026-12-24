import { db } from '../connection';
import { getAccounts } from './accounts-catalog-read';
import { selectableBank } from '../../shared/engine/add-posting-bank-choice';

/** Sólo para repositorios locales. La empresa ya pasó las comprobaciones de acceso de la ruta. */
export function localBankAccountId(companyId: string, raw: unknown): string | undefined {
  const explicit = db.query('SELECT 1 FROM local_bank_choice WHERE company_id = ?').get(companyId);
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!explicit) return id || (raw == null ? `${companyId}_102-01-001` : undefined);
  if (!id) return;
  const account = getAccounts(companyId).find(a => a.id === id);
  return account && selectableBank(account) ? account.id : undefined;
}

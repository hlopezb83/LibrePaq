import { isBankAccount } from '../../shared/bank-registry';
import { bankChoiceRequired, selectableBank } from '../../shared/engine/add-posting-bank-choice';
import { toCents } from '../../shared/engine/invariants-and-math';
import type { Account } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';

export function cuentasParaPoliza<T extends Account>(accounts: T[], fecha: string) {
  if (!bankChoiceRequired(accounts)) return accounts;
  return accounts.filter(a => !isBankAccount(a) || selectableBank(a, fecha.slice(0, 10)));
}

export function cuentasSinBanco<T extends Account>(accounts: T[]) {
  return bankChoiceRequired(accounts) ? accounts.filter(a => !isBankAccount(a)) : accounts;
}

export function cambiarCuentaDePartida(row: DraftMovement, accountId: string, accounts: Account[]): DraftMovement {
  if (accountId === row.accountId) return row;
  if (!bankChoiceRequired(accounts)) return { ...row, accountId };
  const previous = accounts.find(a => a.id === row.accountId);
  const selected = accounts.find(a => a.id === accountId);
  if (previous && !isBankAccount(previous) && selected && !isBankAccount(selected)) return { ...row, accountId };
  const { _rowId, _ivaBaseRowId, cargo, abono, concepto, referencia, businessSegmentId, cfdiUuid } = row;
  return { _rowId, _ivaBaseRowId, cargo, abono, concepto, referencia, businessSegmentId, cfdiUuid, accountId };
}

export function limpiarBancosDeCopia(rows: DraftMovement[], accounts: Account[]) {
  if (!bankChoiceRequired(accounts)) return rows;
  return rows.map(row => {
    const account = accounts.find(a => a.id === row.accountId);
    if (account && !isBankAccount(account)) return row;
    const { _rowId, cargo, abono, concepto, referencia, businessSegmentId } = row;
    return { _rowId, cargo, abono, concepto, referencia, businessSegmentId, accountId: '' };
  });
}

type BankRow = Pick<DraftMovement, 'accountId' | 'cargo' | 'abono' | 'tipoCambio' | 'cargoMe' | 'abonoMe'>;

export function validarBancosDePoliza(company: string, fecha: string, accounts: Account[], rows: BankRow[]) {
  if (!bankChoiceRequired(accounts)) return;
  const options = new Map(cuentasParaPoliza(accounts, fecha).map(a => [a.id, a]));
  for (const row of rows) {
    const a = options.get(row.accountId);
    if (!a || a.companyId !== company || !a.isAffectable) {
      throw Error('Selecciona una cuenta habilitada para la fecha de la póliza.');
    }
    if (!isBankAccount(a) || a.currency !== 'USD') continue;
    const tc = row.tipoCambio ?? 0;
    const nominal = (row.cargo ? row.cargoMe : row.abonoMe) ?? 0;
    if (!Number.isFinite(tc) || tc <= 1 || !Number.isFinite(nominal) || nominal <= 0 ||
        (row.cargo ? row.abonoMe : row.cargoMe) ||
        Math.round(toCents(nominal) * tc) !== toCents(row.cargo || row.abono)) {
      throw Error('Verifica el importe original en USD, el tipo de cambio documentado y su equivalente en pesos.');
    }
  }
}

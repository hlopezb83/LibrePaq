import type { Account } from '../../shared/types';
import { toCents } from '../../shared/accounting-engine';
import type { DraftMovement } from './poliza-editor.types';

export function isIvaAccountCode(code?: string) {
  return /^(118|119|208|209)/.test(code?.trim() || '');
}

export function calculateDraftIva(base: DraftMovement, rows: DraftMovement[], accounts: Account[]) {
  const side = base.cargo > 0 ? 'cargo' : 'abono';
  const baseCents = toCents(base[side]);
  const ivaCents = Math.round(baseCents * 0.16);
  const reference = base.referencia.trim().toUpperCase();
  const hasExistingIva = rows.some((row) => {
    if (row === base || row[side] <= 0) return false;
    if (row._ivaBaseRowId) return row._ivaBaseRowId === base._rowId;
    // Las partidas precargadas no tienen el vínculo temporal que genera F4.
    return isIvaAccountCode(accounts.find((a) => a.id === row.accountId)?.code) &&
      row.referencia.trim().toUpperCase() === reference && toCents(row[side]) === ivaCents;
  });
  return { baseCents, ivaCents, hasExistingIva };
}

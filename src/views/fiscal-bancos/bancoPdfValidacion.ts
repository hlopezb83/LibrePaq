import type { ExtractedBankPdfMovement } from '../../shared/types/bank-n1.types';

export interface EditableBankPdfRow extends ExtractedBankPdfMovement {
  _rowId: string;
  cargoDraft: string;
  abonoDraft: string;
}

export function getRowWarning(row: EditableBankPdfRow) {
  const missingDate = !row.fecha?.trim();
  const cargo = Number(row.cargo || 0);
  const abono = Number(row.abono || 0);
  const zeroBoth = cargo <= 0 && abono <= 0;
  const bothPositive = cargo > 0 && abono > 0;
  return { missingDate, zeroBoth, bothPositive, any: missingDate || zeroBoth || bothPositive };
}

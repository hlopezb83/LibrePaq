import { getRequiredSupabase } from '../supabase';
import type { BankReconciliationResponse } from '../../shared/types/fiscal.types';
import type { ExtractBankPdfResponse } from '../../shared/types/bank-n1.types';
import { bankPdfLine, type ImportBankPdfLineInput } from '../../shared/engine/bank-statement-import';
import { supabaseBank } from './supabase-bank';

export async function importBankPdfLines(
  companyId: string,
  accountId: string,
  lines: ReadonlyArray<ImportBankPdfLineInput>
): Promise<BankReconciliationResponse> {
  return supabaseBank.addBankStatementLines({
    companyId,
    accountId,
    lines: lines.map(bankPdfLine)
  });
}

export async function extractBankPdfStatement(
  companyId: string,
  data: string,
  mimeType = 'application/pdf'
): Promise<ExtractBankPdfResponse> {
  const { data: resData, error } = await getRequiredSupabase().functions.invoke<ExtractBankPdfResponse>(
    'extract-bank-statement',
    { body: { companyId, data, mimeType } }
  );
  if (error) {
    return {
      ok: false,
      code: 'AI_UNAVAILABLE',
      error: error instanceof Error ? error.message : 'Error invocando extract-bank-statement'
    };
  }
  return resData ?? { ok: false, code: 'AI_UNAVAILABLE' };
}

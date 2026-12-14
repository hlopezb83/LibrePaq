import { readRows, readRowId } from './validated-rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeParentCode } from '../../shared/catalogs/account-classification';
import { chunkArray, fetchAllRows } from './supabase-pagination';

export type BatchImportAccountRow = {
  id?: string;
  code: string;
  name: string;
  parentCode?: string | null;
  type?: string;
  nature?: string;
  level?: number;
  satGroupCode?: string;
  isAffectable?: boolean;
  currency?: 'MXN' | 'USD';
  initialBalance?: number;
};

export async function loadImportAccountContext(client: SupabaseClient, companyId: string, rows: BatchImportAccountRow[]) {
  const [existingRows, compRes] = await Promise.all([
    fetchAllRows((from, to) =>
      client
        .from('accounts')
        .select('id, code, parent_code, level, initial_balance, nature, type, currency, is_affectable')
        .eq('company_id', companyId)
        .order('id')
        .range(from, to)
    ),
    client.from('companies').select('current_year').eq('id', companyId).maybeSingle()
  ]);
  if (compRes.error) throw new Error(compRes.error.message);

  const compYear = Number((compRes.data as { current_year?: number } | null)?.current_year || 2026);
  const existingByCode = new Map<
    string,
    {
      id: string;
      parentCode: string | null;
      level?: number;
      initialBalance: number;
      nature: string;
      type: string;
      currency: 'MXN' | 'USD';
      isAffectable: boolean;
    }
  >();
  const parentCodesWithChildren = new Set<string>();
  const existingIds: string[] = [];

  for (const row of readRows(existingRows, companyId)) {
    const c = String(row.code ?? '').trim();
    if (!c) continue;
    const id = readRowId(row.id);
    const parentCode = normalizeParentCode(c, row.parent_code ? String(row.parent_code) : null);
    if (parentCode) parentCodesWithChildren.add(parentCode);
    existingIds.push(id);
    existingByCode.set(c, {
      id,
      parentCode,
      level: Number.isInteger(Number(row.level)) && Number(row.level) >= 1 ? Number(row.level) : undefined,
      initialBalance: Number(row.initial_balance ?? 0),
      nature: String(row.nature ?? ''),
      type: String(row.type ?? ''),
      currency: row.currency === 'USD' ? 'USD' : 'MXN',
      isAffectable: Boolean(row.is_affectable)
    });
  }

  for (const r of rows) {
    const incomingParent = normalizeParentCode(r?.code?.trim() ?? '', r?.parentCode);
    if (incomingParent) parentCodesWithChildren.add(incomingParent);
  }

  const accountsWithMovements = new Set<string>();
  for (const idChunk of chunkArray(existingIds, 150)) {
    const movRows = await fetchAllRows((from, to) => {
      const q = client
        .from('poliza_movements')
        .select('account_id')
        .in('account_id', idChunk);
      return typeof q.order === 'function'
        ? q.order('id', { ascending: true }).range(from, to)
        : q;
    });
    for (const m of readRows(movRows)) {
      if (m.account_id) accountsWithMovements.add(readRowId(m.account_id));
    }
  }
  return { compYear, existingByCode, parentCodesWithChildren, accountsWithMovements };
}

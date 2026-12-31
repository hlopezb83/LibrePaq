import { ruleCriteria, rulePriority } from '../../shared/engine/auto-poliza-rule-matching';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getRequiredSupabase, supabase } from '../supabase';
import { logCompanyAuditEvent } from './audit-logger';
import { fetchAllRows } from './supabase-pagination';
import type {
  AccountingRuleRecord,
  UpsertAccountingRulePayload
} from '../../shared/types/accounting-rules.types';

function mapSupabaseAccountingRule(row: Record<string, unknown>): AccountingRuleRecord {
  const dir = row.direction === 'ANY' || row.direction === 'EMITIDO' ? row.direction : 'RECIBIDO';
  return {
    id: String(row.id),
    companyId: String(row.company_id),
    name: String(row.name ?? ''),
    matchRfc: row.match_rfc ? String(row.match_rfc) : null,
    matchClaveProdServ: row.match_clave_prod_serv ? String(row.match_clave_prod_serv) : null,
    matchUsoCfdi: row.match_uso_cfdi ? String(row.match_uso_cfdi) : null,
    direction: dir,
    isActive: row.is_active !== false,
    matchKeyword: row.match_keyword ? String(row.match_keyword) : null,
    operationAccountCode: String(row.operation_account_code ?? ''),
    counterAccountCode: row.counter_account_code ? String(row.counter_account_code) : null,
    deductiblePct: Number(row.deductible_pct ?? 100),
    priority: Number(row.priority ?? 10),
    autoLearned: Boolean(row.auto_learned),
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString())
  };
}

export const supabaseAccountingRules = {
  async listAccountingRules(
    companyId: string,
    clientOverride?: SupabaseClient
  ): Promise<AccountingRuleRecord[]> {
    if (!clientOverride && !supabase) return [];
    const client = clientOverride ?? getRequiredSupabase();
    const data = await fetchAllRows(async (from, to) =>
      client
        .from('accounting_rules')
        .select('*')
        .eq('company_id', companyId)
        .order('priority', { ascending: true })
        .order('updated_at', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to)
    );
    return data.map((row) => mapSupabaseAccountingRule(row as Record<string, unknown>));
  },

  async upsertAccountingRule(
    payload: UpsertAccountingRulePayload
  ): Promise<AccountingRuleRecord> {
    if (!supabase) throw new Error('Supabase no disponible');

    const { matchRfc, matchClaveProdServ, matchUsoCfdi, direction } = ruleCriteria(payload);
    if (!matchRfc && !matchClaveProdServ && !matchUsoCfdi) {
      throw new Error('Debes especificar al menos RFC, ClaveProdServ o Uso CFDI.');
    }

    const deductiblePct = Math.max(0, Math.min(100, Number(payload.deductiblePct ?? 100)));
    const priority = rulePriority(payload.priority);
    const now = new Date().toISOString();
    let id = payload.id?.trim() || '';
    if (!id) {
      let existingQuery = supabase
        .from('accounting_rules')
        .select('id')
        .eq('company_id', payload.companyId)
        .eq('direction', direction)
        .eq('is_active', true)
        .is('match_keyword', null);
      existingQuery = matchRfc
        ? existingQuery.eq('match_rfc', matchRfc)
        : existingQuery.is('match_rfc', null);
      existingQuery = matchClaveProdServ
        ? existingQuery.eq('match_clave_prod_serv', matchClaveProdServ)
        : existingQuery.is('match_clave_prod_serv', null);
      existingQuery = matchUsoCfdi
        ? existingQuery.eq('match_uso_cfdi', matchUsoCfdi)
        : existingQuery.is('match_uso_cfdi', null);

      const { data: existingRule, error: findErr } = await existingQuery.limit(1).maybeSingle();
      if (findErr) throw new Error(findErr.message);
      id = existingRule?.id ? String(existingRule.id) : `rule_${crypto.randomUUID().slice(0, 12)}`;
    }
    const name =
      payload.name?.trim() ||
      [matchRfc, matchClaveProdServ, matchUsoCfdi].filter(Boolean).join(' · ') ||
      `Regla ${payload.operationAccountCode}`;

    const { data, error } = await supabase
      .from('accounting_rules')
      .upsert(
        {
          id,
          company_id: payload.companyId,
          name,
          match_rfc: matchRfc,
          match_clave_prod_serv: matchClaveProdServ,
          match_uso_cfdi: matchUsoCfdi,
          direction,
          operation_account_code: payload.operationAccountCode.trim(),
          counter_account_code: payload.counterAccountCode?.trim() || null,
          deductible_pct: deductiblePct,
          priority,
          auto_learned: Boolean(payload.autoLearned),
          updated_at: now
        },
        { onConflict: 'id' }
      )
      .select()
      .single();

    if (error) throw new Error(error.message);
    const mapped = mapSupabaseAccountingRule(data as Record<string, unknown>);
    logCompanyAuditEvent({
      companyId: payload.companyId,
      action: 'RULE_UPSERT',
      entityType: 'accounting_rule',
      entityId: mapped.id,
      metadata: { name: mapped.name, operationAccountCode: mapped.operationAccountCode }
    });
    return mapped;
  },

  async deleteAccountingRule(
    companyId: string,
    ruleId: string
  ): Promise<{ deleted: boolean }> {
    if (!supabase) return { deleted: false };
    const { error } = await supabase
      .from('accounting_rules')
      .delete()
      .eq('id', ruleId)
      .eq('company_id', companyId);

    if (error) throw new Error(error.message);
    logCompanyAuditEvent({ companyId, action: 'RULE_DELETE', entityType: 'accounting_rule', entityId: ruleId });
    return { deleted: true };
  }
};

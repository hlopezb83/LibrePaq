import { backupLoss, backupSegment, backupTemplate, mapCustomInpcRow } from '../../shared/accounting-rows';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CompanyBackupBundle } from '../../shared/types';
import type { BackupExtraTables } from '../../shared/backup-tables';
import { fetchOptionalTableRows, upsertOptionalChunks } from './supabase-backup-tables';
export { enrichBackupSupabaseCfdi, enrichBackupSupabasePoliza, enrichBackupSupabaseThirdParty, enrichBackupSupabaseFixedAsset } from './supabase-backup-enrichment';

export async function exportExtraBackupTables(
  client: SupabaseClient,
  companyId: string
): Promise<BackupExtraTables> {
  const [rawSegments, rawTemplates, rawInpc, rawLosses] = await Promise.all([
    fetchOptionalTableRows(client, 'business_segments', companyId, ['code']),
    fetchOptionalTableRows(client, 'poliza_templates', companyId, ['name']),
    fetchOptionalTableRows(client, 'custom_inpc_entries', companyId, ['year', 'month']),
    fetchOptionalTableRows(client, 'fiscal_loss_carryforwards', companyId, ['loss_year'])
  ]);

  const businessSegments = rawSegments.map(r => backupSegment(r, companyId, r.is_active !== false));
  const polizaTemplates = rawTemplates.map(r => backupTemplate(r, companyId, r.is_active !== false));

  const customInpcEntries = rawInpc.map(r => mapCustomInpcRow({
    ...r, company_id: r.company_id ?? companyId, inpc_value: r.inpc_value ?? 0
  }));

  const fiscalLossCarryforwards = rawLosses.map(r => backupLoss(r, companyId));

  return { businessSegments, polizaTemplates, customInpcEntries, fiscalLossCarryforwards };
}

export async function restoreExtraBackupTables(
  client: SupabaseClient,
  companyId: string,
  bundle: CompanyBackupBundle
): Promise<void> {
  if (Array.isArray(bundle.businessSegments) && bundle.businessSegments.length > 0) {
    const rows = bundle.businessSegments.map((bs) => ({
      id: bs.id,
      company_id: companyId,
      code: bs.code,
      name: bs.name,
      parent_id: bs.parentId ?? null,
      is_active: bs.isActive !== false,
      created_at: bs.createdAt || new Date().toISOString(),
      updated_at: bs.updatedAt || new Date().toISOString()
    }));
    await upsertOptionalChunks(client, 'business_segments', rows, 'company_id,code');
  }

  if (Array.isArray(bundle.polizaTemplates) && bundle.polizaTemplates.length > 0) {
    const rows = bundle.polizaTemplates.map((pt) => ({
      id: pt.id,
      company_id: companyId,
      name: pt.name,
      tipo: pt.tipo || 'DIARIO',
      concepto_default: pt.conceptoDefault || '',
      movements_json: Array.isArray(pt.movementsJson) ? pt.movementsJson : [],
      is_active: pt.isActive !== false,
      created_at: pt.createdAt || new Date().toISOString(),
      updated_at: pt.updatedAt || new Date().toISOString()
    }));
    await upsertOptionalChunks(client, 'poliza_templates', rows, 'id');
  }

  if (Array.isArray(bundle.customInpcEntries) && bundle.customInpcEntries.length > 0) {
    const rows = bundle.customInpcEntries.map((ci) => ({
      company_id: companyId,
      year: Number(ci.year),
      month: Number(ci.month),
      inpc_value: Number(ci.inpcValue),
      source: ci.source || 'MANUAL',
      updated_at: ci.updatedAt || new Date().toISOString()
    }));
    await upsertOptionalChunks(client, 'custom_inpc_entries', rows, 'company_id,year,month');
  }

  if (Array.isArray(bundle.fiscalLossCarryforwards) && bundle.fiscalLossCarryforwards.length > 0) {
    const rows = bundle.fiscalLossCarryforwards.map((fl) => ({
      id: fl.id || `flc_${companyId}_${fl.lossYear}`,
      company_id: companyId,
      loss_year: Number(fl.lossYear),
      original_amount: Number(fl.originalAmount ?? 0),
      applied_amount: Number(fl.appliedAmount ?? 0),
      remaining_amount: Number(fl.remainingAmount ?? 0),
      inpc_first_update_month: fl.inpcFirstUpdateMonth ?? null,
      inpc_last_applied: fl.inpcLastApplied ?? null,
      notes: fl.notes || '',
      updated_at: fl.updatedAt || new Date().toISOString()
    }));
    await upsertOptionalChunks(client, 'fiscal_loss_carryforwards', rows, 'company_id,loss_year');
  }
}

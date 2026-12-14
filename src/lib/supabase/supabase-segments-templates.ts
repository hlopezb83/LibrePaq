import { supabase } from '../supabase';
import { fetchWithTimeout, handleResponse } from '../api/api-helpers';
import { computeFinancialStatementsData } from '../../shared/engine/financial-reports.engine';
import type { FinancialStatementsResponse } from '../../shared/types';
import { fetchAllRows } from './supabase-pagination';
import { mapSupabaseAccount, mapSupabaseCompany } from './supabase-mappers';
import { createReadOnlyGuardedClient } from '../support-impersonation';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { getDemoSegmentFinancialStatements } from '../sandbox/guest-demo-segments';
import { resolveClientDespachoNameWithClient } from './supabase-segments-templates-helpers';
import { useCloudSegmentsTemplates, templates } from './supabase-template-operations';
import { segments } from './supabase-segment-operations';

export async function resolveClientDespachoName(company: {
  id: string;
  organizationId?: string | null;
}): Promise<string | null> {
  return resolveClientDespachoNameWithClient(company);
}

const rawSegmentsTemplatesClient = {
  ...templates,

  ...segments,

  async getSegmentFinancialStatements(
    companyId: string,
    year: number,
    period: number,
    segmentId: string
  ): Promise<FinancialStatementsResponse> {
    if (isGuestDemoMode()) {
      return getDemoSegmentFinancialStatements(companyId, year, period, segmentId);
    }
    if (useCloudSegmentsTemplates() && supabase) {
      const { data: cRow } = await supabase.from('companies').select('*').eq('id', companyId).maybeSingle();
      const company = cRow ? mapSupabaseCompany(cRow) : null;
      if (!company) throw new Error(`Empresa no encontrada: ${companyId}`);
      const [rawAccounts, movs] = await Promise.all([
        fetchAllRows(async (from, to) =>
          supabase!
            .from('accounts')
            .select('*')
            .eq('company_id', companyId)
            .order('code', { ascending: true })
            .range(from, to)
        ),
        fetchAllRows(async (from, to) =>
          supabase!
            .from('poliza_movements')
            .select('account_id, poliza_id, cargo, abono, business_segment_id, polizas!inner(company_id, ejercicio, periodo, origin)')
            .eq('polizas.company_id', companyId)
            .eq('business_segment_id', segmentId)
            .lte('polizas.ejercicio', year)
            .order('id', { ascending: true })
            .range(from, to)
        )
      ]);
      return computeFinancialStatementsData(
        company,
        rawAccounts.map(mapSupabaseAccount),
        movs,
        year,
        period,
        { businessSegmentId: segmentId }
      );
    }
    const res = await fetchWithTimeout(
      `/api/reports/by-segment?companyId=${encodeURIComponent(companyId)}&year=${year}&period=${period}&segmentId=${encodeURIComponent(segmentId)}`
    );
    return handleResponse<FinancialStatementsResponse>(res);
  }
};

const SEGMENTS_TEMPLATES_WRITE_METHODS = new Set([
  'createPolizaTemplate',
  'updatePolizaTemplate',
  'deletePolizaTemplate',
  'createBusinessSegment',
  'updateBusinessSegment',
  'deleteBusinessSegment'
]);

export const segmentsTemplatesClient: typeof rawSegmentsTemplatesClient = createReadOnlyGuardedClient(
  rawSegmentsTemplatesClient,
  SEGMENTS_TEMPLATES_WRITE_METHODS
);

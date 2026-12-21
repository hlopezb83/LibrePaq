import { readRows } from './validated-rows';
import { getRequiredSupabase, supabase } from '../supabase';
import { fromCents, toCents } from '../../shared/accounting-engine';
import { isBankIsrRetentionAccount, isPendingCollection113Account } from '../../shared/engine/annual-tax-inflation.helper';
import { type JoinedPolizaMovementInput } from '../../shared/engine/financial-reports.engine';
import { type FiscalLossUpdateInput } from '../../shared/engine/fiscal-params-carryforward.helper';
import { computeNet113RetainedIsrCents, type Isr113MovementLike } from '../../shared/engine/fiscal-trial-balance-retentions.helper';
import type { AccountWithBalance, CfdiDocument, Company, FixedAssetRecord, Poliza, ThirdPartyRecord } from '../../shared/types';
import type { AccountingRuleRecord } from '../../shared/types/accounting-rules.types';
import { supabaseAccountingRules } from './supabase-accounting-rules';
import { supabaseCfdi } from './supabase-cfdi';
import { supabaseFiscalAndAssets } from './supabase-fiscal-assets';
import { fetchSupabaseCustomInpcEntries } from './supabase-fiscal-assets-helpers';
import { mapSupabaseAccount } from './supabase-mappers';
import { fetchAllRows } from './supabase-pagination';
import { supabasePolizas } from './supabase-polizas';
import { fetchCompanyMovementSummary } from './supabase-reports-dashboard';

export type TbAccLike = { id: string; code: string; name: string; satGroupCode: string; isAffectable: boolean };

type YtdRetentionMovRow = Isr113MovementLike & {
  account_id: string;
  polizas: { periodo: number } | Array<{ periodo: number }> | null;
};

// Solo vive durante una petición del tablero. Nunca se almacena entre empresas.
export interface DashboardLoad {
  report?: Pick<WorkpaperYearContext, 'company' | 'ejercicio' | 'catalogAccounts' | 'movementSummary'>;
  sources?: Pick<WorkpaperYearContext, 'cfdis' | 'yearPolizas'>;
}

export interface WorkpaperYearContext {
  company: Company;
  ejercicio: number;
  catalogAccounts: AccountWithBalance[];
  movementSummary: JoinedPolizaMovementInput[];
  cfdis: CfdiDocument[];
  yearPolizas: Poliza[];
  rules: AccountingRuleRecord[];
  thirdParties: ThirdPartyRecord[];
  fixedAssets: FixedAssetRecord[];
  customInpcEntries: Awaited<ReturnType<typeof fetchSupabaseCustomInpcEntries>>;
  losses: FiscalLossUpdateInput[];
  isrFavorIds: Set<string>;
  bankRetentionIds: Set<string>;
  suaIsnIds: Set<string>;
  ytdRetentionRows: YtdRetentionMovRow[];
}

export async function fetchSupabaseFiscalLosses(companyId: string): Promise<FiscalLossUpdateInput[]> {
  if (!supabase) return [];
  try {
    const res = await supabase
      .from('fiscal_loss_carryforwards')
      .select('loss_year, remaining_amount, inpc_first_update_month, inpc_last_applied')
      .eq('company_id', companyId)
      .order('loss_year', { ascending: true });
    if (res.error || !Array.isArray(res.data)) return [];
    return readRows(res.data).map((r) => ({
      lossYear: Number(r.loss_year),
      remainingAmount: Number(r.remaining_amount ?? 0),
      inpcFirstUpdateMonth: r.inpc_first_update_month !== null && r.inpc_first_update_month !== undefined ? Number(r.inpc_first_update_month) : null,
      inpcLastApplied: r.inpc_last_applied !== null && r.inpc_last_applied !== undefined ? Number(r.inpc_last_applied) : null
    }));
  } catch {
    return [];
  }
}

export async function prefetchWorkpaperYearContext(
  company: Company,
  ejercicio: number,
  maxPeriod: number,
  shared?: DashboardLoad
): Promise<WorkpaperYearContext> {
  const cutoff = maxPeriod === 13 ? 12 : Math.max(1, Math.min(12, maxPeriod));
  const report = shared?.report;
  const reuse = report?.company.id === company.id && report.ejercicio === ejercicio ? report : undefined;
  const [rawAccounts, movementSummary, cfdis, yearPolizas, rules, thirdParties, fixedAssetsRes, customInpcEntries, losses] =
    await Promise.all([
      supabase && !reuse
        ? fetchAllRows(async (from, to) =>
            getRequiredSupabase().from('accounts').select('*').eq('company_id', company.id).order('code', { ascending: true }).range(from, to)
          )
        : Promise.resolve([]),
      reuse?.movementSummary ?? (supabase ? fetchCompanyMovementSummary(company.id, ejercicio) : Promise.resolve([])),
      supabaseCfdi.getCfdis(company.id, { ejercicio, includePortfolioHistory: true }),
      supabasePolizas.getPolizas(company.id, ejercicio, 'ALL'),
      supabaseAccountingRules.listAccountingRules(company.id),
      supabaseFiscalAndAssets.getThirdParties(company.id),
      supabaseFiscalAndAssets.getFixedAssets(company.id, ejercicio, cutoff),
      fetchSupabaseCustomInpcEntries(company.id),
      fetchSupabaseFiscalLosses(company.id)
    ]);

  if (shared) shared.sources = { cfdis, yearPolizas };
  const catalogAccounts = reuse?.catalogAccounts ?? rawAccounts.map(mapSupabaseAccount);
  const isrFavorIds = new Set(
    catalogAccounts
      .filter((a) => a.isAffectable && !isBankIsrRetentionAccount(a) && !isPendingCollection113Account(a) && (a.code === '113-02-001' || a.satGroupCode === '113.02'))
      .map((a) => a.id)
  );
  const bankRetentionIds = new Set(catalogAccounts.filter((a) => isBankIsrRetentionAccount(a)).map((a) => a.id));
  const suaIsnIds = new Set(
    catalogAccounts
      .filter((a) => a.isAffectable && (a.code === '211-01-002' || a.code === '213-01-004' || a.satGroupCode === '213.04'))
      .map((a) => a.id)
  );
  const allRetentionIds = Array.from(new Set([...isrFavorIds, ...bankRetentionIds, ...suaIsnIds]));

  const ytdRetentionRows =
    supabase && allRetentionIds.length > 0 && cutoff >= 1
      ? await fetchAllRows<YtdRetentionMovRow>(async (from, to) =>
          getRequiredSupabase()
            .from('poliza_movements')
            .select('account_id, cargo, abono, referencia, concepto, polizas!inner(company_id, ejercicio, periodo)')
            .in('account_id', allRetentionIds)
            .eq('polizas.company_id', company.id)
            .eq('polizas.ejercicio', ejercicio)
            .gte('polizas.periodo', 1)
            .lte('polizas.periodo', cutoff)
            .order('id', { ascending: true })
            .range(from, to)
        )
      : [];

  return {
    company, ejercicio, catalogAccounts, movementSummary, cfdis, yearPolizas,
    rules, thirdParties, fixedAssets: fixedAssetsRes.assets, customInpcEntries, losses,
    isrFavorIds, bankRetentionIds, suaIsnIds, ytdRetentionRows
  };
}

export function computeYtdRetentionsFromContext(ctx: WorkpaperYearContext, upToPeriod: number) {
  const cutoff = upToPeriod === 13 ? 12 : Math.max(1, Math.min(12, upToPeriod));
  const isrMovs: YtdRetentionMovRow[] = [];
  const bankMovs: YtdRetentionMovRow[] = [];
  const suaMovs: YtdRetentionMovRow[] = [];
  for (const row of ctx.ytdRetentionRows) {
    const pObj = Array.isArray(row.polizas) ? row.polizas[0] : row.polizas;
    const per = Number(pObj?.periodo ?? 0);
    if (per < 1 || per > cutoff) continue;
    if (ctx.isrFavorIds.has(row.account_id)) isrMovs.push(row);
    if (ctx.bankRetentionIds.has(row.account_id)) bankMovs.push(row);
    if (ctx.suaIsnIds.has(row.account_id)) suaMovs.push(row);
  }
  return {
    ytdIsrRetenidoCharges: fromCents(computeNet113RetainedIsrCents(isrMovs)),
    ytdBankIsrRetenidoCharges: fromCents(computeNet113RetainedIsrCents(bankMovs)),
    ytdSuaIsnPaidCharges: fromCents(suaMovs.reduce((s, m) => s + Math.max(0, toCents(m.cargo ?? 0)), 0))
  };
}

import type { AdminAction, AdminPanel, AdminResult } from './admin';
import type { CaseList, CaseParams, Entry, Tracking } from './excepciones';
import type { Breakdown, ClosePage, CloseReport } from './conciliacion';
import type { HistoryQuery, HistoryResult } from './historico';
import type { ClassificationRule } from './clasificacion';
import type { Adjustment, ChangeRule, ReclassQuery, ReclassReport } from './reclasificacion';
import type { TableDef } from '../database-tables.types';
import type { RpcDef } from '../database-rpcs.types';
import type { Link, Mapping, Movement, Posting, Proposal, ReviewContext } from './types';
export type Profit = {
  company_id: string;
  shipment_id: string;
  reference: string;
  mode: string;
  business_segment_id: string;
  ejercicio: number;
  periodo: number;
  revenue: number;
  costs: number;
  profit: number;
};
export type BridgeTables = {
  lc_shipments: TableDef<{
    movement_id: string; company_id: string; event_id: string; shipment_id: string; reference: string; mode: string;
  }>;
  lc_links: TableDef<Link>;
  lc_mappings: TableDef<Mapping>;
  lc_proposals: TableDef<Proposal>;
};
export type BridgeFunctions = {
  lc_reconciliation_dossier: RpcDef<{ p_company: string; p_lookup: string }, unknown>;
  lc_monthly_close: RpcDef<{ p_company: string; p_period: string }, CloseReport>;
  lc_monthly_detail: RpcDef<{
    p_company: string; p_period: string; p_metric: Breakdown; p_page: number;
  }, ClosePage>;
  lc_exception_list: RpcDef<{ p_company: string }, CaseList>;
  lc_exception_update: RpcDef<CaseParams, Tracking>;
  lc_exception_history: RpcDef<{ p_company: string; p_event: string }, Entry[]>;
  lc_batch_fingerprint: RpcDef<{ p_company: string; p_events: string[] }, string>;
  lc_review_batch: RpcDef<{
    p_company: string;
    p_request: string;
    p_fingerprint: string;
    p_items: { id: string; poliza: Posting; movements: Movement[]; cfdi: Record<string, unknown> | null }[];
  }, {
    requestId: string;
    count: number;
    results: { id: string; status: string; poliza_id: string }[];
  }>;
  lc_foreign_check: RpcDef<{ p_company: string; p_event: string; p_supplier: string }, boolean>;
  lc_rep_check: RpcDef<{ p_company: string; p_event: string; p_rep: string }, boolean>;
  lc_preview_xml_matches: RpcDef<{ p_company: string; p_event: string; p_uuid: string }, boolean>;
  lc_reclass_report: RpcDef<ReclassQuery, ReclassReport>;
  lc_reclass_rules: RpcDef<{ p_company: string }, ClassificationRule[]>;
  lc_reclass_rule: RpcDef<{ p_company: string; p_rule: ChangeRule }, ClassificationRule>;
  lc_reclass_apply: RpcDef<
    { p_company: string; p_items: Adjustment[] }, { movementId: string; adjustmentId: string; journalId: string }[]
  >;
  lc_reclass_reverse: RpcDef<{ p_company: string; p_adjustment: string; p_reason: string }, { journalId: string }>;
  lc_history_report: RpcDef<HistoryQuery, HistoryResult>;
  lc_support_session: RpcDef<{ p_action: 'start' | 'end' | 'status'; p_company?: string }, string | null>;
  lc_admin_panel: RpcDef<{ p_query: string; p_state: string; p_page: number; p_company?: string }, AdminPanel>;
  lc_admin_action: RpcDef<AdminAction, AdminResult>;
  lc_change_concept: RpcDef<
    { p_company: string; p_poliza: string; p_previous: string; p_concept: string },
    string
  >;
  lc_reversed_foreign: RpcDef<{ p_company: string; p_documents: string[] }, string[]>;
  lc_set_enabled: RpcDef<{ p_company: string; p_enabled: boolean }, boolean>;
  lc_pdf: RpcDef<{ p_company: string; p_event?: string; p_document?: string }, string | null>;
  lc_issue_code: RpcDef<{ p_company: string }, string>;
  lc_revoke: RpcDef<{ p_company: string }, unknown>;
  lc_review_context: RpcDef<{ p_company: string; p_event: string }, ReviewContext>;
  lc_review: RpcDef<
    {
      p_company: string;
      p_event: string;
      p_action: string;
      p_reason: string;
      p_poliza: Posting | null;
      p_movements: Movement[];
      p_cfdi: Record<string, unknown> | null;
    },
    unknown
  >;
  lc_reclass_origin: RpcDef<{ p_company: string; p_event: string }, import('./reclasificacion').RuleOrigin>;
};

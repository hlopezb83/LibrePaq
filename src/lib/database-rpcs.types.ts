import type { Sueldos605ManualInputs } from '../shared/engine/sueldos-605.types';

export type RpcDef<
  Args extends Record<string, unknown> | never = Record<string, unknown>,
  Returns = unknown
> = {
  Args: Args;
  Returns: Returns;
};

export type DatabaseFunctions = {
  erp_journal_bank_impact: RpcDef<{p_company:string; p_journal:string; p_actor:string}>;
  erp_add_ratification: RpcDef<{p_company:string; p_journal:string; p_actor:string;
    p_confirm:import('./ratificacion-add').RatificationInput | null}>;
  exercise_next_access: RpcDef<{p_company:string;p_year:number;p_action:'status'|'list'|'set';p_data:Record<string,unknown>}>;
  exercise_mixed_services: RpcDef<{p_company:string;p_year:number;p_action:'list'|'prepare'|'approve'|'reject';p_data:Record<string,unknown>}>;
  exercise_fees: RpcDef<{p_company:string;p_year:number;p_action:'list'|'prepare'|'approve'|'reject';p_data:Record<string,unknown>}>;
  exercise_fee_vat: RpcDef<{p_company:string;p_year:number;p_action:'list'|'prepare'|'approve'|'reject';p_data:Record<string,unknown>}>;
  exercise_fee_issuers: RpcDef<{p_company:string;p_year:number;p_action:'list'|'prepare'|'approve'|'reject';p_data:Record<string,unknown>}>;
  exercise_journals: RpcDef<{p_company:string;p_year:number;p_action:'preview'|'confirm';p_data:Record<string,unknown>}>;
  rectify_exercise: RpcDef<{p_company:string;p_year:number;p_action:'list'|'prepare'|'approve'|'reject';p_data:Record<string,unknown>}>;
  exercise_version: RpcDef<{p_company:string;p_year:number;p_action:'preview'|'seal'|'review'|'reject'|'activate';p_data:Record<string,unknown>}>;
  exercise_ledger: RpcDef<{p_company:string;p_year:number;p_generation?:number|null;p_book?:string|null}>;
  unapply_exercise: RpcDef<{p_company:string;p_year:number;p_action:'list'|'prepare'|'approve'|'reject';p_data:Record<string,unknown>}>;
  exercise_posting: RpcDef<{p_company:string;p_year:number;p_action:'list'|'prepare'|'review'|'reject'|'approve';p_data:Record<string,unknown>}>;
  exercise_protected: RpcDef<{p_company:string;p_year:number}>;
  exercise_documents: RpcDef<{p_company:string;p_year:number;p_data:Record<string,unknown>}>;
  exercise_document_open: RpcDef<{p_company:string;p_year:number}>;
  exercise_next: RpcDef<{p_company:string;p_year:number;p_action:'access'|'list'|'preview'|'prepare'|'review'|'approve'|'reject';p_data:Record<string,unknown>}>;
  rebuild_exercise: RpcDef<{
    p_company: string; p_year: number;
    p_action: 'read' | 'start' | 'bank' | 'propose' | 'opening' | 'reviewOpening' | 'record'
      | 'allocate' | 'reviewGroup' | 'clearTransit' | 'reviewTransit' | 'access' | 'workspace' | 'importBridge';
    p_data: Record<string, unknown>;
  }>;
  erp27_access: RpcDef<{p_company:string}>;
  erp27_inbox_statements: RpcDef<{
    p_company: string; p_year: number; p_month: number; p_id: string | null; p_version: number | null;
  }>;
  erp27_import_statement: RpcDef<{
    p_company: string; p_id: string; p_version: number; p_support: string; p_account: string;
  }>;
  erp27_invoice_history: RpcDef<{p_company:string;p_event:string}>;
  erp27_reassign_bank: RpcDef<{
    p_company: string; p_bank: string; p_previous: string; p_next: string; p_reason: string;
  }>;
  bank_registry: RpcDef<{ p_company: string; p_action: string; p_payload: Record<string, unknown> }>;
  erp27_bank_catalog: RpcDef<{p_company:string}>;
  erp27_mcp_connections: RpcDef<{
    p_company: string; p_action: string; p_id: string | null; p_scope: string | null; p_name: string | null;
  }>;
  erp27_mcp_user: RpcDef<{
    p_company: string; p_action: string; p_id: string | null; p_version: string | null; p_scope: string | null;
  }>;
  erp27_statements: RpcDef<{
    p_company: string; p_account: string; p_year: number; p_month: number;
    p_id: string | null; p_version: number | null;
  }>;
  erp27_bank: RpcDef<{p_company:string;p_account:string;p_year:number;p_month:number;p_selection:Record<string,string>[]|null}>;
  erp27_fiscal: RpcDef<{p_company:string;p_year:number;p_month:number;p_decision:Record<string,string>|null}>;
  erp_close_year: RpcDef<{
    p_company_id: string; p_ejercicio: number; p_poliza: Record<string, unknown>;
    p_movements: unknown[]; p_switch_to_period_13: boolean;
  }, { closed: boolean; polizaId: string; folio: number; ejercicio: number; periodo: number }>;
  fiscal_iva_monitor: RpcDef<{ p_targets: Record<string,number> }, Record<string,{ credit:number; expense:number }>>;
  fiscal_iva_projection: RpcDef<{ p_company: string; p_year: number; p_period: number },
    Record<number, { credit: number; expense: number }>>;
  fiscal_manage_staff: RpcDef<{ p_company: string; p_member: string|null; p_user: string|null; p_allow: boolean|null },
    import('../shared/fiscal-dossier').FiscalTeam>;
  fiscal_dossier: RpcDef<{ p_company: string; p_month: number; p_cmd: import('../shared/fiscal-dossier').DossierCommand }>;
  erp_post_bank_line: RpcDef<{ p_company: string; p_line: string; p_movements: unknown[] },
    { id: string; reused: boolean; folio?: number }>;
  erp_journal_rows: RpcDef<{ p_company: string; ids: string[] }>;
  erp_journal_index: RpcDef<{ p_company: string; filters: import('../shared/journal-query').JournalQuery }>;
  erp_count: RpcDef<{ p_company: string; metric: string; y: number; m: number; account: string }>;
  erp_cfdi_index: RpcDef<{ p_company: string; filters: import('../shared/vault-query').VaultQuery }>;
  erp_cfdi_checks: RpcDef<{ p_company: string; p_ids: string[] }>;
  erp_rep_sustitutos: RpcDef<{ p_company: string; p_ids: string[] }>;
  admin_get_company_detail: RpcDef<{ p_company_id: string }, unknown>;
  admin_get_platform_summary: RpcDef<Record<string, never>, unknown>;
  sat_prepare_close: RpcDef<{ p_company: string; p_year: number; p_month: number }, number>;
  admin_get_sat_health: RpcDef<Record<string, never>, unknown>;
  admin_list_audit_logs_paginated: RpcDef<Record<string, unknown>, unknown>;
  admin_list_companies_paginated: RpcDef<Record<string, unknown>, unknown>;
  admin_list_users_paginated: RpcDef<Record<string, unknown>, unknown>;
  admin_run_health_scan: RpcDef<Record<string, never>, unknown>;
  apply_bank_nm_matches_atomic: RpcDef<{
    p_company_id: string;
    p_pairs: Array<Record<string, unknown>>;
  }>;
  apply_depreciation_poliza_atomic: RpcDef<Record<string, unknown>, Record<string, unknown> | null>;
  apply_fixed_asset_baja_atomic: RpcDef<Record<string, unknown>, Record<string, unknown> | null>;
  close_year_poliza_atomic: RpcDef<Record<string, unknown>, Record<string, unknown> | null>;
  create_company_with_seed_atomic: RpcDef<Record<string, unknown>, Record<string, unknown> | null>;
  delete_bank_statement_line_atomic: RpcDef<{ p_company_id: string; p_bank_line_id: string }>;
  delete_business_segment_atomic: RpcDef<{ p_company_id: string; p_segment_id: string }>;
  delete_company_cascade: RpcDef<{ company_id_param: string }>;
  delete_poliza_atomic: RpcDef<{ p_company_id: string; p_poliza_id: string }>;
  get_company_despacho_name: RpcDef<{ p_company_id: string }, string | null>;
  get_company_monthly_trend_rpc: RpcDef<
    { p_company_id: string; p_ejercicio: number },
    Array<{
      periodo: number;
      account_type: string;
      account_code: string | null;
      sat_group_code: string | null;
      cargo: number | string | null;
      abono: number | string | null;
    }>
  >;
  get_company_movement_summary_rpc: RpcDef<
    { p_company_id: string; p_max_ejercicio: number },
    Array<{
      account_id: string;
      ejercicio: number;
      periodo: number;
      origin: string | null;
      cargo: number | string | null;
      abono: number | string | null;
    }>
  >;
  get_despacho_monitor_summary: RpcDef<
    { p_ejercicio: number; p_periodo: number },
    Array<Record<string, unknown>>
  >;
  get_period_locks_by_year_rpc: RpcDef<
    { p_company_id: string; p_ejercicio: number },
    Array<{
      company_id: string;
      ejercicio: number;
      periodo: number;
      is_locked: boolean;
      locked_at: string | null;
      notes: string | null;
    }>
  >;
  reclassify_account_movements_atomic: RpcDef<{
    p_company_id: string;
    p_from_account_id: string;
    p_to_account_id: string;
    p_ejercicio: number;
    p_period_from?: number;
    p_period_to?: number;
  }, Record<string, unknown> | null>;
  replace_company_catalog_atomic: RpcDef<{
    p_company_id: string;
    p_accounts: Array<Record<string, unknown>>;
  }>;
  restore_company_backup_atomic: RpcDef<{ p_payload: unknown }>;
  save_annual_tax_inputs_atomic: RpcDef<{
    p_company_id: string;
    p_ejercicio: number;
    p_snapshot: {
      inpc_cierre_anterior: number;
      inpc_cierre_actual: number;
      cuca_inicial: number;
      aportaciones_capital: number;
      reducciones_capital: number;
      cufin_inicial: number;
      dividendos_pagados: number;
      ptu_pagada_anterior: number;
      no_deducibles_manual: number;
      deducciones_personales?: number;
      sueldos_605_inputs?: Sueldos605ManualInputs | null;
    };
    p_pagos_provisionales: number | null;
  }, undefined>;
  save_inventory_period_with_poliza_atomic: RpcDef<Record<string, unknown>, Record<string, unknown> | null>;
  transition_poliza_review_status_atomic: RpcDef<{
    p_company_id: string;
    p_poliza_id: string;
    p_target_status: string;
  }, Record<string, unknown> | null>;
  unlink_reversed_cancelled_cfdis_atomic: RpcDef<{
    p_company_id: string;
    p_cfdi_ids: string[];
    p_reverse_poliza_id: string;
  }>;
  unmatch_bank_group_atomic: RpcDef<{ p_company_id: string; p_bank_line_id: string }>;
  upsert_poliza_atomic: RpcDef<{
    p_company_id: string;
    p_poliza: Record<string, unknown>;
    p_movements: unknown[];
    p_cfdi_uuids: string[];
  }, Record<string, unknown> | null>;
};

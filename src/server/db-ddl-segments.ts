export const SEGMENTS_TEMPLATES_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS business_segments (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    parent_id TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(company_id, code)
  );

  CREATE TABLE IF NOT EXISTS poliza_templates (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    tipo TEXT NOT NULL DEFAULT 'DIARIO' CHECK (tipo IN ('INGRESO', 'EGRESO', 'DIARIO')),
    concepto_default TEXT NOT NULL DEFAULT '',
    movements_json TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS custom_inpc_entries (
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    year INTEGER NOT NULL,
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    inpc_value REAL NOT NULL,
    source TEXT NOT NULL DEFAULT 'MANUAL',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (company_id, year, month)
  );

  CREATE TABLE IF NOT EXISTS fiscal_loss_carryforwards (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    loss_year INTEGER NOT NULL,
    original_amount REAL NOT NULL DEFAULT 0,
    applied_amount REAL NOT NULL DEFAULT 0,
    remaining_amount REAL NOT NULL DEFAULT 0,
    inpc_first_update_month INTEGER,
    inpc_last_applied REAL,
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(company_id, loss_year)
  );

  CREATE INDEX IF NOT EXISTS idx_business_segments_company ON business_segments(company_id, code);
  CREATE INDEX IF NOT EXISTS idx_poliza_templates_company ON poliza_templates(company_id, name);
  CREATE INDEX IF NOT EXISTS idx_fiscal_loss_carryforwards_company ON fiscal_loss_carryforwards(company_id, loss_year);
  CREATE INDEX IF NOT EXISTS idx_poliza_movements_segment ON poliza_movements(business_segment_id);

  CREATE TABLE IF NOT EXISTS accounting_rules (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    match_rfc TEXT,
    match_clave_prod_serv TEXT,
    match_uso_cfdi TEXT,
    direction TEXT NOT NULL DEFAULT 'RECIBIDO' CHECK (direction IN ('EMITIDO','RECIBIDO')),
    operation_account_code TEXT NOT NULL,
    counter_account_code TEXT,
    deductible_pct REAL NOT NULL DEFAULT 100 CHECK (deductible_pct >= 0 AND deductible_pct <= 100),
    priority INTEGER NOT NULL DEFAULT 10,
    auto_learned INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_accounting_rules_company_id ON accounting_rules(company_id, priority ASC);

  CREATE TABLE IF NOT EXISTS annual_tax_snapshots (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    ejercicio INTEGER NOT NULL,
    inpc_cierre_anterior REAL NOT NULL DEFAULT 137.949,
    inpc_cierre_actual REAL NOT NULL DEFAULT 143.042,
    cuca_inicial REAL NOT NULL DEFAULT 0,
    aportaciones_capital REAL NOT NULL DEFAULT 0,
    reducciones_capital REAL NOT NULL DEFAULT 0,
    cufin_inicial REAL NOT NULL DEFAULT 0,
    dividendos_pagados REAL NOT NULL DEFAULT 0,
    ptu_pagada_anterior REAL NOT NULL DEFAULT 0,
    no_deducibles_manual REAL NOT NULL DEFAULT 0,
    deducciones_personales REAL NOT NULL DEFAULT 0,
    sueldos_605_inputs TEXT DEFAULT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(company_id, ejercicio)
  );
  CREATE INDEX IF NOT EXISTS idx_annual_tax_snapshots_company ON annual_tax_snapshots(company_id);

  CREATE TABLE IF NOT EXISTS inventory_periods (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    ejercicio INTEGER NOT NULL,
    periodo INTEGER NOT NULL,
    initial_inventory REAL NOT NULL DEFAULT 0,
    purchases_override REAL,
    final_inventory REAL NOT NULL DEFAULT 0,
    method TEXT NOT NULL DEFAULT 'ANALITICO' CHECK (method IN ('ANALITICO','PERPETUO')),
    poliza_id TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(company_id, ejercicio, periodo)
  );
  CREATE INDEX IF NOT EXISTS idx_inventory_periods_company ON inventory_periods(company_id, ejercicio);

  CREATE TABLE IF NOT EXISTS bank_statement_matches (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    bank_line_id TEXT NOT NULL REFERENCES bank_statement_lines(id) ON DELETE CASCADE,
    movement_id TEXT NOT NULL,
    poliza_id TEXT NOT NULL,
    matched_amount REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_statement_matches_pair ON bank_statement_matches(bank_line_id, movement_id);
  CREATE INDEX IF NOT EXISTS idx_bank_statement_matches_company ON bank_statement_matches(company_id, bank_line_id);

  CREATE TABLE IF NOT EXISTS bank_reconciliation_closures (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL,
    ejercicio INTEGER NOT NULL,
    periodo INTEGER NOT NULL,
    saldo_banco_cierre REAL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(company_id, account_id, ejercicio, periodo)
  );

  CREATE TABLE IF NOT EXISTS despacho_deliverable_branding (
    id TEXT PRIMARY KEY,
    scope_key TEXT NOT NULL UNIQUE,
    company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
    organization_id TEXT,
    firm_name TEXT NOT NULL DEFAULT '',
    auditor_name TEXT NOT NULL DEFAULT '',
    auditor_cedula TEXT NOT NULL DEFAULT '',
    preparer_name TEXT NOT NULL DEFAULT 'Auxiliar Contable',
    legal_rep_name TEXT NOT NULL DEFAULT '',
    legal_rep_title TEXT NOT NULL DEFAULT 'Representante Legal',
    issuance_city TEXT NOT NULL DEFAULT 'Ciudad de México',
    logo_data_url TEXT,
    notes_text TEXT NOT NULL DEFAULT '',
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS workspace_members (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    user_id TEXT,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('SOCIO','CONTADOR','AUXILIAR','CLIENTE_LECTURA')),
    access_scope TEXT NOT NULL DEFAULT 'ALL_COMPANIES' CHECK (access_scope IN ('ALL_COMPANIES','RESTRICTED')),
    status TEXT NOT NULL DEFAULT 'INVITADO' CHECK (status IN ('ACTIVO','INVITADO','REVOCADO')),
    invited_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_workspace_members_ws_email ON workspace_members (workspace_id, lower(email));
  CREATE INDEX IF NOT EXISTS idx_workspace_members_user_id ON workspace_members (user_id);

  CREATE TABLE IF NOT EXISTS company_member_access (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES workspace_members(id) ON DELETE CASCADE,
    user_id TEXT,
    role_override TEXT CHECK (role_override IN ('SOCIO','CONTADOR','AUXILIAR','CLIENTE_LECTURA')),
    created_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_company_member_access_comp_member ON company_member_access (company_id, member_id);

  CREATE TABLE IF NOT EXISTS company_audit_logs (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL,
    actor_user_id TEXT,
    actor_email TEXT NOT NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_company_audit_logs_comp_created ON company_audit_logs (company_id, created_at DESC);
`;

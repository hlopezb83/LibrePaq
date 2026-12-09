import { addMissingColumnsIfTableExists, type SqliteDdlTarget } from './db-migrations';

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

function addMissingColumn(
  database: SqliteDdlTarget,
  existingCols: ReadonlyArray<{ name: string }>,
  table: string,
  col: string,
  definition: string
): void {
  if (!existingCols.some((c) => c.name === col)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition};`);
  }
}

function migrateThirdPartiesSqlite(database: SqliteDdlTarget): void {
  if (!database.query) return;
  const tpMeta = database
    .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'third_parties'")
    .all() as Array<{ sql?: string }>;
  const tableSql = tpMeta[0]?.sql || '';
  const hasLegacyUnique = /UNIQUE\s*\(\s*company_id\s*,\s*rfc\s*\)/i.test(tableSql);
  const lacksExpandedOps = !tableSql.includes("'02'") || !tableSql.includes("'87'");

  if (tableSql && (hasLegacyUnique || lacksExpandedOps)) {
    const tpCols = database.query('PRAGMA table_info(third_parties)').all() as Array<{ name: string }>;
    const hasIdFiscal = tpCols.some((c) => c.name === 'id_fiscal');
    const hasPais = tpCols.some((c) => c.name === 'pais');
    const hasJuris = tpCols.some((c) => c.name === 'jurisdiccion_fiscal');
    const hasRegion = tpCols.some((c) => c.name === 'region_fronteriza');
    const hasDedPct = tpCols.some((c) => c.name === 'deductible_pct');

    database.exec(`
      CREATE TABLE third_parties_r11 (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        rfc TEXT NOT NULL,
        nombre TEXT NOT NULL,
        rol TEXT NOT NULL DEFAULT 'PROVEEDOR',
        cuenta_operacion_code TEXT NOT NULL,
        cuenta_contrapartida_code TEXT NOT NULL,
        tipo_tercero_diot TEXT NOT NULL DEFAULT '04',
        tipo_operacion_diot TEXT NOT NULL DEFAULT '85' CHECK (tipo_operacion_diot IN ('02','03','06','07','08','85','87')),
        tasa_iva_default INTEGER NOT NULL DEFAULT 16,
        estatus_69b TEXT NOT NULL DEFAULT 'LIMPIO',
        id_fiscal TEXT,
        pais TEXT,
        jurisdiccion_fiscal TEXT,
        region_fronteriza TEXT NOT NULL DEFAULT 'NORTE',
        deductible_pct INTEGER NOT NULL DEFAULT 100,
        updated_at TEXT NOT NULL
      );
      INSERT INTO third_parties_r11 (
        id, company_id, rfc, nombre, rol, cuenta_operacion_code, cuenta_contrapartida_code,
        tipo_tercero_diot, tipo_operacion_diot, tasa_iva_default, estatus_69b,
        id_fiscal, pais, jurisdiccion_fiscal, region_fronteriza, deductible_pct, updated_at
      )
      SELECT
        id, company_id, rfc, nombre, rol, cuenta_operacion_code, cuenta_contrapartida_code,
        tipo_tercero_diot,
        CASE WHEN tipo_operacion_diot IN ('02','03','06','07','08','85','87') THEN tipo_operacion_diot ELSE '85' END,
        tasa_iva_default, estatus_69b,
        ${hasIdFiscal ? 'id_fiscal' : 'NULL'},
        ${hasPais ? 'pais' : 'NULL'},
        ${hasJuris ? 'jurisdiccion_fiscal' : 'NULL'},
        ${hasRegion ? "COALESCE(NULLIF(region_fronteriza, ''), 'NORTE')" : "'NORTE'"},
        ${hasDedPct ? 'CAST(COALESCE(deductible_pct, 100) AS INTEGER)' : '100'},
        updated_at
      FROM third_parties;
      DROP TABLE third_parties;
      ALTER TABLE third_parties_r11 RENAME TO third_parties;
    `);
  } else {
    const tpCols = database.query('PRAGMA table_info(third_parties)').all() as Array<{ name: string }>;
    if (tpCols.length > 0) {
      addMissingColumn(database, tpCols, 'third_parties', 'region_fronteriza', "TEXT NOT NULL DEFAULT 'NORTE'");
      addMissingColumn(database, tpCols, 'third_parties', 'deductible_pct', 'INTEGER NOT NULL DEFAULT 100');
    }
  }

  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_third_parties_company_rfc_non_foreign
      ON third_parties(company_id, rfc) WHERE tipo_tercero_diot <> '05';
    CREATE UNIQUE INDEX IF NOT EXISTS uq_third_parties_company_rfc_foreign
      ON third_parties(company_id, rfc, COALESCE(id_fiscal, ''), nombre) WHERE tipo_tercero_diot = '05';
  `);
}

export function ensureSegmentsTemplatesTablesAndMigrations(database: SqliteDdlTarget): void {
  if (database.query) {
    const cfdiCols = database.query('PRAGMA table_info(cfdi_documents)').all() as Array<{ name: string }>;
    if (cfdiCols.length > 0) {
      addMissingColumn(database, cfdiCols, 'cfdi_documents', 'validacion_efos', 'TEXT');
      addMissingColumn(database, cfdiCols, 'cfdi_documents', 'es_cancelable', 'TEXT');
      addMissingColumn(database, cfdiCols, 'cfdi_documents', 'estatus_cancelacion', 'TEXT');
      addMissingColumn(database, cfdiCols, 'cfdi_documents', 'deductible_pct', 'INTEGER NOT NULL DEFAULT 100');
      addMissingColumn(database, cfdiCols, 'cfdi_documents', 'is_foreign_no_cfdi', 'INTEGER NOT NULL DEFAULT 0');
    }

    const movCols = database.query('PRAGMA table_info(poliza_movements)').all() as Array<{ name: string }>;
    if (movCols.length > 0) {
      addMissingColumn(database, movCols, 'poliza_movements', 'payment_method_sat', 'TEXT');
      addMissingColumn(database, movCols, 'poliza_movements', 'bank_code_ori', 'TEXT');
      addMissingColumn(database, movCols, 'poliza_movements', 'account_ori', 'TEXT');
      addMissingColumn(database, movCols, 'poliza_movements', 'bank_code_dest', 'TEXT');
      addMissingColumn(database, movCols, 'poliza_movements', 'account_dest', 'TEXT');
      addMissingColumn(database, movCols, 'poliza_movements', 'beneficiary_name', 'TEXT');
      addMissingColumn(database, movCols, 'poliza_movements', 'beneficiary_rfc', 'TEXT');
      addMissingColumn(database, movCols, 'poliza_movements', 'cheque_num', 'TEXT');
      addMissingColumn(database, movCols, 'poliza_movements', 'business_segment_id', 'TEXT');
    }

    const faCols = database.query('PRAGMA table_info(fixed_assets)').all() as Array<{ name: string }>;
    if (faCols.length > 0) {
      addMissingColumn(database, faCols, 'fixed_assets', 'fecha_baja', 'TEXT');
      addMissingColumn(database, faCols, 'fixed_assets', 'precio_venta', 'REAL');
      addMissingColumn(database, faCols, 'fixed_assets', 'baja_poliza_id', 'TEXT');
      addMissingColumn(database, faCols, 'fixed_assets', 'vehicle_cap_type', 'TEXT');
    }

    migrateThirdPartiesSqlite(database);
  }

  database.exec(SEGMENTS_TEMPLATES_TABLES_DDL);

  addMissingColumnsIfTableExists(database, 'accounting_rules', [['is_active', 'INTEGER NOT NULL DEFAULT 1']]);
  addMissingColumnsIfTableExists(database, 'annual_tax_snapshots', [
    ['deducciones_personales', 'REAL NOT NULL DEFAULT 0'],
    ['sueldos_605_inputs', 'TEXT DEFAULT NULL']
  ]);
  addMissingColumnsIfTableExists(database, 'workspace_members', [
    ['access_scope', "TEXT NOT NULL DEFAULT 'ALL_COMPANIES'"]
  ]);
  if (database.query) {
    database.exec(
      "UPDATE workspace_members SET access_scope = 'RESTRICTED' WHERE access_scope != 'RESTRICTED' AND (role = 'CLIENTE_LECTURA' OR EXISTS (SELECT 1 FROM company_member_access cma WHERE cma.member_id = workspace_members.id));"
    );
  }
}

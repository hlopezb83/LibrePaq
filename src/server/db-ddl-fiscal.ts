export const FISCAL_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS fiscal_evidence (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE RESTRICT,
    month INTEGER NOT NULL, target INTEGER, payload TEXT NOT NULL, digest TEXT, pdf BLOB,
    bank_ref TEXT, UNIQUE(company_id,digest), UNIQUE(company_id,bank_ref)
  );
  CREATE INDEX IF NOT EXISTS evidence_month ON fiscal_evidence(company_id,month,seq);
  CREATE INDEX IF NOT EXISTS evidence_application ON fiscal_evidence(company_id,target,seq);

  -- Padrón de mantenimiento independiente. Ninguna invitación o alta de empresa lo alimenta.
  CREATE TABLE IF NOT EXISTS fiscal_staff_accreditations (
    workspace_id TEXT NOT NULL CHECK (trim(workspace_id)<>''),
    user_id TEXT NOT NULL CHECK (trim(user_id)<>''),
    approved_by TEXT NOT NULL CHECK (approved_by<>'' AND trim(approved_by,char(9,10,11,12,13,32))=approved_by),
    approved_at TEXT NOT NULL CHECK (julianday(approved_at) IS NOT NULL),
    revoked_at TEXT,
    reason TEXT NOT NULL CHECK (trim(reason,char(9,10,11,12,13,32))<>''),
    PRIMARY KEY (workspace_id,user_id)
  );

  CREATE TABLE IF NOT EXISTS period_locks (
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    ejercicio INTEGER NOT NULL,
    periodo INTEGER NOT NULL,
    is_locked INTEGER NOT NULL DEFAULT 0,
    locked_at TEXT,
    notes TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (company_id, ejercicio, periodo)
  );

  CREATE TABLE IF NOT EXISTS third_parties (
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
    art5_iva_classification TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS fixed_assets (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    codigo TEXT NOT NULL,
    nombre TEXT NOT NULL,
    categoria TEXT NOT NULL,
    fecha_adquisicion TEXT NOT NULL,
    cfdi_uuid TEXT,
    monto_original_inversion REAL NOT NULL,
    tasa_anual_pct REAL NOT NULL,
    meses_depreciados_previos INTEGER NOT NULL DEFAULT 0,
    inpc_adquisicion REAL NOT NULL DEFAULT 132.54,
    inpc_medio_periodo REAL NOT NULL DEFAULT 136.82,
    cuenta_activo_code TEXT NOT NULL DEFAULT '156-01-001',
    cuenta_dep_acum_code TEXT NOT NULL DEFAULT '171-01-001',
    cuenta_gasto_dep_code TEXT NOT NULL DEFAULT '601-01-006',
    estatus TEXT NOT NULL DEFAULT 'ACTIVO',
    fecha_baja TEXT,
    precio_venta REAL,
    baja_poliza_id TEXT,
    vehicle_cap_type TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tax_parameters (
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    ejercicio INTEGER NOT NULL,
    periodo INTEGER NOT NULL DEFAULT 0,
    coeficiente_utilidad REAL NOT NULL DEFAULT 0,
    perdidas_fiscales_pendientes REAL NOT NULL DEFAULT 0,
    pagos_provisionales_anteriores REAL NOT NULL DEFAULT 0,
    saldo_favor_iva_anterior REAL NOT NULL DEFAULT 0,
    tipo_cambio_dof_cierre REAL NOT NULL DEFAULT 0,
    ptu_pagada_ejercicio REAL NOT NULL DEFAULT 0,
    iva_retenido_enterado_mes_anterior REAL NOT NULL DEFAULT 0,
    override_iva_retenido_enterado INTEGER NOT NULL DEFAULT 0,
    override_perdidas_fiscales INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (company_id, ejercicio, periodo)
  );

  CREATE TABLE IF NOT EXISTS fixed_asset_depreciation_entries (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    asset_id TEXT NOT NULL REFERENCES fixed_assets(id) ON DELETE CASCADE,
    ejercicio INTEGER NOT NULL,
    periodo INTEGER NOT NULL,
    dep_contable REAL NOT NULL DEFAULT 0,
    dep_fiscal_actualizada REAL NOT NULL DEFAULT 0,
    factor_inpc REAL NOT NULL DEFAULT 1,
    poliza_id TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(asset_id, ejercicio, periodo)
  );

  CREATE TABLE IF NOT EXISTS poliza_cfdis (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    poliza_id TEXT NOT NULL REFERENCES polizas(id) ON DELETE CASCADE,
    cfdi_uuid TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(poliza_id, cfdi_uuid)
  );

  CREATE TABLE IF NOT EXISTS payroll_period_settings (
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    ejercicio INTEGER NOT NULL,
    periodo INTEGER NOT NULL,
    state_code TEXT NOT NULL DEFAULT 'CMX',
    isn_rate REAL NOT NULL DEFAULT 4.0,
    imss_patronal REAL NOT NULL DEFAULT 0,
    rcv REAL NOT NULL DEFAULT 0,
    infonavit REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (company_id, ejercicio, periodo)
  );

  CREATE TABLE IF NOT EXISTS sat_efos_69b (
    rfc TEXT PRIMARY KEY,
    nombre TEXT NOT NULL DEFAULT '',
    situacion TEXT NOT NULL DEFAULT 'PRESUNTO',
    fecha_publicacion TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_poliza_movements_poliza_id ON poliza_movements(poliza_id);
  CREATE INDEX IF NOT EXISTS idx_poliza_movements_account_id ON poliza_movements(account_id);
  CREATE INDEX IF NOT EXISTS idx_polizas_company_period ON polizas(company_id, ejercicio, periodo);
  CREATE INDEX IF NOT EXISTS idx_cfdi_company_fecha ON cfdi_documents(company_id, fecha DESC);
  CREATE INDEX IF NOT EXISTS idx_cfdi_poliza_id ON cfdi_documents(poliza_id);
  CREATE INDEX IF NOT EXISTS idx_bank_lines_period ON bank_statement_lines(company_id, account_id, ejercicio, periodo);
  CREATE INDEX IF NOT EXISTS idx_accounts_company_parent ON accounts(company_id, parent_code);

  CREATE TABLE IF NOT EXISTS platform_broadcasts (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, message TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'info',
    active INTEGER NOT NULL DEFAULT 1, starts_at TEXT, expires_at TEXT, created_by TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id TEXT PRIMARY KEY, actor_user_id TEXT, actor_email TEXT NOT NULL, action TEXT NOT NULL,
    target_type TEXT NOT NULL, target_id TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS admin_user_overrides (
    user_id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'ACTIVO', platform_role TEXT,
    updated_at TEXT NOT NULL, updated_by TEXT
  );

  CREATE TABLE IF NOT EXISTS workspace_quotas (
    workspace_id TEXT PRIMARY KEY, user_id TEXT, plan_tier TEXT NOT NULL DEFAULT 'FREE',
    max_companies INTEGER NOT NULL DEFAULT 3, max_cfdis_per_month INTEGER NOT NULL DEFAULT 500,
    max_storage_mb INTEGER NOT NULL DEFAULT 250, notes TEXT, updated_at TEXT NOT NULL, updated_by TEXT
  );
  CREATE TABLE IF NOT EXISTS platform_alerts (
    id TEXT PRIMARY KEY, code TEXT NOT NULL, severity TEXT NOT NULL, category TEXT NOT NULL,
    title TEXT NOT NULL, message TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT,
    status TEXT NOT NULL DEFAULT 'open', metadata_json TEXT NOT NULL DEFAULT '{}',
    detected_at TEXT NOT NULL, resolved_at TEXT, resolved_by TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_platform_broadcasts_active ON platform_broadcasts(active, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at ON admin_audit_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_platform_alerts_status_detected ON platform_alerts(status, detected_at DESC);
  CREATE INDEX IF NOT EXISTS idx_fixed_asset_dep_entries_company_period ON fixed_asset_depreciation_entries(company_id, ejercicio, periodo);
`;

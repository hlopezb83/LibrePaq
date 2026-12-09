-- ============================================================================
-- LIBREPAQ PRO — DECLARATIVE SCHEMA: 10_fiscal_and_sat_tables.sql
-- Tablas fiscales anuales, CFDI/SAT packages, auto-sync, emails, DOF,
-- branding de entregables, bitácoras de auditoría y cuotas de plataforma.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Extensiones SAT cron / HTTP
-- Source: 20261216000001_sat_pg_cron_pg_net.sql
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

-- ----------------------------------------------------------------------------
-- public.cfdi_documents
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261124000001_ola1_fiscal_multitasa_efos.sql,
--            20261125000008_ronda5_sat_resico_and_integrity.sql,
--            20261126000001_ronda7_security_rls_and_fiscal_integrity.sql,
--            20261127000001_ronda9_security_rbac_and_backup_hardening.sql,
--            20261128000001_ronda11_sat_parity_and_contpaqi.sql,
--            20261203000001_ronda21_period_lock_and_cfdi_cols.sql,
--            20261205000001_ronda27_critical_integrity_and_security.sql,
--            20261224000001_ola2_summary_and_batch_rpcs.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.cfdi_documents (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  uuid TEXT NOT NULL,
  fecha TIMESTAMPTZ NOT NULL,
  fecha_pago TEXT,
  tipo_comprobante TEXT NOT NULL,
  direction TEXT NOT NULL,
  serie TEXT NOT NULL DEFAULT '',
  folio TEXT NOT NULL DEFAULT '',
  emisor_rfc TEXT NOT NULL,
  emisor_nombre TEXT NOT NULL,
  receptor_rfc TEXT NOT NULL,
  receptor_nombre TEXT NOT NULL,
  concepto_principal TEXT NOT NULL,
  clave_prod_serv TEXT NOT NULL DEFAULT '01010101',
  moneda TEXT NOT NULL DEFAULT 'MXN',
  tipo_cambio NUMERIC(10, 4) NOT NULL DEFAULT 1.0000,
  subtotal NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  descuento NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  iva_trasladado NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  isr_retenido NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  iva_retenido NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  total NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  metodo_pago TEXT NOT NULL DEFAULT 'PUE',
  forma_pago TEXT NOT NULL DEFAULT '03',
  uso_cfdi TEXT NOT NULL DEFAULT 'G03',
  uuid_relacionado TEXT,
  status_sat TEXT NOT NULL DEFAULT 'VIGENTE',
  validacion_efos TEXT,
  es_cancelable TEXT,
  estatus_cancelacion TEXT,
  poliza_id TEXT,
  deductible_pct INTEGER NOT NULL DEFAULT 100,
  is_foreign_no_cfdi BOOLEAN NOT NULL DEFAULT FALSE,
  tax_breakdown JSONB,
  related_docs JSONB,
  exportacion TEXT,
  informacion_global JSONB,
  carta_porte JSONB,
  tipo_cambio_invalido BOOLEAN NOT NULL DEFAULT FALSE,
  art5_iva_classification TEXT,
  xml_raw TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT uq_cfdi_company_uuid UNIQUE (company_id, uuid)
);

CREATE INDEX idx_cfdi_company_uuid
  ON public.cfdi_documents (company_id, uuid);
CREATE UNIQUE INDEX uq_cfdi_documents_company_uuid
  ON public.cfdi_documents (company_id, uuid);
CREATE INDEX idx_cfdi_company_fecha
  ON public.cfdi_documents (company_id, fecha);
CREATE INDEX idx_cfdi_documents_company_created
  ON public.cfdi_documents (company_id, created_at);
CREATE INDEX idx_cfdi_company_fecha_pago
  ON public.cfdi_documents (company_id, fecha_pago);

-- ----------------------------------------------------------------------------
-- public.fiel_credentials
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261222000001_sat_auto_sync_schedule.sql,
--            20261223000001_ola1_rpc_security_and_schema_baseline.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.fiel_credentials (
  company_id TEXT PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  rfc_titular TEXT NOT NULL,
  nombre_titular TEXT NOT NULL,
  numero_serie TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  sha1_fingerprint TEXT NOT NULL,
  cer_base64 TEXT NOT NULL,
  key_base64 TEXT NOT NULL,
  private_key_pem TEXT NOT NULL,
  encryption_version TEXT,
  has_private_key BOOLEAN NOT NULL DEFAULT false,
  auto_sync_enabled BOOLEAN NOT NULL DEFAULT false,
  auto_sync_frequency TEXT NOT NULL DEFAULT 'WEEKLY'
    CHECK (auto_sync_frequency IN ('WEEKLY', 'BIWEEKLY', 'DAILY')),
  last_auto_sync_end_date DATE,
  last_auto_sync_at TIMESTAMPTZ,
  next_auto_sync_at TIMESTAMPTZ,
  auto_sync_consecutive_errors INTEGER NOT NULL DEFAULT 0,
  auto_sync_paused_reason TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_fiel_credentials_auto_sync_due
  ON public.fiel_credentials (next_auto_sync_at)
  WHERE auto_sync_enabled = true;

-- ----------------------------------------------------------------------------
-- public.sat_download_requests
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261123000001_superadmin_platform_ops.sql,
--            20261203000001_ronda21_period_lock_and_cfdi_cols.sql,
--            20261210000001_may01_sat_soap_retry_and_packages.sql,
--            20261221000001_sat_download_email_notifications.sql,
--            20261223000001_ola1_rpc_security_and_schema_baseline.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.sat_download_requests (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  id_solicitud_sat TEXT NOT NULL,
  tipo_solicitud TEXT NOT NULL,
  fecha_inicial TEXT NOT NULL,
  fecha_final TEXT NOT NULL,
  estado_solicitud TEXT NOT NULL,
  codigo_estado_sat TEXT NOT NULL,
  mensaje_sat TEXT NOT NULL,
  id_paquete_sat TEXT,
  cfdis_descargados INTEGER NOT NULL DEFAULT 0,
  modo_ejecucion TEXT NOT NULL DEFAULT 'SANDBOX_CRYPTO',
  soap_request_xml TEXT NOT NULL,
  soap_response_xml TEXT NOT NULL,
  sync_locked_until TIMESTAMPTZ,
  retry_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ,
  last_error TEXT,
  completed_package_ids TEXT[] NOT NULL DEFAULT '{}',
  backoff_minutes INTEGER DEFAULT 2,
  last_attempt_at TIMESTAMPTZ,
  notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sat_download_requests_created_at
  ON public.sat_download_requests (created_at DESC);
CREATE INDEX idx_sat_download_requests_unnotified
  ON public.sat_download_requests (company_id, estado_solicitud)
  WHERE notified_at IS NULL;

-- ----------------------------------------------------------------------------
-- public.sat_efos_69b
-- Source: 20261124000001_ola1_fiscal_multitasa_efos.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.sat_efos_69b (
  rfc TEXT PRIMARY KEY,
  nombre TEXT NOT NULL DEFAULT '',
  situacion TEXT NOT NULL DEFAULT 'PRESUNTO',
  fecha_publicacion TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_sat_efos_69b_situacion
  ON public.sat_efos_69b (situacion);

-- ----------------------------------------------------------------------------
-- public.tax_parameters
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261113000001_ronda7_tax_defaults_and_rls_hardening.sql,
--            20261124000007_ronda4_pyme_parity_and_integrity.sql,
--            20261126000001_ronda7_security_rls_and_fiscal_integrity.sql,
--            20261204000001_ronda24_integrity_and_rls_hardening.sql,
--            20261205000001_ronda27_critical_integrity_and_security.sql,
--            20261206000001_ronda28_integrity_usd_and_assets.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.tax_parameters (
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ejercicio INTEGER NOT NULL,
  periodo INTEGER NOT NULL DEFAULT 0,
  coeficiente_utilidad NUMERIC(8, 4) NOT NULL DEFAULT 0,
  perdidas_fiscales_pendientes NUMERIC(14, 2) NOT NULL DEFAULT 0,
  pagos_provisionales_anteriores NUMERIC(14, 2) NOT NULL DEFAULT 0,
  saldo_favor_iva_anterior NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tipo_cambio_dof_cierre NUMERIC(8, 4) NOT NULL DEFAULT 0,
  ptu_pagada_ejercicio NUMERIC(14, 2) DEFAULT 0,
  override_pagos_anteriores BOOLEAN NOT NULL DEFAULT false,
  override_saldo_favor_iva BOOLEAN NOT NULL DEFAULT false,
  iva_retenido_enterado_mes_anterior NUMERIC NOT NULL DEFAULT 0,
  override_iva_retenido_enterado BOOLEAN NOT NULL DEFAULT false,
  override_perdidas_fiscales BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (company_id, ejercicio, periodo)
);

-- ----------------------------------------------------------------------------
-- public.annual_tax_snapshots
-- Source: 20261124000005_ola3_annual_inventory.sql
--         (+ 20261127000001_ronda9_security_rbac_and_backup_hardening.sql,
--            20261223000001_ola1_rpc_security_and_schema_baseline.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.annual_tax_snapshots (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ejercicio INTEGER NOT NULL,
  inpc_cierre_anterior NUMERIC NOT NULL DEFAULT 139.38,
  inpc_cierre_actual NUMERIC NOT NULL DEFAULT 145.4,
  cuca_inicial NUMERIC NOT NULL DEFAULT 0,
  aportaciones_capital NUMERIC NOT NULL DEFAULT 0,
  reducciones_capital NUMERIC NOT NULL DEFAULT 0,
  cufin_inicial NUMERIC NOT NULL DEFAULT 0,
  dividendos_pagados NUMERIC NOT NULL DEFAULT 0,
  ptu_pagada_anterior NUMERIC NOT NULL DEFAULT 0,
  no_deducibles_manual NUMERIC NOT NULL DEFAULT 0,
  deducciones_personales NUMERIC DEFAULT 0,
  sueldos_605_inputs JSONB DEFAULT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_annual_tax_snapshots_company_year
  ON public.annual_tax_snapshots (company_id, ejercicio);
CREATE INDEX idx_annual_tax_snapshots_company
  ON public.annual_tax_snapshots (company_id);

-- ----------------------------------------------------------------------------
-- public.inventory_periods
-- Source: 20261124000005_ola3_annual_inventory.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.inventory_periods (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ejercicio INTEGER NOT NULL,
  periodo INTEGER NOT NULL,
  initial_inventory NUMERIC NOT NULL DEFAULT 0,
  purchases_override NUMERIC,
  final_inventory NUMERIC NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT 'ANALITICO' CHECK (method IN ('ANALITICO', 'PERPETUO')),
  poliza_id TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_inventory_periods_company_period
  ON public.inventory_periods (company_id, ejercicio, periodo);
CREATE INDEX idx_inventory_periods_company
  ON public.inventory_periods (company_id, ejercicio);

-- ----------------------------------------------------------------------------
-- public.payroll_period_settings
-- Source: 20261124000007_ronda4_pyme_parity_and_integrity.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.payroll_period_settings (
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ejercicio INTEGER NOT NULL,
  periodo INTEGER NOT NULL,
  state_code TEXT NOT NULL DEFAULT 'CMX',
  isn_rate NUMERIC(6, 3) NOT NULL DEFAULT 4.0,
  imss_patronal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  rcv NUMERIC(14, 2) NOT NULL DEFAULT 0,
  infonavit NUMERIC(14, 2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, ejercicio, periodo)
);

-- ----------------------------------------------------------------------------
-- public.custom_inpc_entries
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.custom_inpc_entries (
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  inpc_value NUMERIC(12, 4) NOT NULL,
  source TEXT NOT NULL DEFAULT 'MANUAL',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, year, month)
);

-- ----------------------------------------------------------------------------
-- public.fiscal_loss_carryforwards
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.fiscal_loss_carryforwards (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  loss_year INTEGER NOT NULL,
  original_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  applied_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  remaining_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  inpc_first_update_month INTEGER,
  inpc_last_applied NUMERIC(12, 4),
  notes TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, loss_year)
);

CREATE INDEX idx_fiscal_loss_carryforwards_company
  ON public.fiscal_loss_carryforwards (company_id, loss_year);

-- ----------------------------------------------------------------------------
-- public.dof_exchange_rates
-- Source: 20261217000001_dof_exchange_rates.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.dof_exchange_rates (
  fecha DATE PRIMARY KEY,
  usd_rate NUMERIC(10, 4) NOT NULL CHECK (usd_rate > 0),
  source TEXT NOT NULL DEFAULT 'DOF_BANXICO',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- public.despacho_deliverable_branding
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
--         (+ 20261124192004_ronda8_deliverable_branding_columns.sql,
--            20261130000001_ronda16_security_period_locks_and_backup.sql,
--            20261207000001_ronda29_hotfixes_rls_multimoneda.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.despacho_deliverable_branding (
  id TEXT PRIMARY KEY,
  scope_key TEXT NOT NULL,
  company_id TEXT REFERENCES public.companies(id) ON DELETE CASCADE,
  organization_id TEXT,
  firm_name TEXT NOT NULL DEFAULT '',
  auditor_name TEXT NOT NULL DEFAULT '',
  auditor_cedula TEXT NOT NULL DEFAULT '',
  preparer_name TEXT NOT NULL DEFAULT 'Auxiliar Contable',
  issuance_city TEXT NOT NULL DEFAULT 'Ciudad de México',
  logo_data_url TEXT,
  notes_text TEXT NOT NULL DEFAULT '',
  legal_rep_name TEXT NOT NULL DEFAULT '',
  legal_rep_title TEXT NOT NULL DEFAULT 'Representante Legal',
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (scope_key),
  CONSTRAINT chk_despacho_branding_scope_key CHECK (
    (
      company_id IS NOT NULL
      AND (
        scope_key = 'comp_' || company_id
        OR scope_key ~ ('^comp_' || regexp_replace(company_id, '([^a-zA-Z0-9_-])', '\\\1', 'g') || '_[0-9]{4}_P(0?[1-9]|1[0-3])$')
      )
    )
    OR (
      company_id IS NULL
      AND organization_id IS NOT NULL
      AND scope_key = 'org_' || organization_id
    )
  )
);

CREATE INDEX idx_despacho_deliverable_branding_comp
  ON public.despacho_deliverable_branding (company_id)
  WHERE company_id IS NOT NULL;
CREATE INDEX idx_despacho_deliverable_branding_org
  ON public.despacho_deliverable_branding (organization_id)
  WHERE organization_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- public.company_audit_logs
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.company_audit_logs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  actor_user_id TEXT,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_company_audit_logs_comp_created
  ON public.company_audit_logs (company_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- public.admin_audit_logs
-- Source: 20261123000001_superadmin_platform_ops.sql
--         (+ 20261123000002_superadmin_enterprise_phase5.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_admin_audit_logs_created_at
  ON public.admin_audit_logs (created_at DESC);
CREATE INDEX idx_admin_audit_logs_action_created
  ON public.admin_audit_logs (action, created_at DESC);

-- ----------------------------------------------------------------------------
-- public.platform_broadcasts
-- Source: 20261123000001_superadmin_platform_ops.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.platform_broadcasts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('info', 'warning', 'success')),
  active BOOLEAN NOT NULL DEFAULT true,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_platform_broadcasts_active_created
  ON public.platform_broadcasts (active, created_at DESC);

-- ----------------------------------------------------------------------------
-- public.platform_alerts
-- Source: 20261123000002_superadmin_enterprise_phase5.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.platform_alerts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  category TEXT NOT NULL CHECK (category IN ('fiel_expiry', 'sat_error_spike', 'quota_limit', 'system')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolved_by TEXT
);

CREATE INDEX idx_platform_alerts_status_detected
  ON public.platform_alerts (status, detected_at DESC);

-- ----------------------------------------------------------------------------
-- public.workspace_quotas
-- Source: 20261123000002_superadmin_enterprise_phase5.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.workspace_quotas (
  workspace_id TEXT PRIMARY KEY,
  user_id TEXT,
  plan_tier TEXT NOT NULL DEFAULT 'FREE' CHECK (plan_tier IN ('FREE', 'PRO', 'DESPACHO', 'ENTERPRISE')),
  max_companies INT NOT NULL DEFAULT 3,
  max_cfdis_per_month INT NOT NULL DEFAULT 500,
  max_storage_mb INT NOT NULL DEFAULT 250,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

CREATE INDEX idx_workspace_quotas_user_id
  ON public.workspace_quotas (user_id);

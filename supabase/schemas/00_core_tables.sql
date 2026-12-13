-- ============================================================================
-- LIBREPAQ PRO — DECLARATIVE SCHEMA: 00_core_tables.sql
-- Tablas principales, índices e invariantes CHECK / UNIQUE / FK vigentes.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- public.user_profiles
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
--         (+ 20261030000001_user_profiles_ads_attribution.sql,
--            20261123000002_superadmin_enterprise_phase5.sql,
--            20261225000001_user_whatsapp_onboarding.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.user_profiles (
  id TEXT PRIMARY KEY,
  email TEXT,
  full_name TEXT,
  provider TEXT DEFAULT 'email',
  is_superadmin BOOLEAN NOT NULL DEFAULT false,
  platform_role TEXT NOT NULL DEFAULT 'NONE',
  status TEXT NOT NULL DEFAULT 'ACTIVO',
  workspace_id TEXT,
  workspace_name TEXT,
  acquisition_source TEXT,
  gclid TEXT,
  utm_campaign TEXT,
  utm_term TEXT,
  whatsapp_phone TEXT,
  whatsapp_help_requested BOOLEAN NOT NULL DEFAULT false,
  whatsapp_opt_in_sat_alerts BOOLEAN NOT NULL DEFAULT false,
  whatsapp_captured_at TIMESTAMPTZ,
  whatsapp_prompt_dismissed_at TIMESTAMPTZ,
  onboarding_followup_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now(),
  last_sign_in_at TIMESTAMPTZ,
  CONSTRAINT chk_user_profiles_platform_role
    CHECK (platform_role IN ('SUPERADMIN', 'SUPPORT_READONLY', 'BILLING_OPS', 'NONE')),
  CONSTRAINT chk_user_profiles_whatsapp_phone_digits
    CHECK (whatsapp_phone IS NULL OR whatsapp_phone ~ '^[0-9]{10,15}$')
);

CREATE INDEX idx_user_profiles_created_at_desc
  ON public.user_profiles (created_at DESC);

CREATE INDEX idx_user_profiles_whatsapp_captured
  ON public.user_profiles (created_at DESC)
  WHERE whatsapp_phone IS NOT NULL;

CREATE INDEX idx_user_profiles_onboarding_followup_due
  ON public.user_profiles (created_at ASC)
  WHERE onboarding_followup_sent_at IS NULL AND email IS NOT NULL;

-- ----------------------------------------------------------------------------
-- public.organizations
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'Despacho Contable',
  owner_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

-- ----------------------------------------------------------------------------
-- public.workspace_members
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
--         (+ 20261127000001_ronda9_security_rbac_and_backup_hardening.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.workspace_members (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('SOCIO', 'CONTADOR', 'AUXILIAR', 'CLIENTE_LECTURA')),
  status TEXT NOT NULL DEFAULT 'INVITADO' CHECK (status IN ('ACTIVO', 'INVITADO', 'REVOCADO')),
  access_scope TEXT NOT NULL DEFAULT 'ALL_COMPANIES',
  invited_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_workspace_members_access_scope
    CHECK (access_scope IN ('ALL_COMPANIES', 'RESTRICTED'))
);

CREATE UNIQUE INDEX uq_workspace_members_ws_email
  ON public.workspace_members (workspace_id, lower(email));
CREATE INDEX idx_workspace_members_user_id
  ON public.workspace_members (user_id);
CREATE INDEX idx_workspace_members_email_lower
  ON public.workspace_members (lower(email));

-- ----------------------------------------------------------------------------
-- public.companies
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261025000001_multi_tenant_user_permissions.sql,
--            20261123000002_superadmin_enterprise_phase5.sql,
--            20261125000008_ronda5_sat_resico_and_integrity.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  rfc TEXT NOT NULL,
  regimen_fiscal TEXT NOT NULL,
  codigo_postal TEXT NOT NULL,
  mask_format TEXT NOT NULL DEFAULT 'XXX-XX-XXX',
  current_year INTEGER NOT NULL DEFAULT 2026,
  current_period INTEGER NOT NULL DEFAULT 10,
  user_id TEXT,
  organization_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_companies_user_rfc UNIQUE NULLS NOT DISTINCT (user_id, rfc)
);

CREATE INDEX idx_companies_user_id
  ON public.companies (user_id);
CREATE INDEX idx_companies_created_at_desc
  ON public.companies (created_at DESC);
CREATE INDEX idx_companies_organization_id
  ON public.companies (organization_id)
  WHERE organization_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- public.company_member_access
-- Source: 20261124000002_ola2_despacho_rbac_audit.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.company_member_access (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES public.workspace_members(id) ON DELETE CASCADE,
  user_id TEXT,
  role_override TEXT CHECK (role_override IN ('SOCIO', 'CONTADOR', 'AUXILIAR', 'CLIENTE_LECTURA')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_company_member_access_comp_member
  ON public.company_member_access (company_id, member_id);
CREATE INDEX idx_company_member_access_member
  ON public.company_member_access (member_id);
CREATE INDEX idx_company_member_access_user
  ON public.company_member_access (user_id);

-- ----------------------------------------------------------------------------
-- public.accounts
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql,
--            20261219000001_money_audit_r5_rls_and_checks.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.accounts (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_code TEXT,
  type TEXT NOT NULL,
  nature TEXT NOT NULL,
  level INTEGER NOT NULL,
  is_affectable BOOLEAN NOT NULL DEFAULT TRUE,
  sat_group_code TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'MXN',
  initial_balance NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  CONSTRAINT uq_accounts_company_code UNIQUE (company_id, code),
  CONSTRAINT chk_accounts_type
    CHECK (type IN ('ACTIVO', 'PASIVO', 'CAPITAL', 'INGRESOS', 'COSTOS', 'GASTOS', 'ORDEN')),
  CONSTRAINT chk_accounts_initial_balance_non_negative_asset_liab
    CHECK (initial_balance >= 0 OR type IN ('CAPITAL', 'INGRESOS', 'COSTOS', 'GASTOS')) NOT VALID
);

CREATE INDEX idx_accounts_company_code
  ON public.accounts (company_id, code);
CREATE INDEX idx_accounts_parent
  ON public.accounts (company_id, parent_code);

-- ----------------------------------------------------------------------------
-- public.business_segments
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.business_segments (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  parent_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, code)
);

CREATE INDEX idx_business_segments_company
  ON public.business_segments (company_id, code);

-- ----------------------------------------------------------------------------
-- public.polizas
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261112000001_fix_fiel_grant_and_rls_cleanup.sql,
--            20261201000001_ronda18_security_integrity_and_rpcs.sql,
--            20261212000001_sprint3_poliza_approval_workflow.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.polizas (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  folio INTEGER NOT NULL,
  fecha TIMESTAMPTZ NOT NULL,
  ejercicio INTEGER NOT NULL,
  periodo INTEGER NOT NULL,
  concepto TEXT NOT NULL,
  cfdi_uuid TEXT,
  origin TEXT NOT NULL DEFAULT 'MANUAL',
  reversed_poliza_id TEXT NULL,
  system_job_key TEXT NULL,
  review_status TEXT NOT NULL DEFAULT 'APROBADA',
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_polizas_company_folio UNIQUE (company_id, tipo, ejercicio, periodo, folio),
  CONSTRAINT polizas_review_status_check CHECK (review_status IN ('BORRADOR', 'REVISADA', 'APROBADA'))
);

CREATE INDEX idx_polizas_company_period
  ON public.polizas (company_id, ejercicio, periodo);
CREATE INDEX idx_polizas_cfdi_uuid
  ON public.polizas (cfdi_uuid);
CREATE UNIQUE INDEX uq_polizas_auto_company_cfdi
  ON public.polizas (company_id, upper(cfdi_uuid))
  WHERE origin = 'ADD_AUTO'
    AND cfdi_uuid IS NOT NULL
    AND trim(cfdi_uuid) <> ''
    AND reversed_poliza_id IS NULL;
CREATE UNIQUE INDEX uq_polizas_reversed_poliza
  ON public.polizas (company_id, reversed_poliza_id)
  WHERE reversed_poliza_id IS NOT NULL;
CREATE UNIQUE INDEX uq_polizas_system_job
  ON public.polizas (company_id, system_job_key)
  WHERE system_job_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- public.poliza_movements
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261124000007_ronda4_pyme_parity_and_integrity.sql,
--            20261128000001_ronda11_sat_parity_and_contpaqi.sql,
--            20261201000001_ronda18_security_integrity_and_rpcs.sql,
--            20261207000001_ronda29_hotfixes_rls_multimoneda.sql,
--            20261226000001_pr7_review_parity_fixes.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.poliza_movements (
  id TEXT PRIMARY KEY,
  poliza_id TEXT NOT NULL REFERENCES public.polizas(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  account_code TEXT NOT NULL,
  account_name TEXT NOT NULL,
  referencia TEXT NOT NULL DEFAULT '',
  concepto TEXT NOT NULL DEFAULT '',
  cargo NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  abono NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  cfdi_uuid TEXT,
  payment_method_sat TEXT,
  bank_code_ori TEXT,
  account_ori TEXT,
  bank_code_dest TEXT,
  account_dest TEXT,
  beneficiary_name TEXT,
  beneficiary_rfc TEXT,
  cheque_num TEXT,
  business_segment_id TEXT,
  cargo_me NUMERIC(18, 2),
  abono_me NUMERIC(18, 2),
  tipo_cambio NUMERIC(12, 6),
  line_position INTEGER,
  CONSTRAINT chk_poliza_movements_nonneg_xor
    CHECK (cargo >= 0 AND abono >= 0 AND NOT (cargo > 0 AND abono > 0)) NOT VALID
);

CREATE INDEX idx_movements_poliza
  ON public.poliza_movements (poliza_id);
CREATE INDEX idx_movements_account
  ON public.poliza_movements (account_id);
CREATE INDEX idx_poliza_movements_cfdi_uuid
  ON public.poliza_movements (cfdi_uuid)
  WHERE cfdi_uuid IS NOT NULL;
CREATE INDEX idx_poliza_movements_segment
  ON public.poliza_movements (business_segment_id)
  WHERE business_segment_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- public.poliza_cfdis
-- Source: 20261124000007_ronda4_pyme_parity_and_integrity.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.poliza_cfdis (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  poliza_id TEXT NOT NULL REFERENCES public.polizas(id) ON DELETE CASCADE,
  cfdi_uuid TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_poliza_cfdis_pair
  ON public.poliza_cfdis (poliza_id, cfdi_uuid);
CREATE INDEX idx_poliza_cfdis_company_uuid
  ON public.poliza_cfdis (company_id, cfdi_uuid);

-- ----------------------------------------------------------------------------
-- public.poliza_pedimentos
-- Source: 20261223000001_ola1_rpc_security_and_schema_baseline.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.poliza_pedimentos (
  id TEXT PRIMARY KEY,
  poliza_id TEXT NOT NULL REFERENCES public.polizas(id) ON DELETE CASCADE,
  num_pedimento TEXT NOT NULL DEFAULT '',
  aduana TEXT NOT NULL DEFAULT '',
  patente TEXT NOT NULL DEFAULT '',
  ejercicio INTEGER,
  fecha_pedimento TEXT,
  rfc_agente_aduanal TEXT,
  valor_aduanal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  igi NUMERIC(14, 2) NOT NULL DEFAULT 0,
  dta NUMERIC(14, 2) NOT NULL DEFAULT 0,
  iva_importacion NUMERIC(14, 2) NOT NULL DEFAULT 0,
  moneda TEXT DEFAULT 'MXN',
  tipo_cambio NUMERIC(14, 6) DEFAULT 1,
  pais_origen TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX idx_poliza_pedimentos_poliza_id
  ON public.poliza_pedimentos (poliza_id);

-- ----------------------------------------------------------------------------
-- public.poliza_templates
-- Source: 20261128000001_ronda11_sat_parity_and_contpaqi.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.poliza_templates (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'DIARIO' CHECK (tipo IN ('INGRESO', 'EGRESO', 'DIARIO')),
  concepto_default TEXT NOT NULL DEFAULT '',
  movements_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_poliza_templates_company
  ON public.poliza_templates (company_id, name);

-- ----------------------------------------------------------------------------
-- public.accounting_rules
-- Source: 20261124000003_ola2_accounting_rules.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.accounting_rules (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  match_rfc TEXT,
  match_clave_prod_serv TEXT,
  match_uso_cfdi TEXT,
  direction TEXT NOT NULL DEFAULT 'RECIBIDO' CHECK (direction IN ('EMITIDO', 'RECIBIDO')),
  operation_account_code TEXT NOT NULL,
  counter_account_code TEXT,
  deductible_pct NUMERIC NOT NULL DEFAULT 100 CHECK (deductible_pct >= 0 AND deductible_pct <= 100),
  priority INTEGER NOT NULL DEFAULT 10,
  auto_learned BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_accounting_rules_company_id
  ON public.accounting_rules (company_id);
CREATE INDEX idx_accounting_rules_company_priority
  ON public.accounting_rules (company_id, priority DESC);

-- ----------------------------------------------------------------------------
-- public.third_parties
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261124000001_ola1_fiscal_multitasa_efos.sql,
--            20261126000001_ronda7_security_rls_and_fiscal_integrity.sql,
--            20261128000001_ronda11_sat_parity_and_contpaqi.sql,
--            20261205000001_ronda27_critical_integrity_and_security.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.third_parties (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  rfc TEXT NOT NULL,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL DEFAULT 'PROVEEDOR',
  cuenta_operacion_code TEXT NOT NULL,
  cuenta_contrapartida_code TEXT NOT NULL,
  tipo_tercero_diot TEXT NOT NULL DEFAULT '04',
  tipo_operacion_diot TEXT NOT NULL DEFAULT '85',
  tasa_iva_default INTEGER NOT NULL DEFAULT 16,
  deductible_pct INTEGER NOT NULL DEFAULT 100,
  estatus_69b TEXT NOT NULL DEFAULT 'LIMPIO',
  id_fiscal TEXT,
  pais TEXT,
  jurisdiccion_fiscal TEXT,
  region_fronteriza TEXT NOT NULL DEFAULT 'NORTE',
  art5_iva_classification TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_third_parties_tipo_operacion_diot
    CHECK (tipo_operacion_diot IN ('02', '03', '06', '07', '08', '85', '87')),
  CONSTRAINT chk_third_parties_region_fronteriza
    CHECK (region_fronteriza IN ('NORTE', 'SUR'))
);

CREATE UNIQUE INDEX uq_third_parties_company_rfc_non_foreign
  ON public.third_parties (company_id, rfc)
  WHERE tipo_tercero_diot <> '05';
CREATE UNIQUE INDEX uq_third_parties_company_rfc_foreign
  ON public.third_parties (company_id, rfc, COALESCE(id_fiscal, ''), nombre)
  WHERE tipo_tercero_diot = '05';

-- ----------------------------------------------------------------------------
-- public.bank_statement_lines
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261218000001_money_audit_r2_rbac_and_checks.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.bank_statement_lines (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  fecha TIMESTAMPTZ NOT NULL,
  ejercicio INTEGER NOT NULL,
  periodo INTEGER NOT NULL,
  referencia TEXT NOT NULL DEFAULT '',
  descripcion TEXT NOT NULL,
  cargo_banco NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  abono_banco NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  matched_movement_id TEXT,
  CONSTRAINT bank_statement_lines_amounts_chk
    CHECK (
      cargo_banco >= 0
      AND abono_banco >= 0
      AND NOT (cargo_banco = 0 AND abono_banco = 0)
      AND NOT (cargo_banco > 0 AND abono_banco > 0)
    ) NOT VALID
);

-- ----------------------------------------------------------------------------
-- public.bank_statement_matches
-- Source: 20261124000004_ola2_bank_n1_matches.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.bank_statement_matches (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  bank_line_id TEXT NOT NULL REFERENCES public.bank_statement_lines(id) ON DELETE CASCADE,
  movement_id TEXT NOT NULL,
  poliza_id TEXT NOT NULL,
  matched_amount NUMERIC NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX idx_bank_statement_matches_pair
  ON public.bank_statement_matches (bank_line_id, movement_id);
CREATE INDEX idx_bank_statement_matches_company
  ON public.bank_statement_matches (company_id, bank_line_id);

-- ----------------------------------------------------------------------------
-- public.bank_reconciliation_closures
-- Source: 20261126000001_ronda7_security_rls_and_fiscal_integrity.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.bank_reconciliation_closures (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  ejercicio INTEGER NOT NULL,
  periodo INTEGER NOT NULL,
  saldo_banco_cierre NUMERIC(14, 2) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT now(),
  UNIQUE (company_id, account_id, ejercicio, periodo)
);

CREATE INDEX idx_bank_reconciliation_closures_comp
  ON public.bank_reconciliation_closures (company_id, ejercicio, periodo);

-- ----------------------------------------------------------------------------
-- public.fixed_assets
-- Source: 20261022000000_init_librepaq.sql
--         (+ 20261128000001_ronda11_sat_parity_and_contpaqi.sql,
--            20261218000001_money_audit_r2_rbac_and_checks.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.fixed_assets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  codigo TEXT NOT NULL,
  nombre TEXT NOT NULL,
  categoria TEXT NOT NULL,
  fecha_adquisicion DATE NOT NULL,
  cfdi_uuid TEXT,
  monto_original_inversion NUMERIC(14, 2) NOT NULL,
  tasa_anual_pct NUMERIC(6, 2) NOT NULL,
  meses_depreciados_previos INTEGER NOT NULL DEFAULT 0,
  inpc_adquisicion NUMERIC(8, 4) NOT NULL DEFAULT 132.5400,
  inpc_medio_periodo NUMERIC(8, 4) NOT NULL DEFAULT 136.8200,
  cuenta_activo_code TEXT NOT NULL DEFAULT '156-01-001',
  cuenta_dep_acum_code TEXT NOT NULL DEFAULT '171-01-001',
  cuenta_gasto_dep_code TEXT NOT NULL DEFAULT '601-01-006',
  estatus TEXT NOT NULL DEFAULT 'ACTIVO',
  fecha_baja DATE,
  precio_venta NUMERIC(14, 2),
  baja_poliza_id TEXT,
  vehicle_cap_type TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fixed_assets_inpc_positive_chk
    CHECK (inpc_adquisicion > 0 AND inpc_medio_periodo > 0) NOT VALID
);

-- ----------------------------------------------------------------------------
-- public.fixed_asset_depreciation_entries
-- Source: 20261206000001_ronda28_integrity_usd_and_assets.sql
--         (+ 20261207000001_ronda29_hotfixes_rls_multimoneda.sql)
-- ----------------------------------------------------------------------------
CREATE TABLE public.fixed_asset_depreciation_entries (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL,
  asset_id TEXT NOT NULL REFERENCES public.fixed_assets(id) ON DELETE CASCADE,
  ejercicio INTEGER NOT NULL,
  periodo INTEGER NOT NULL,
  dep_contable NUMERIC(18, 2) NOT NULL DEFAULT 0,
  dep_fiscal_actualizada NUMERIC(18, 2) NOT NULL DEFAULT 0,
  factor_inpc NUMERIC(12, 6) NOT NULL DEFAULT 1,
  poliza_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (asset_id, ejercicio, periodo),
  CONSTRAINT fk_fixed_asset_depreciation_entries_company
    FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE
);

CREATE INDEX idx_fixed_asset_depreciation_entries_company_period
  ON public.fixed_asset_depreciation_entries (company_id, ejercicio, periodo);
CREATE INDEX idx_fixed_asset_depreciation_entries_company_poliza
  ON public.fixed_asset_depreciation_entries (company_id, poliza_id);

-- ----------------------------------------------------------------------------
-- public.period_locks
-- Source: 20261022000000_init_librepaq.sql
-- ----------------------------------------------------------------------------
CREATE TABLE public.period_locks (
  company_id TEXT NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  ejercicio INTEGER NOT NULL,
  periodo INTEGER NOT NULL,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at TIMESTAMPTZ,
  notes TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (company_id, ejercicio, periodo)
);

export const CORE_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS companies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    rfc TEXT NOT NULL,
    regimen_fiscal TEXT NOT NULL,
    codigo_postal TEXT NOT NULL,
    mask_format TEXT NOT NULL DEFAULT 'XXX-XX-XXX',
    current_year INTEGER NOT NULL DEFAULT 2026,
    current_period INTEGER NOT NULL DEFAULT 10,
    created_at TEXT NOT NULL,
    user_id TEXT
  );

  CREATE TABLE IF NOT EXISTS local_bank_choice (
    company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    parent_code TEXT,
    type TEXT NOT NULL,
    nature TEXT NOT NULL,
    level INTEGER NOT NULL,
    is_affectable INTEGER NOT NULL DEFAULT 1,
    sat_group_code TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'MXN',
    initial_balance REAL NOT NULL DEFAULT 0,
    UNIQUE(company_id, code)
  );

  CREATE TABLE IF NOT EXISTS cfdi_documents (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    uuid TEXT NOT NULL,
    fecha TEXT NOT NULL,
    fecha_pago TEXT,
    tipo_comprobante TEXT NOT NULL,
    direction TEXT NOT NULL,
    serie TEXT NOT NULL,
    folio TEXT NOT NULL,
    emisor_rfc TEXT NOT NULL,
    emisor_nombre TEXT NOT NULL,
    receptor_rfc TEXT NOT NULL,
    receptor_nombre TEXT NOT NULL,
    concepto_principal TEXT NOT NULL,
    clave_prod_serv TEXT NOT NULL,
    moneda TEXT NOT NULL DEFAULT 'MXN',
    tipo_cambio REAL NOT NULL DEFAULT 1,
    subtotal REAL NOT NULL,
    descuento REAL NOT NULL DEFAULT 0,
    iva_trasladado REAL NOT NULL DEFAULT 0,
    isr_retenido REAL NOT NULL DEFAULT 0,
    iva_retenido REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL,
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
    is_foreign_no_cfdi INTEGER NOT NULL DEFAULT 0,
    tax_breakdown TEXT,
    related_docs TEXT,
    art5_iva_classification TEXT,
    xml_raw TEXT NOT NULL,
    UNIQUE(company_id, uuid)
  );

  CREATE TABLE IF NOT EXISTS polizas (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL,
    folio INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    ejercicio INTEGER NOT NULL,
    periodo INTEGER NOT NULL,
    concepto TEXT NOT NULL,
    cfdi_uuid TEXT,
    origin TEXT NOT NULL DEFAULT 'MANUAL',
    reversed_poliza_id TEXT,
    system_job_key TEXT,
    review_status TEXT NOT NULL DEFAULT 'APROBADA',
    reviewed_by TEXT,
    reviewed_at TEXT,
    approved_by TEXT,
    approved_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(company_id, tipo, ejercicio, periodo, folio)
  );

  CREATE TABLE IF NOT EXISTS poliza_movements (
    id TEXT PRIMARY KEY,
    poliza_id TEXT NOT NULL REFERENCES polizas(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    account_code TEXT NOT NULL,
    account_name TEXT NOT NULL,
    referencia TEXT NOT NULL DEFAULT '',
    concepto TEXT NOT NULL DEFAULT '',
    cargo REAL NOT NULL DEFAULT 0,
    abono REAL NOT NULL DEFAULT 0,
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
    line_position INTEGER,
    cargo_me REAL,
    abono_me REAL,
    tipo_cambio REAL
  );

  CREATE TABLE IF NOT EXISTS bank_statement_lines (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    fecha TEXT NOT NULL,
    ejercicio INTEGER NOT NULL,
    periodo INTEGER NOT NULL,
    referencia TEXT NOT NULL,
    descripcion TEXT NOT NULL,
    cargo_banco REAL NOT NULL DEFAULT 0,
    abono_banco REAL NOT NULL DEFAULT 0,
    matched_movement_id TEXT
  );

  CREATE TABLE IF NOT EXISTS fiel_credentials (
    company_id TEXT PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
    rfc_titular TEXT NOT NULL,
    nombre_titular TEXT NOT NULL,
    numero_serie TEXT NOT NULL,
    valid_from TEXT NOT NULL,
    valid_to TEXT NOT NULL,
    sha1_fingerprint TEXT NOT NULL,
    cer_base64 TEXT NOT NULL,
    key_base64 TEXT NOT NULL,
    private_key_pem TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sat_download_requests (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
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
    created_at TEXT NOT NULL
  );
`;

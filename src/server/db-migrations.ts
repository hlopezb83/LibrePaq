export interface SqliteDdlTarget {
  exec: (sql: string) => void;
  query?: (sql: string) => { all: () => unknown[] };
}

export function addMissingColumnsIfTableExists(
  database: SqliteDdlTarget,
  table: string,
  defs: ReadonlyArray<readonly [string, string]>
): void {
  if (!database.query) return;
  const cols = database.query(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (cols.length === 0) return;
  const existing = new Set(cols.map((c) => c.name));
  for (const [col, definition] of defs) {
    if (!existing.has(col)) {
      database.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition};`);
    }
  }
}

export function ensureOptionalColumnMigrations(database: SqliteDdlTarget): void {
  if (!database.query) return;

  const taxParamCols = database.query('PRAGMA table_info(tax_parameters)').all() as Array<{ name: string }>;
  if (taxParamCols.length > 0 && !taxParamCols.some((c) => c.name === 'periodo')) {
    database.exec(`
      CREATE TABLE IF NOT EXISTS tax_parameters_v2 (
        company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        ejercicio INTEGER NOT NULL,
        periodo INTEGER NOT NULL DEFAULT 0,
        coeficiente_utilidad REAL NOT NULL DEFAULT 0,
        perdidas_fiscales_pendientes REAL NOT NULL DEFAULT 0,
        pagos_provisionales_anteriores REAL NOT NULL DEFAULT 0,
        saldo_favor_iva_anterior REAL NOT NULL DEFAULT 0,
        tipo_cambio_dof_cierre REAL NOT NULL DEFAULT 0,
        PRIMARY KEY (company_id, ejercicio, periodo)
      );
      INSERT INTO tax_parameters_v2 (
        company_id, ejercicio, periodo, coeficiente_utilidad,
        perdidas_fiscales_pendientes, pagos_provisionales_anteriores,
        saldo_favor_iva_anterior, tipo_cambio_dof_cierre
      )
      SELECT
        company_id, ejercicio, 0, coeficiente_utilidad,
        perdidas_fiscales_pendientes, pagos_provisionales_anteriores,
        saldo_favor_iva_anterior, tipo_cambio_dof_cierre
      FROM tax_parameters;
      DROP TABLE tax_parameters;
      ALTER TABLE tax_parameters_v2 RENAME TO tax_parameters;
    `);
  }

  addMissingColumnsIfTableExists(database, 'companies', [['user_id', 'TEXT']]);
  addMissingColumnsIfTableExists(database, 'tax_parameters', [
    ['ptu_pagada_ejercicio', 'REAL NOT NULL DEFAULT 0'],
    ['iva_retenido_enterado_mes_anterior', 'REAL NOT NULL DEFAULT 0'],
    ['override_iva_retenido_enterado', 'INTEGER NOT NULL DEFAULT 0'],
    ['override_perdidas_fiscales', 'INTEGER NOT NULL DEFAULT 0'],
    ['override_pagos_anteriores', 'INTEGER NOT NULL DEFAULT 0'],
    ['override_saldo_favor_iva', 'INTEGER NOT NULL DEFAULT 0']
  ]);

  database.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_fixed_asset_dep_entries_company_period
      ON fixed_asset_depreciation_entries(company_id, ejercicio, periodo);
  `);

  addMissingColumnsIfTableExists(database, 'third_parties', [
    ['id_fiscal', 'TEXT'],
    ['pais', 'TEXT'],
    ['jurisdiccion_fiscal', 'TEXT'],
    ['art5_iva_classification', 'TEXT']
  ]);
  addMissingColumnsIfTableExists(database, 'admin_user_overrides', [['platform_role', 'TEXT']]);
  addMissingColumnsIfTableExists(database, 'cfdi_documents', [
    ['uuid_relacionado', 'TEXT'],
    ['tax_breakdown', 'TEXT'],
    ['related_docs', 'TEXT'],
    ['fecha_pago', 'TEXT'],
    ['art5_iva_classification', 'TEXT'],
    ['exportacion', 'TEXT'],
    ['informacion_global', 'TEXT'],
    ['carta_porte', 'TEXT'],
    ['tipo_cambio_invalido', 'INTEGER DEFAULT 0'],
    ['created_at', 'TEXT']
  ]);

  const polizaCols = database.query('PRAGMA table_info(polizas)').all() as Array<{ name: string }>;
  if (polizaCols.length > 0) {
    addMissingColumnsIfTableExists(database, 'polizas', [
      ['reversed_poliza_id', 'TEXT'],
      ['system_job_key', 'TEXT'],
      ['review_status', "TEXT NOT NULL DEFAULT 'APROBADA'"],
      ['reviewed_by', 'TEXT'],
      ['reviewed_at', 'TEXT'],
      ['approved_by', 'TEXT'],
      ['approved_at', 'TEXT']
    ]);
    database.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_reversed_poliza
        ON polizas(company_id, reversed_poliza_id)
        WHERE reversed_poliza_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_system_job
        ON polizas(company_id, system_job_key)
        WHERE system_job_key IS NOT NULL;
    `);
    try {
      database.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS uq_polizas_auto_company_cfdi
          ON polizas(company_id, UPPER(cfdi_uuid))
          WHERE origin = 'ADD_AUTO' AND cfdi_uuid IS NOT NULL AND TRIM(cfdi_uuid) <> '' AND reversed_poliza_id IS NULL;
      `);
    } catch {
      // Preserva apertura en bases heredadas con duplicados históricos previos a Ronda 18
    }
  }

  addMissingColumnsIfTableExists(database, 'poliza_movements', [
    ['line_position', 'INTEGER'],
    ['cargo_me', 'REAL'],
    ['abono_me', 'REAL'],
    ['tipo_cambio', 'REAL']
  ]);

  const accountTables = database
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'accounts'")
    .all() as Array<{ name: string }>;
  if (accountTables.length > 0) {
    database.exec("UPDATE accounts SET sat_group_code = '213.07' WHERE sat_group_code = '213.09';");
  }

  const profileTables = database
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_profiles'")
    .all() as Array<{ name: string }>;
  if (profileTables.length === 0) return;

  const profileCols = database.query('PRAGMA table_info(user_profiles)').all() as Array<{ name: string }>;
  if (!profileCols.some((c) => c.name === 'platform_role')) {
    database.exec("ALTER TABLE user_profiles ADD COLUMN platform_role TEXT NOT NULL DEFAULT 'NONE';");
  }

  const hasSuperFlag = profileCols.some((c) => c.name === 'is_superadmin');
  const hasEmail = profileCols.some((c) => c.name === 'email');
  if (hasSuperFlag && hasEmail) {
    database.exec(
      "UPDATE user_profiles SET platform_role = 'SUPERADMIN' WHERE is_superadmin = 1 OR lower(email) = 'hlopezb@gmail.com';"
    );
  } else if (hasSuperFlag) {
    database.exec("UPDATE user_profiles SET platform_role = 'SUPERADMIN' WHERE is_superadmin = 1;");
  } else if (hasEmail) {
    database.exec("UPDATE user_profiles SET platform_role = 'SUPERADMIN' WHERE lower(email) = 'hlopezb@gmail.com';");
  }
}

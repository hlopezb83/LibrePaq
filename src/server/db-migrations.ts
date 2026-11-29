export interface SqliteDdlTarget {
  exec: (sql: string) => void;
  query?: (sql: string) => { all: () => unknown[] };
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

  const taxColsAfter = database.query('PRAGMA table_info(tax_parameters)').all() as Array<{ name: string }>;
  if (taxColsAfter.length > 0) {
    if (!taxColsAfter.some((c) => c.name === 'ptu_pagada_ejercicio')) {
      database.exec('ALTER TABLE tax_parameters ADD COLUMN ptu_pagada_ejercicio REAL NOT NULL DEFAULT 0;');
    }
    if (!taxColsAfter.some((c) => c.name === 'iva_retenido_enterado_mes_anterior')) {
      database.exec('ALTER TABLE tax_parameters ADD COLUMN iva_retenido_enterado_mes_anterior REAL NOT NULL DEFAULT 0;');
    }
    if (!taxColsAfter.some((c) => c.name === 'override_iva_retenido_enterado')) {
      database.exec('ALTER TABLE tax_parameters ADD COLUMN override_iva_retenido_enterado INTEGER NOT NULL DEFAULT 0;');
    }
    if (!taxColsAfter.some((c) => c.name === 'override_perdidas_fiscales')) {
      database.exec('ALTER TABLE tax_parameters ADD COLUMN override_perdidas_fiscales INTEGER NOT NULL DEFAULT 0;');
    }
  }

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

  const tpCols = database.query('PRAGMA table_info(third_parties)').all() as Array<{ name: string }>;
  if (tpCols.length > 0) {
    if (!tpCols.some((c) => c.name === 'id_fiscal')) {
      database.exec('ALTER TABLE third_parties ADD COLUMN id_fiscal TEXT;');
    }
    if (!tpCols.some((c) => c.name === 'pais')) {
      database.exec('ALTER TABLE third_parties ADD COLUMN pais TEXT;');
    }
    if (!tpCols.some((c) => c.name === 'jurisdiccion_fiscal')) {
      database.exec('ALTER TABLE third_parties ADD COLUMN jurisdiccion_fiscal TEXT;');
    }
    if (!tpCols.some((c) => c.name === 'art5_iva_classification')) {
      database.exec('ALTER TABLE third_parties ADD COLUMN art5_iva_classification TEXT;');
    }
  }

  const overrideCols = database.query('PRAGMA table_info(admin_user_overrides)').all() as Array<{ name: string }>;
  if (overrideCols.length > 0 && !overrideCols.some((c) => c.name === 'platform_role')) {
    database.exec('ALTER TABLE admin_user_overrides ADD COLUMN platform_role TEXT;');
  }

  const cfdiCols = database.query('PRAGMA table_info(cfdi_documents)').all() as Array<{ name: string }>;
  if (cfdiCols.length > 0) {
    if (!cfdiCols.some((c) => c.name === 'fecha_pago')) {
      database.exec('ALTER TABLE cfdi_documents ADD COLUMN fecha_pago TEXT;');
    }
    if (!cfdiCols.some((c) => c.name === 'art5_iva_classification')) {
      database.exec('ALTER TABLE cfdi_documents ADD COLUMN art5_iva_classification TEXT;');
    }
  }

  const polizaCols = database.query('PRAGMA table_info(polizas)').all() as Array<{ name: string }>;
  if (polizaCols.length > 0) {
    if (!polizaCols.some((c) => c.name === 'reversed_poliza_id')) {
      database.exec('ALTER TABLE polizas ADD COLUMN reversed_poliza_id TEXT;');
    }
    if (!polizaCols.some((c) => c.name === 'system_job_key')) {
      database.exec('ALTER TABLE polizas ADD COLUMN system_job_key TEXT;');
    }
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

  const movCols = database.query('PRAGMA table_info(poliza_movements)').all() as Array<{ name: string }>;
  if (movCols.length > 0) {
    if (!movCols.some((c) => c.name === 'cargo_me')) {
      database.exec('ALTER TABLE poliza_movements ADD COLUMN cargo_me REAL;');
    }
    if (!movCols.some((c) => c.name === 'abono_me')) {
      database.exec('ALTER TABLE poliza_movements ADD COLUMN abono_me REAL;');
    }
    if (!movCols.some((c) => c.name === 'tipo_cambio')) {
      database.exec('ALTER TABLE poliza_movements ADD COLUMN tipo_cambio REAL;');
    }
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

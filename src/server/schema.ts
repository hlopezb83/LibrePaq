import { db } from './connection';
import { ensureBaseTables } from './db-ddl';
import { ensureProductionUpgradesOnDb, seedInitialDataOnDb } from './seed-data';
import type { Company } from '../shared/types';
import { getCompanies } from './repositories/companies.repo';
import { syncThirdPartiesFromCfdis } from './repositories/third-parties.repo';

export const DEMO_FIXTURE_COMPANY_IDS: ReadonlySet<string> = new Set([
  'comp_tnn_01',
  'comp_gac_02',
  'comp_cve_03',
  'comp_holding_master',
  'comp_cib_02'
]);

let databaseInitialized = false;

/** Explicit fixture seeder for demo companies (never called automatically on user/test companies). */
export function seedDemoExtendedFiscalFixturesForCompany(company: Company): void {
  const assetCount = db
    .query('SELECT COUNT(*) as c FROM fixed_assets WHERE company_id = ?')
    .get(company.id) as { c: number } | null;

  if (!assetCount || assetCount.c === 0) {
    const now = new Date().toISOString();
    const insertAsset = db.prepare(`
      INSERT INTO fixed_assets (
        id, company_id, codigo, nombre, categoria, fecha_adquisicion, cfdi_uuid,
        monto_original_inversion, tasa_anual_pct, meses_depreciados_previos,
        inpc_adquisicion, inpc_medio_periodo, cuenta_activo_code, cuenta_dep_acum_code,
        cuenta_gasto_dep_code, estatus, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '156-01-001', '171-01-001', '601-01-006', 'ACTIVO', ?)
    `);

    insertAsset.run(
      `fa_${company.id}_01`,
      company.id,
      'AF-COMP-001',
      'Racks de Servidores Dell PowerEdge R760 y Switches Fibra',
      'COMPUTO_30',
      '2026-01-15',
      'D901B3C4-88A1-4F22-9E12-778899A0B1C2',
      280000,
      30,
      9,
      132.15,
      136.82,
      now
    );

    insertAsset.run(
      `fa_${company.id}_02`,
      company.id,
      'AF-COMP-002',
      'Estaciones de Trabajo MacBook Pro M3 Max (Ingeniería)',
      'COMPUTO_30',
      '2026-03-10',
      null,
      100000,
      30,
      7,
      133.42,
      136.82,
      now
    );
  }

  db.prepare(`
    INSERT OR IGNORE INTO tax_parameters (
      company_id, ejercicio, coeficiente_utilidad, perdidas_fiscales_pendientes,
      pagos_provisionales_anteriores, saldo_favor_iva_anterior, tipo_cambio_dof_cierre
    ) VALUES (?, ?, 0.1845, 45000, 74200, 0, 19.865)
  `).run(company.id, company.currentYear);
}

export function ensureExtendedFiscalSeedsForCompany(company: Company): void {
  syncThirdPartiesFromCfdis(company.id);

  if (!DEMO_FIXTURE_COMPANY_IDS.has(company.id)) {
    return;
  }

  seedDemoExtendedFiscalFixturesForCompany(company);
}

export function initDatabase(): void {
  ensureBaseTables(db);
  db.exec(
    "UPDATE companies SET user_id = 'demo' WHERE user_id IS NULL AND id IN ('comp_tnn_01', 'comp_gac_02', 'comp_cve_03', 'comp_holding_master', 'comp_cib_02');"
  );

  const countRow = db.query('SELECT COUNT(*) as count FROM companies').get() as {
    count: number;
  } | null;
  if (!countRow || countRow.count === 0) {
    seedInitialDataOnDb(db);
  }

  const companies = getCompanies();
  const demoCompanyIds = companies.filter((c) => DEMO_FIXTURE_COMPANY_IDS.has(c.id)).map((c) => c.id);
  ensureProductionUpgradesOnDb(db, demoCompanyIds);

  for (const comp of companies) {
    ensureExtendedFiscalSeedsForCompany(comp);
  }
  databaseInitialized = true;
}

/** Idempotent initialization guard for server request entrypoints. */
export function ensureDatabaseInitialized(): void {
  if (databaseInitialized) return;
  initDatabase();
}

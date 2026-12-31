import type { Database } from 'bun:sqlite';
import { seedAccountsForCompanyOnDb } from './seeds/accounts-seeder';
import { INITIAL_CFDIS_SEED, seedCfdisOnDb } from './seeds/initial-cfdis.seed';
import { seedInitialPolizasOnDb } from './seeds/initial-polizas.seed';

export { seedAccountsForCompanyOnDb } from './seeds/accounts-seeder';
export { ensureProductionUpgradesOnDb } from './seeds/production-upgrades.seed';

export function seedInitialDataOnDb(db: Database): void {
  const now = new Date().toISOString();
  const c1Id = 'comp_tnn_01';
  const c2Id = 'comp_cib_02';

  const insertCompany = db.prepare(`
    INSERT INTO companies (id, name, rfc, regimen_fiscal, codigo_postal, mask_format, current_year, current_period, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertCompany.run(
    c1Id,
    'Tecnologías Nube del Norte S.A. de C.V.',
    'TNN2105148K2',
    '601 - General de Ley Personas Morales',
    '64000',
    'XXX-XX-XXX',
    2026,
    10,
    now
  );
  insertCompany.run(
    c2Id,
    'Comercializadora Industrial del Bajío S.A. de C.V.',
    'CIB190822M94',
    '601 - General de Ley Personas Morales',
    '37000',
    'XXX-XX-XXX',
    2026,
    10,
    now
  );

  seedAccountsForCompanyOnDb(db, c1Id, 1);
  seedAccountsForCompanyOnDb(db, c2Id, 0.65);

  seedCfdisOnDb(db, c1Id, INITIAL_CFDIS_SEED, 'initial');
  seedInitialPolizasOnDb(db, c1Id, now);
}

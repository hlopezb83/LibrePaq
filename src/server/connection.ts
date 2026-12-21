import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ensureBaseTables } from './db-ddl';
export { type CompanyDbRow, type AccountDbRow, type PolizaDbRow, type PolizaMovementDbRow, type CfdiDbRow, type BankLineDbRow, type PeriodLockDbRow, type ThirdPartyDbRow, type FixedAssetDbRow, type TaxParametersDbRow } from './sqlite-rows';
export { mapCompanyRow, mapAccountRow, mapCfdiRow, mapThirdPartyRow, mapFixedAssetRow } from './sqlite-records';

export const dataDir = join(process.cwd(), 'data');
mkdirSync(dataDir, { recursive: true });

// NASA Power of 10 - Regla 6: Instancia SQLite encapsulada
const sqlitePath = process.env.NODE_ENV === 'test' ? ':memory:' : (process.env.LIBREPAQ_DB_PATH || '').trim() || join(dataDir, 'libre-contpaq.sqlite');
export const db = new Database(sqlitePath, { create: true });
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');
ensureBaseTables(db);

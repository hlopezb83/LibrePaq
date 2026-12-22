import { ensureOptionalColumnMigrations, type SqliteDdlTarget } from './db-migrations';
import { ensureSegmentsTemplatesTablesAndMigrations } from './db-ddl-segments-templates';
import { FISCAL_FIRM_DDL } from './db-ddl-firm';
import { CORE_TABLES_DDL } from './db-ddl-core';
import { FISCAL_TABLES_DDL } from './db-ddl-fiscal';

const CREATE_TABLES_DDL = CORE_TABLES_DDL + FISCAL_TABLES_DDL;

export type { SqliteDdlTarget } from './db-migrations';
const migratedSchemaDbs = new WeakSet<SqliteDdlTarget>();

export function ensureBaseTables(database: SqliteDdlTarget): void {
  database.exec(CREATE_TABLES_DDL);
  ensureOptionalColumnMigrations(database);
  ensureSegmentsTemplatesTablesAndMigrations(database);
  database.exec(FISCAL_FIRM_DDL);
  migratedSchemaDbs.add(database);
}

/** Runs base + extended DDL & column migrations at most once per SQLite Database instance. */
export function ensureDatabaseSchemaOnce(database: SqliteDdlTarget): void {
  if (migratedSchemaDbs.has(database)) return;
  ensureBaseTables(database);
}

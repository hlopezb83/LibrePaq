import type { CoreDatabaseTables } from './database-tables.types';
import type { ExtraDatabaseTables } from './database-tables-extra.types';
import type { BridgeFunctions, BridgeTables, Profit } from './librecarga/database';
import type { TableDef } from './database-tables.types';
import type { DatabaseFunctions } from './database-rpcs.types';

export type {
  AccountsRow,
  CfdiDocumentsRow,
  CompaniesRow,
  PolizaMovementsRow,
  PolizasRow
} from './database-tables.types';

export type Database = {
  public: {
    Tables: CoreDatabaseTables & ExtraDatabaseTables & BridgeTables;
    Views: {
      lc_profit: TableDef<Profit>;
      lc_mapping_options: TableDef<{ company_id: string; key: string }>;
    };
    Functions: DatabaseFunctions & BridgeFunctions;
  };
};

export type PublicTableName = keyof Database['public']['Tables'];
export type PublicRpcName = keyof Database['public']['Functions'];
export type TableRow<T extends PublicTableName> = Database['public']['Tables'][T]['Row'];
export type TableInsert<T extends PublicTableName> = Database['public']['Tables'][T]['Insert'];
export type TableUpdate<T extends PublicTableName> = Database['public']['Tables'][T]['Update'];

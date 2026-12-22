import { type CfdiDocumentsRow, type PolizasRow, type PolizaMovementsRow } from './database-documentos.types';
export { type PolizasRow } from './database-documentos.types';

export type TableDef<
  Row extends Record<string, unknown>,
  Insert extends Record<string, unknown> = Partial<Row>,
  Update extends Record<string, unknown> = Partial<Row>,
  Relationships extends Array<{
    foreignKeyName: string;
    columns: string[];
    isOneToOne?: boolean;
    referencedRelation: string;
    referencedColumns: string[];
  }> = []
> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: Relationships;
};

type CompaniesRow = {
  id: string;
  librecarga_enabled?: boolean;
  name: string;
  rfc: string;
  regimen_fiscal: string;
  codigo_postal: string;
  mask_format: string;
  current_year: number;
  current_period: number;
  created_at: string;
  user_id: string | null;
  organization_id: string | null;
};

type AccountsRow = {
  id: string;
  company_id: string;
  code: string;
  name: string;
  parent_code: string | null;
  type: string;
  nature: string;
  level: number;
  is_affectable: boolean;
  sat_group_code: string;
  currency: string;
  initial_balance: number;
};

export type CoreDatabaseTables = {
  companies: TableDef<CompaniesRow>;
  accounts: TableDef<AccountsRow>;
  cfdi_documents: TableDef<CfdiDocumentsRow>;
  polizas: TableDef<PolizasRow>;
  poliza_movements: TableDef<
    PolizaMovementsRow,
    Partial<PolizaMovementsRow>,
    Partial<PolizaMovementsRow>,
    [
      {
        foreignKeyName: 'poliza_movements_poliza_id_fkey';
        columns: ['poliza_id'];
        isOneToOne: true;
        referencedRelation: 'polizas';
        referencedColumns: ['id'];
      },
      {
        foreignKeyName: 'poliza_movements_account_id_fkey';
        columns: ['account_id'];
        isOneToOne: true;
        referencedRelation: 'accounts';
        referencedColumns: ['id'];
      }
    ]
  >;
  poliza_cfdis: TableDef<{
    id: string;
    company_id: string;
    poliza_id: string;
    cfdi_uuid: string;
    created_at: string;
  }>;
  poliza_pedimentos: TableDef<{
    id: string;
    poliza_id: string;
    num_pedimento: string;
    aduana: string;
    patente: string;
    ejercicio: number;
    fecha_pedimento: string;
    rfc_agente_aduanal: string | null;
    valor_aduanal: number;
    igi: number;
    dta: number;
    iva_importacion: number;
    moneda: string;
    tipo_cambio: number;
    pais_origen: string;
    created_at: string;
  }>;
  poliza_templates: TableDef<{
    id: string;
    company_id: string;
    name: string;
    tipo: string;
    concepto_default: string;
    movements_json: unknown;
    is_active: boolean;
    created_at: string;
    updated_at: string;
  }>;
  business_segments: TableDef<{
    id: string;
    company_id: string;
    code: string;
    name: string;
    parent_id: string | null;
    is_active: boolean;
    created_at: string;
    updated_at: string;
  }>;
  period_locks: TableDef<{
    company_id: string;
    ejercicio: number;
    periodo: number;
    is_locked: boolean;
    locked_at: string | null;
    notes: string;
  }>;
  accounting_rules: TableDef<{
    id: string;
    company_id: string;
    name: string | null;
    match_rfc: string | null;
    match_clave_prod_serv: string | null;
    match_uso_cfdi: string | null;
    match_keyword: string | null;
    is_active: boolean;
    direction: string;
    operation_account_code: string;
    counter_account_code: string | null;
    deductible_pct: number;
    priority: number;
    auto_learned: boolean;
    created_at: string;
    updated_at: string;
  }>;
};

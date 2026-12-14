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

export type CompaniesRow = {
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

export type AccountsRow = {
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

export type CfdiDocumentsRow = {
  id: string;
  company_id: string;
  uuid: string;
  fecha: string;
  fecha_pago: string | null;
  tipo_comprobante: string;
  direction: string;
  serie: string;
  folio: string;
  emisor_rfc: string;
  emisor_nombre: string;
  receptor_rfc: string;
  receptor_nombre: string;
  concepto_principal: string;
  clave_prod_serv: string;
  moneda: string;
  tipo_cambio: number;
  subtotal: number;
  descuento: number;
  iva_trasladado: number;
  isr_retenido: number;
  iva_retenido: number;
  total: number;
  metodo_pago: string;
  forma_pago: string;
  uso_cfdi: string;
  uuid_relacionado: string | null;
  status_sat: string;
  validacion_efos: string | null;
  es_cancelable: string | null;
  estatus_cancelacion: string | null;
  poliza_id: string | null;
  deductible_pct: number;
  is_foreign_no_cfdi: boolean;
  tax_breakdown: unknown;
  related_docs: unknown;
  exportacion: string | null;
  informacion_global: unknown;
  carta_porte: unknown;
  tipo_cambio_invalido: boolean | null;
  art5_iva_classification: string | null;
  xml_raw: string;
  created_at: string | null;
};

export type PolizasRow = {
  id: string;
  company_id: string;
  tipo: string;
  folio: number;
  fecha: string;
  ejercicio: number;
  periodo: number;
  concepto: string;
  cfdi_uuid: string | null;
  origin: string;
  reversed_poliza_id: string | null;
  system_job_key: string | null;
  review_status: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
};

export type PolizaMovementsRow = {
  id: string;
  poliza_id: string;
  account_id: string;
  account_code: string;
  account_name: string;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
  cfdi_uuid: string | null;
  payment_method_sat: string | null;
  bank_code_ori: string | null;
  account_ori: string | null;
  bank_code_dest: string | null;
  account_dest: string | null;
  beneficiary_name: string | null;
  beneficiary_rfc: string | null;
  cheque_num: string | null;
  business_segment_id: string | null;
  cargo_me: number | null;
  abono_me: number | null;
  tipo_cambio: number | null;
  line_position?: number | null;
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
    rfc_agente_aduanal: string;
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

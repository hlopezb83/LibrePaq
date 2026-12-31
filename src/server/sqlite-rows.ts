import type { AccountNature, AccountType, Efos69BStatus, FixedAssetCategory, PolizaType } from '../shared/types';

export interface CompanyDbRow {
  id: string;
  name: string;
  rfc: string;
  regimen_fiscal: string;
  codigo_postal: string;
  mask_format: string;
  current_year: number;
  current_period: number;
  created_at: string;
  user_id?: string | null;
}

export interface AccountDbRow {
  id: string;
  company_id: string;
  code: string;
  name: string;
  parent_code: string | null;
  type: AccountType;
  nature: AccountNature;
  level: number;
  is_affectable: number;
  sat_group_code: string;
  currency: 'MXN' | 'USD';
  initial_balance: number;
}

export interface PolizaDbRow {
  id: string; company_id: string; tipo: PolizaType; folio: number; fecha: string;
  ejercicio: number; periodo: number; concepto: string; cfdi_uuid: string | null;
  origin: 'MANUAL' | 'ADD_AUTO' | 'CIERRE_ANUAL';
  reversed_poliza_id?: string | null;
  system_job_key?: string | null;
  review_status?: 'BORRADOR' | 'REVISADA' | 'APROBADA';
  reviewed_by?: string | null; reviewed_at?: string | null;
  approved_by?: string | null; approved_at?: string | null;
  created_at: string;
}

export interface PolizaMovementDbRow {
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
}

export interface CfdiDbRow {
  id: string;
  company_id: string;
  uuid: string;
  fecha: string;
  tipo_comprobante: 'I' | 'E' | 'P' | 'N' | 'T';
  direction: 'EMITIDO' | 'RECIBIDO';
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
  metodo_pago: 'PUE' | 'PPD';
  forma_pago: string;
  uso_cfdi: string;
  uuid_relacionado: string | null;
  status_sat: 'VIGENTE' | 'CANCELADO';
  poliza_id: string | null;
  poliza_folio?: string | null;
  tax_breakdown?: string | null;
  related_docs?: string | null;
  exportacion?: string | null;
  informacion_global?: string | null;
  carta_porte?: string | null;
  tipo_cambio_invalido?: number | boolean | null;
  xml_raw: string;
}

export interface BankLineDbRow {
  id: string;
  company_id: string;
  account_id: string;
  fecha: string;
  ejercicio: number;
  periodo: number;
  referencia: string;
  descripcion: string;
  cargo_banco: number;
  abono_banco: number;
  matched_movement_id: string | null;
  matched_poliza_folio?: string | null;
}

export interface PeriodLockDbRow {
  company_id: string;
  ejercicio: number;
  periodo: number;
  is_locked: number;
  locked_at: string | null;
  notes: string;
}

export interface ThirdPartyDbRow {
  id: string;
  company_id: string;
  rfc: string;
  nombre: string;
  rol: 'PROVEEDOR' | 'CLIENTE' | 'AMBOS';
  cuenta_operacion_code: string;
  cuenta_contrapartida_code: string;
  tipo_tercero_diot: '04' | '05' | '15';
  tipo_operacion_diot: '03' | '06' | '85';
  tasa_iva_default: 16 | 8 | 0;
  estatus_69b: Efos69BStatus;
  id_fiscal?: string | null;
  pais?: string | null;
  jurisdiccion_fiscal?: string | null;
  updated_at: string;
}

export interface FixedAssetDbRow {
  id: string;
  company_id: string;
  codigo: string;
  nombre: string;
  categoria: FixedAssetCategory;
  fecha_adquisicion: string;
  cfdi_uuid: string | null;
  monto_original_inversion: number;
  tasa_anual_pct: number;
  meses_depreciados_previos: number;
  inpc_adquisicion: number;
  inpc_medio_periodo: number;
  cuenta_activo_code: string;
  cuenta_dep_acum_code: string;
  cuenta_gasto_dep_code: string;
  estatus: 'ACTIVO' | 'BAJA';
  fecha_baja?: string | null;
  precio_venta?: number | null;
  baja_poliza_id?: string | null;
  vehicle_cap_type?: string | null;
  created_at: string;
}

export interface TaxParametersDbRow {
  company_id: string;
  ejercicio: number;
  coeficiente_utilidad: number;
  perdidas_fiscales_pendientes: number;
  pagos_provisionales_anteriores: number;
  saldo_favor_iva_anterior: number;
  tipo_cambio_dof_cierre: number;
  override_pagos_anteriores?: number;
  override_saldo_favor_iva?: number;
}

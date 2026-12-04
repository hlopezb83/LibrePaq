export type TuitionLevelD10 =
  | 'PREESCOLAR'
  | 'PRIMARIA'
  | 'SECUNDARIA'
  | 'PROFESIONAL_TECNICO'
  | 'BACHILLERATO';

export const TUITION_LEVEL_CAPS_MXN: Record<TuitionLevelD10, { label: string; cap: number }> = {
  PREESCOLAR: { label: 'Preescolar ($14,200)', cap: 14200 },
  PRIMARIA: { label: 'Primaria ($12,900)', cap: 12900 },
  SECUNDARIA: { label: 'Secundaria ($19,900)', cap: 19900 },
  PROFESIONAL_TECNICO: { label: 'Profesional Técnico ($17,100)', cap: 17100 },
  BACHILLERATO: { label: 'Bachillerato / Equivalente ($24,500)', cap: 24500 }
};

export interface PersonalDeductionCategoryMeta {
  code: string;
  label: string;
  requiresBankPayment: boolean;
  exemptFromGlobalCap: boolean;
}

export const PERSONAL_DEDUCTION_CATALOG: Record<string, PersonalDeductionCategoryMeta> = {
  D01: { code: 'D01', label: 'Honorarios médicos, dentales y hospitalarios', requiresBankPayment: true, exemptFromGlobalCap: false },
  D02: { code: 'D02', label: 'Gastos médicos por incapacidad o discapacidad', requiresBankPayment: true, exemptFromGlobalCap: false },
  D03: { code: 'D03', label: 'Gastos funerarios', requiresBankPayment: false, exemptFromGlobalCap: false },
  D04: { code: 'D04', label: 'Donativos', requiresBankPayment: false, exemptFromGlobalCap: true },
  D05: { code: 'D05', label: 'Intereses reales de créditos hipotecarios', requiresBankPayment: false, exemptFromGlobalCap: false },
  D06: { code: 'D06', label: 'Aportaciones voluntarias al SAR / AFORE', requiresBankPayment: false, exemptFromGlobalCap: true },
  D07: { code: 'D07', label: 'Primas por seguros de gastos médicos', requiresBankPayment: false, exemptFromGlobalCap: false },
  D08: { code: 'D08', label: 'Gastos de transportación escolar obligatoria', requiresBankPayment: true, exemptFromGlobalCap: false },
  D09: { code: 'D09', label: 'Depósitos en cuentas especiales para el ahorro', requiresBankPayment: false, exemptFromGlobalCap: false },
  D10: { code: 'D10', label: 'Pagos por servicios educativos (colegiaturas)', requiresBankPayment: true, exemptFromGlobalCap: true }
};

export interface Sueldos605ManualInputs {
  interesesHipotecariosD05: number;
  interesesBancarios614: number;
  isrRetenidoBancos614: number;
  nivelColegiaturaD10: TuitionLevelD10;
}

export interface NominaEmployerSummary {
  rfc: string;
  nombre: string;
  recibosCount: number;
  gravado: number;
  exento: number;
  totalPercepciones: number;
  isrRetenido: number;
}

export interface PersonalDeductionRow {
  code: string;
  label: string;
  cfdiCount: number;
  grossAmount: number;
  creditNotesAmount: number;
  rejectedCashAmount: number;
  deductibleBeforeCap: number;
  appliedAmount: number;
  exemptFromGlobalCap: boolean;
  capNote?: string;
}

export interface Sueldos605Alert {
  id: string;
  tone: 'warning' | 'info' | 'danger';
  title: string;
  detail: string;
}

export interface Sueldos605AnnualSummary {
  ejercicio: number;
  recibosCount: number;
  employers: NominaEmployerSummary[];
  totalGravado: number;
  totalExento: number;
  totalPercepciones: number;
  totalIsrRetenidoNomina: number;
  interesesBancarios614: number;
  isrRetenidoBancos614: number;
  ingresosAcumulables: number;
  umaAnual: number;
  topeGlobalArt151: number;
  deductionRows: PersonalDeductionRow[];
  totalDeduccionesFacturadas: number;
  totalDeduccionesRechazadasEfectivo: number;
  totalDeduccionesAplicadas: number;
  baseGravable: number;
  isrCausado: number;
  effectiveRatePct: number;
  totalIsrRetenido: number;
  saldoFinal: number;
  resultadoTipo: 'SALDO_A_FAVOR' | 'ISR_A_CARGO' | 'EN_CERO';
  obligadoDeclaracionAnual: boolean;
  motivosObligacion: string[];
  alerts: Sueldos605Alert[];
}

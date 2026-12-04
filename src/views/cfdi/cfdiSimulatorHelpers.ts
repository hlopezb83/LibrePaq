import { formatDecimalOnBlur, parseDecimalDraft } from '../../lib/decimal-input';
import { parseCalendarDate } from '../../shared/date-utils';
import type { ForeignNoCfdiMode } from '../../shared/cfdi-xml-foreign';

export interface DerivedReceiptPeriod {
  year: number;
  period: number;
  label: string;
  isDifferentFromActive: boolean;
  isValidDate: boolean;
}

export const FOREIGN_COUNTRIES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'USA', label: 'USA - Estados Unidos' },
  { code: 'CAN', label: 'CAN - Canadá' },
  { code: 'ESP', label: 'ESP - España' },
  { code: 'GBR', label: 'GBR - Reino Unido' },
  { code: 'DEU', label: 'DEU - Alemania' },
  { code: 'COL', label: 'COL - Colombia' },
  { code: 'CHN', label: 'CHN - China' },
  { code: 'BRA', label: 'BRA - Brasil' },
  { code: 'FRA', label: 'FRA - Francia' },
  { code: 'IND', label: 'IND - India' },
  { code: 'JPN', label: 'JPN - Japón' },
  { code: 'OTR', label: 'OTR - Otro país' }
];

export type ForeignReceiptPreset = 'FOREIGN_USD' | 'FOREIGN_EUR' | 'NO_CFDI';

export const FOREIGN_PRESET_VALUES: Record<
  ForeignReceiptPreset,
  {
    mode: ForeignNoCfdiMode;
    numFactExt: string;
    taxId: string;
    country: string;
    counterpartyName: string;
    concepto: string;
    moneda: string;
    tipoCambio: number;
    subtotal: number;
    ivaTrasladado: number;
    deductiblePct: number;
  }
> = {
  FOREIGN_USD: {
    mode: 'EXTRANJERO',
    numFactExt: 'INV-2026-1042',
    taxId: 'US-91-2345678',
    country: 'USA',
    counterpartyName: 'Amazon Web Services, Inc.',
    concepto: 'Servicios de Infraestructura Cloud (Regla 2.7.1.14 RMF)',
    moneda: 'USD',
    tipoCambio: 20.0,
    subtotal: 250,
    ivaTrasladado: 0,
    deductiblePct: 100
  },
  FOREIGN_EUR: {
    mode: 'EXTRANJERO',
    numFactExt: 'EU-2026-8831',
    taxId: 'ESB12345678',
    country: 'ESP',
    counterpartyName: 'Consultoría Tecnológica Europa S.L.',
    concepto: 'Licenciamiento SaaS Internacional',
    moneda: 'EUR',
    tipoCambio: 21.5,
    subtotal: 500,
    ivaTrasladado: 0,
    deductiblePct: 100
  },
  NO_CFDI: {
    mode: 'GASTO_SIN_CFDI',
    numFactExt: 'VALE-001',
    taxId: '',
    country: 'MEX',
    counterpartyName: 'Gastos Menores / Caja Chica Sin CFDI',
    concepto: 'Gasto operativo sin comprobante fiscal (Art. 28 LISR)',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 500,
    ivaTrasladado: 0,
    deductiblePct: 0
  }
};

export type SimulatorErrorField =
  | 'numFactExt'
  | 'fecha'
  | 'taxId'
  | 'counterpartyName'
  | 'concepto'
  | 'tipoCambio'
  | 'subtotal'
  | 'ivaTrasladado';

export type SimulatorFieldErrors = Partial<Record<SimulatorErrorField, string>>;

export const SIMULATOR_FIELD_IDS: Record<SimulatorErrorField, string> = {
  numFactExt: 'foreign-folio',
  fecha: 'foreign-fecha',
  taxId: 'foreign-taxid',
  counterpartyName: 'foreign-nombre',
  concepto: 'foreign-concepto',
  tipoCambio: 'foreign-tc',
  subtotal: 'foreign-subtotal',
  ivaTrasladado: 'foreign-iva'
};

export const SIMULATOR_FIELD_ORDER: ReadonlyArray<SimulatorErrorField> = [
  'numFactExt',
  'fecha',
  'counterpartyName',
  'taxId',
  'concepto',
  'tipoCambio',
  'subtotal',
  'ivaTrasladado'
];

function isValidIsoCalendarDate(raw: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

/**
 * Deriva el periodo contable (`P{MM}/{YYYY}`) a partir de la fecha del comprobante
 * y compara contra el periodo activo del ERP.
 */
export function deriveReceiptPeriod(
  fecha: string,
  activeYear: number,
  activePeriod: number
): DerivedReceiptPeriod {
  const isValidDate = isValidIsoCalendarDate(fecha);
  const parsed = isValidDate
    ? parseCalendarDate(fecha)
    : { year: activeYear, month: activePeriod };
  const year = parsed.year;
  const period = parsed.month;
  const label = `P${String(period).padStart(2, '0')}/${year}`;
  const isDifferentFromActive = year !== activeYear || period !== activePeriod;
  return { year, period, label, isDifferentFromActive, isValidDate };
}

/**
 * Conserva el valor actual cuando el usuario sale del campo sin editar (`draft === null`),
 * evitando resetear `tipoCambio` o `subtotal` al tabular por el formulario.
 */
export function resolveBlurDecimalValue(
  currentValue: number,
  draft: string | null,
  maxDecimals: number
): number {
  if (draft === null) return currentValue;
  const formatted = formatDecimalOnBlur(draft, maxDecimals);
  return parseDecimalDraft(formatted, maxDecimals);
}

export interface ValidateSimulatorFormInput {
  mode: ForeignNoCfdiMode;
  numFactExt: string;
  fecha: string;
  taxId: string;
  counterpartyName: string;
  concepto: string;
  moneda: string;
  tipoCambio: number;
  subtotal: number;
  ivaTrasladado: number;
}

/** Valida campos obligatorios y reglas fiscales mínimas para Extranjero / Gasto sin CFDI. */
export function validateSimulatorForm(input: ValidateSimulatorFormInput): SimulatorFieldErrors {
  const errors: SimulatorFieldErrors = {};
  if (!input.numFactExt.trim()) {
    errors.numFactExt = 'Captura el folio o número de comprobante.';
  }
  if (!isValidIsoCalendarDate(input.fecha)) {
    errors.fecha = 'Selecciona una fecha válida.';
  }
  if (input.mode === 'EXTRANJERO' && !input.taxId.trim()) {
    errors.taxId = 'Captura el Tax ID o ID fiscal del proveedor extranjero.';
  }
  if (!input.counterpartyName.trim()) {
    errors.counterpartyName =
      input.mode === 'EXTRANJERO'
        ? 'Captura el nombre o razón social del proveedor extranjero.'
        : 'Captura el nombre del proveedor o establecimiento.';
  }
  if (!input.concepto.trim()) {
    errors.concepto = 'Describe el bien o servicio adquirido.';
  }
  if (input.mode === 'EXTRANJERO' && input.moneda !== 'MXN' && !(input.tipoCambio > 0)) {
    errors.tipoCambio = 'Captura un tipo de cambio mayor a 0.';
  }
  if (!(input.subtotal > 0)) {
    errors.subtotal = 'El subtotal debe ser mayor a $0.00.';
  }
  if (input.mode === 'EXTRANJERO' && input.ivaTrasladado < 0) {
    errors.ivaTrasladado = 'El IVA no puede ser negativo.';
  }
  return errors;
}

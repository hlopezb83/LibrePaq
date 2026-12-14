import { parseDecimalDraft } from '../../lib/decimal-input';
import type { AnnualTaxInputs } from '../../shared/types/annual-tax.types';

export type InputFieldKey = keyof Omit<
  AnnualTaxInputs,
  'companyId' | 'ejercicio' | 'updatedAt' | 'pagosProvisionalesEfectuados' | 'sueldos605Inputs'
>;

interface InputFieldConfig {
  key: InputFieldKey;
  label: string;
  step: string;
  unit: 'Índice' | 'MXN $';
  hint: string;
  pfHint?: string;
  exampleNote?: string;
  pmOnly?: boolean;
  pfOnly?: boolean;
}

export const FIELDS: ReadonlyArray<InputFieldConfig> = [
  { key: 'inpcCierreAnterior', label: 'INPC Dic. Anterior', step: '0.001', unit: 'Índice', hint: 'Art. 44 LISR', pmOnly: true },
  { key: 'inpcCierreActual', label: 'INPC Dic. Ejercicio', step: '0.001', unit: 'Índice', hint: 'INEGI DOF', pmOnly: true },
  { key: 'ptuPagadaAnterior', label: 'PTU Pagada en Ejercicio', step: '0.01', unit: 'MXN $', hint: 'Art. 9 Fracc. I', pfHint: 'Art. 109 LISR' },
  { key: 'noDeduciblesManual', label: 'No Deducibles Manuales', step: '0.01', unit: 'MXN $', hint: 'Art. 28 LISR', pfHint: 'Art. 109 / 148 LISR' },
  {
    key: 'deduccionesPersonales',
    label: 'Deducciones Personales',
    step: '0.01',
    unit: 'MXN $',
    hint: 'Art. 151 LISR (Tope 5 UMA / 15%)',
    exampleNote: 'Tope Art. 151: menor entre 5 UMA anuales o 15% de ingresos totales. Ej. honorarios médicos, hospitalarios, colegiaturas, gastos funerarios e intereses reales hipotecarios.',
    pfOnly: true
  },
  { key: 'cucaInicial', label: 'CUCA Inicial', step: '0.01', unit: 'MXN $', hint: 'Art. 78 LISR', pmOnly: true },
  { key: 'aportacionesCapital', label: 'Aportaciones de Capital', step: '0.01', unit: 'MXN $', hint: 'Incrementa CUCA', pmOnly: true },
  { key: 'reduccionesCapital', label: 'Reducciones de Capital', step: '0.01', unit: 'MXN $', hint: 'Disminuye CUCA', pmOnly: true },
  { key: 'cufinInicial', label: 'CUFIN Inicial', step: '0.01', unit: 'MXN $', hint: 'Art. 77 LISR', pmOnly: true },
  { key: 'dividendosPagados', label: 'Dividendos Pagados', step: '0.01', unit: 'MXN $', hint: 'Disminuye CUFIN', pmOnly: true }
];

export function buildDrafts(inputs: AnnualTaxInputs): Record<InputFieldKey, string> {
  return {
    inpcCierreAnterior: String(inputs.inpcCierreAnterior),
    inpcCierreActual: String(inputs.inpcCierreActual),
    cucaInicial: String(inputs.cucaInicial),
    aportacionesCapital: String(inputs.aportacionesCapital),
    reduccionesCapital: String(inputs.reduccionesCapital),
    cufinInicial: String(inputs.cufinInicial),
    dividendosPagados: String(inputs.dividendosPagados),
    ptuPagadaAnterior: String(inputs.ptuPagadaAnterior),
    noDeduciblesManual: String(inputs.noDeduciblesManual),
    deduccionesPersonales: String(inputs.deduccionesPersonales ?? 0)
  };
}

export function parseDraftNumber(raw: string, maxDecimals = 2): number {
  return Math.max(0, parseDecimalDraft(raw, maxDecimals));
}

export function formatUpdatedAt(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
}

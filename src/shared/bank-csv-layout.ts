import { type BankCsvDelimiter } from './csv-bank-parser';

export type BankCsvPresetId = 'AUTO' | 'BBVA' | 'BANAMEX' | 'SANTANDER' | 'BANORTE';

export interface BankCsvPreset {
  id: BankCsvPresetId;
  label: string;
}

export const BANK_CSV_PRESETS: ReadonlyArray<BankCsvPreset> = [
  { id: 'AUTO', label: 'Auto' },
  { id: 'BBVA', label: 'BBVA' },
  { id: 'BANAMEX', label: 'Banamex' },
  { id: 'SANTANDER', label: 'Santander' },
  { id: 'BANORTE', label: 'Banorte' }
];

export type BankCsvAmountMode = 'SPLIT' | 'SIGNED';

export interface BankCsvColumnMapping {
  preset: BankCsvPresetId;
  fechaCol: number;
  descripcionCol: number;
  referenciaCol: number;
  amountMode: BankCsvAmountMode;
  cargoCol: number;
  abonoCol: number;
  montoCol: number;
  tipoCol?: number;
}

export interface ParsedRawBankCsv {
  headers: string[];
  rows: string[][];
  delimiter: BankCsvDelimiter;
}

export interface NormalizedBankCsvRow {
  fecha: string;
  descripcion: string;
  referencia: string;
  cargo: number;
  abono: number;
}

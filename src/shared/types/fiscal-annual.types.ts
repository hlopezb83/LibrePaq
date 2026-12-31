export type DiotTipoOperacion = '02' | '03' | '06' | '07' | '08' | '85' | '87';

export type VehicleCapType = 'NONE' | 'COMBUSTION' | 'ELECTRICO' | (string & {});

export interface CustomInpcEntry {
  companyId: string;
  year: number;
  month: number;
  inpcValue: number;
  source?: string;
  updatedAt?: string;
}

export interface FiscalLossCarryforward {
  id: string;
  companyId: string;
  lossYear: number;
  originalAmount: number;
  appliedAmount: number;
  remainingAmount: number;
  inpcFirstUpdateMonth?: number | null;
  inpcLastApplied?: number | null;
  notes?: string;
  updatedAt?: string;
}

export type CustomInpcInput = Omit<CustomInpcEntry, 'updatedAt'>;

import type { ForeignNoCfdiMode } from '../../shared/cfdi-xml-foreign';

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

import type { Account, Poliza } from '../../../shared/types';

export const SAMPLE_POLIZA: Poliza = {
  id: 'pol-1',
  companyId: 'comp-1',
  ejercicio: 2026,
  periodo: 12,
  tipo: 'EGRESO',
  folio: 47,
  fecha: '2026-12-28',
  concepto: 'Nómina NOM-22 - ROBERTO HERNANDEZ RUIZ',
  totalCargos: 35200,
  totalAbonos: 35200,
  isBalanced: true,
  cfdiUuid: null,
  origin: 'ADD_AUTO',
  reviewStatus: 'BORRADOR',
  movements: [
    {
      id: 'mov-1',
      polizaId: 'pol-1',
      accountId: 'acc-1',
      accountCode: '601-01-001',
      accountName: 'Sueldos y Salarios Administrativos',
      referencia: 'NOM-22',
      concepto: 'Nómina mensual',
      cargo: 35200,
      abono: 0,
      cfdiUuid: null
    },
    {
      id: 'mov-2',
      polizaId: 'pol-1',
      accountId: 'acc-2',
      accountCode: '102-01-001',
      accountName: 'Bancos Nacionales',
      referencia: 'NOM-22',
      concepto: 'Pago transferencia',
      cargo: 0,
      abono: 35200,
      cfdiUuid: null
    }
  ],
  createdAt: '2026-12-28T10:00:00Z'
};

export const SAMPLE_ACCOUNTS: Account[] = [
  {
    id: 'acc-1',
    companyId: 'comp-1',
    code: '601-01-001',
    name: 'Sueldos y Salarios Administrativos',
    parentCode: '601-01',
    type: 'GASTOS',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '601.01',
    currency: 'MXN',
    initialBalance: 0
  },
  {
    id: 'acc-2',
    companyId: 'comp-1',
    code: '102-01-001',
    name: 'Bancos Nacionales',
    parentCode: '102-01',
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '102.01',
    currency: 'MXN',
    initialBalance: 100000
  }
];

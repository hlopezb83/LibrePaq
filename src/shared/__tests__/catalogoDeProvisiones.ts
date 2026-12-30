import type { Account } from '../types';

export function cuentasDeImpuestos(): Account[] {
  return [
    {
      id: 'acc-banco',
      companyId: 'comp-1',
      code: '102-01-001',
      name: 'BBVA Bancomer',
      parentCode: '102-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '102.01',
      currency: 'MXN',
      initialBalance: 100000
    },
    {
      id: 'acc-iva-favor',
      companyId: 'comp-1',
      code: '113-01-001',
      name: 'IVA a Favor',
      parentCode: '113-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '113.01',
      currency: 'MXN',
      initialBalance: 0
    },
    {
      id: 'acc-iva-pagado',
      companyId: 'comp-1',
      code: '118-01-001',
      name: 'IVA Acreditable Pagado',
      parentCode: '118-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '118.01',
      currency: 'MXN',
      initialBalance: 0
    },
    {
      id: 'acc-iva-cobrado',
      companyId: 'comp-1',
      code: '208-01-001',
      name: 'IVA Trasladado Cobrado',
      parentCode: '208-00-000',
      type: 'PASIVO',
      nature: 'ACREEDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '208.01',
      currency: 'MXN',
      initialBalance: 0
    },
    {
      id: 'acc-iva-pagar',
      companyId: 'comp-1',
      code: '213-01-001',
      name: 'IVA por Pagar SAT',
      parentCode: '213-00-000',
      type: 'PASIVO',
      nature: 'ACREEDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '213.01',
      currency: 'MXN',
      initialBalance: 0
    },
    {
      id: 'acc-isr-pagar',
      companyId: 'comp-1',
      code: '213-01-002',
      name: 'ISR Provisional por Pagar SAT',
      parentCode: '213-00-000',
      type: 'PASIVO',
      nature: 'ACREEDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '213.03',
      currency: 'MXN',
      initialBalance: 0
    },
    {
      id: 'acc-gasto-isr',
      companyId: 'comp-1',
      code: '801-01-001',
      name: 'Impuesto a la Utilidad del Ejercicio (No Deducible)',
      parentCode: '801-00-000',
      type: 'GASTOS',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '801.01',
      currency: 'MXN',
      initialBalance: 0
    }
  ];
}

export function crearCatalogoProvision() {
  const mockAccounts: Account[] = [
    {
      id: 'acc-clientes',
      companyId: 'comp-1',
      code: '105-01-099',
      name: 'Clientes Nacionales',
      parentCode: '105-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '105.01',
      currency: 'MXN',
      initialBalance: 0
    },
    {
      id: 'acc-util-cambiaria',
      companyId: 'comp-1',
      code: '702-01-001',
      name: 'Utilidad Cambiaria',
      parentCode: '702-00-000',
      type: 'INGRESOS',
      nature: 'ACREEDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '702.01',
      currency: 'MXN',
      initialBalance: 0
    },
    ...cuentasDeImpuestos(),
    {
      id: 'acc-util-camb',
      companyId: 'comp-1',
      code: '702-01-001',
      name: 'Utilidad Cambiaria',
      parentCode: '702-00-000',
      type: 'INGRESOS',
      nature: 'ACREEDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '702.01',
      currency: 'MXN',
      initialBalance: 0
    },
    {
      id: 'acc-perd-camb',
      companyId: 'comp-1',
      code: '701-01-001',
      name: 'Pérdida Cambiaria',
      parentCode: '701-00-000',
      type: 'GASTOS',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '701.01',
      currency: 'MXN',
      initialBalance: 0
    }
  ];
  return { mockAccounts };
}

import type { AccountWithBalance, Poliza } from '../types';

export function crearDatosAnexo24() {
  const testAccounts: AccountWithBalance[] = [
    {
      id: 'acc_100',
      companyId: 'comp_sat_test',
      code: '100-00-000',
      name: 'ACTIVO CIRCULANTE',
      parentCode: null,
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 1,
      isAffectable: false,
      satGroupCode: '100',
      currency: 'MXN',
      initialBalance: 0,
      initialBalanceComputed: 150000,
      periodCharges: 50000,
      periodCredits: 20000,
      finalBalance: 180000
    },
    {
      id: 'acc_102',
      companyId: 'comp_sat_test',
      code: '102-01-001',
      name: 'BBVA Cuenta Maestra & Fondos',
      parentCode: '100-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 2,
      isAffectable: true,
      satGroupCode: '102.01',
      currency: 'MXN',
      initialBalance: 150000,
      initialBalanceComputed: 150000,
      periodCharges: 50000,
      periodCredits: 20000,
      finalBalance: 180000
    },
    {
      id: 'acc_201',
      companyId: 'comp_sat_test',
      code: '201-01-001',
      name: 'Proveedores Nacionales',
      parentCode: null,
      type: 'PASIVO',
      nature: 'ACREEDORA',
      level: 1,
      isAffectable: true,
      satGroupCode: '201.01',
      currency: 'MXN',
      initialBalance: 80000,
      initialBalanceComputed: 80000,
      periodCharges: 15000,
      periodCredits: 35000,
      finalBalance: 100000
    }
  ];

  const testPolizas: Poliza[] = [
    {
      id: 'pol_01',
      companyId: 'comp_sat_test',
      tipo: 'INGRESO',
      folio: 101,
      fecha: '2026-10-15',
      ejercicio: 2026,
      periodo: 10,
      concepto: 'Cobro de Factura CFDI con IVA',
      cfdiUuid: 'C1234567-89AB-CDEF-0123-456789ABCDEF',
      origin: 'MANUAL',
      totalCargos: 58000,
      totalAbonos: 58000,
      isBalanced: true,
      createdAt: '2026-10-15',
      movements: [
        {
          id: 'mov_01',
          polizaId: 'pol_01',
          accountId: 'acc_102',
          accountCode: '102-01-001',
          accountName: 'BBVA Cuenta Maestra & Fondos',
          referencia: 'DEP-9812',
          concepto: 'Depósito cliente',
          cargo: 58000,
          abono: 0,
          cfdiUuid: 'C1234567-89AB-CDEF-0123-456789ABCDEF'
        },
        {
          id: 'mov_02',
          polizaId: 'pol_01',
          accountId: 'acc_201',
          accountCode: '201-01-001',
          accountName: 'Proveedores Nacionales',
          referencia: 'DEP-9812',
          concepto: 'Contrapartida',
          cargo: 0,
          abono: 58000,
          cfdiUuid: null
        }
      ]
    }
  ];
  return { testAccounts, testPolizas };
}

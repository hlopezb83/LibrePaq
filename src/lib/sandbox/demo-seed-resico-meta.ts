import type { TaxParametersRecord, ThirdPartyRecord } from '../../shared/types';
export function buildResicoStaticCatalogs(companyId: string, year: number, createdAt: string) {
  const thirdParties: ThirdPartyRecord[] = [
    {
      id: 'tp_resico_1',
      companyId,
      rfc: 'TEC1905128A1',
      nombre: 'TECNOLOGIA Y PRODUCTIVIDAD EN LINEA S.A. DE C.V.',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-002',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '03',
      tasaIvaDefault: 16,
      estatus69B: 'LIMPIO',
      updatedAt: createdAt
    },
    {
      id: 'tp_resico_2',
      companyId,
      rfc: 'ESP1802019B2',
      nombre: 'ESPACIOS DE TRABAJO ROMA S.A. DE C.V.',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-003',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '06',
      tasaIvaDefault: 16,
      estatus69B: 'LIMPIO',
      updatedAt: createdAt
    }
  ];

  const taxParameters: TaxParametersRecord[] = [
    {
      companyId,
      ejercicio: year,
      coeficienteUtilidad: 0,
      perdidasFiscalesPendientes: 0,
      pagosProvisionalesAnteriores: 0,
      saldoFavorIvaAnterior: 0,
      tipoCambioDofCierre: 20.15
    }
  ];

  return { thirdParties, taxParameters };
}

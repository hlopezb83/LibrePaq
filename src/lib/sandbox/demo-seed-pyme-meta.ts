import type {
  BusinessSegment,
  FixedAssetRecord,
  PolizaTemplate,
  TaxParametersRecord,
  ThirdPartyRecord
} from '../../shared/types';

export function buildPymeStaticCatalogs(
  companyId: string,
  year: number,
  createdAt: string
): {
  thirdParties: ThirdPartyRecord[];
  fixedAssets: FixedAssetRecord[];
  taxParameters: TaxParametersRecord[];
  businessSegments: BusinessSegment[];
  polizaTemplates: PolizaTemplate[];
} {
  return {
    thirdParties: [
      {
        id: 'tp_pyme_1',
        companyId,
        rfc: 'PMN150411KT8',
        nombre: 'PROVEEDORA MAYORISTA DEL NORTE S.A. DE C.V.',
        rol: 'PROVEEDOR',
        cuentaOperacionCode: '501-01-001',
        cuentaContrapartidaCode: '201-01-001',
        tipoTerceroDiot: '04',
        tipoOperacionDiot: '85',
        tasaIvaDefault: 16,
        estatus69B: 'LIMPIO',
        updatedAt: createdAt
      },
      {
        id: 'tp_pyme_2',
        companyId,
        rfc: 'SNM1908124L9',
        nombre: 'SERVICIOS EN LA NUBE Y TELECOMUNICACIONES S.A. DE C.V.',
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
        id: 'tp_pyme_3',
        companyId,
        rfc: 'IEV1602107M3',
        nombre: 'INMOBILIARIA EJECUTIVA DEL VALLE S.A. DE C.V.',
        rol: 'PROVEEDOR',
        cuentaOperacionCode: '601-01-003',
        cuentaContrapartidaCode: '201-01-001',
        tipoTerceroDiot: '04',
        tipoOperacionDiot: '06',
        tasaIvaDefault: 16,
        estatus69B: 'LIMPIO',
        updatedAt: createdAt
      }
    ],
    fixedAssets: [
      {
        id: 'af_pyme_1',
        companyId,
        codigo: 'EQC-001',
        nombre: 'Servidores y Workstations Contables',
        categoria: 'COMPUTO_30',
        fechaAdquisicion: `${year - 1}-03-15`,
        cfdiUuid: null,
        montoOriginalInversion: 120000,
        tasaAnualPct: 30,
        mesesDepreciadosPrevios: 9,
        inpcAdquisicion: 134.065,
        inpcMedioPeriodo: 137.5,
        cuentaActivoCode: '156-01-001',
        cuentaDepAcumCode: '171-01-001',
        cuentaGastoDepCode: '601-01-006',
        estatus: 'ACTIVO',
        createdAt
      },
      {
        id: 'af_pyme_2',
        companyId,
        codigo: 'VEH-001',
        nombre: 'Camioneta Utilitaria de Reparto',
        categoria: 'TRANSPORTE_25',
        fechaAdquisicion: `${year - 1}-06-10`,
        cfdiUuid: null,
        montoOriginalInversion: 240000,
        tasaAnualPct: 25,
        mesesDepreciadosPrevios: 6,
        inpcAdquisicion: 135.2,
        inpcMedioPeriodo: 137.5,
        cuentaActivoCode: '154-01-001',
        cuentaDepAcumCode: '171-01-001',
        cuentaGastoDepCode: '601-01-006',
        estatus: 'ACTIVO',
        createdAt
      }
    ],
    taxParameters: [
      {
        companyId,
        ejercicio: year,
        coeficienteUtilidad: 0.145,
        perdidasFiscalesPendientes: 0,
        pagosProvisionalesAnteriores: 0,
        saldoFavorIvaAnterior: 0,
        tipoCambioDofCierre: 20.15,
        ptuPagadaEjercicio: 18000
      }
    ],
    businessSegments: [
      { id: 'seg_pyme_1', companyId, code: 'VTAS', name: 'Comercialización Norte', isActive: true, createdAt, updatedAt: createdAt },
      { id: 'seg_pyme_2', companyId, code: 'SERV', name: 'Servicios Corporativos', isActive: true, createdAt, updatedAt: createdAt }
    ],
    polizaTemplates: [
      {
        id: 'tpl_pyme_1',
        companyId,
        name: 'Comisión Bancaria BBVA + IVA',
        tipo: 'EGRESO',
        conceptoDefault: 'Comisión bancaria mensual BBVA',
        movementsJson: [
          { accountCode: '701-01-001', referencia: 'COM', concepto: 'Comisión bancaria', cargoPct: 86.21, abonoPct: 0 },
          { accountCode: '118-01-001', referencia: 'IVA', concepto: 'IVA acreditable', cargoPct: 13.79, abonoPct: 0 },
          { accountCode: '102-01-001', referencia: 'BBVA', concepto: 'Cargo en BBVA', cargoPct: 0, abonoPct: 100 }
        ],
        isActive: true,
        createdAt,
        updatedAt: createdAt
      }
    ]
  };
}

import type {
  AccountWithBalance,
  BankReconciliationResponse,
  FixedAssetWithCalculation
} from '../src/shared/types';

export const SAMPLE_ACCOUNT: AccountWithBalance = {
  id: 'acc-102-01',
  companyId: 'comp-1',
  code: '102-01-001',
  name: 'BBVA Bancomer Cuenta Operativa Empresarial',
  type: 'ACTIVO',
  nature: 'DEUDORA',
  level: 3,
  parentCode: '102-01',
  satGroupCode: '102.01',
  currency: 'MXN',
  isAffectable: true,
  initialBalance: 1000,
  initialBalanceComputed: 1000,
  periodCharges: 500,
  periodCredits: 200,
  finalBalance: 1300
};

export const SAMPLE_RECON: BankReconciliationResponse = {
  account: SAMPLE_ACCOUNT,
  ejercicio: 2026,
  periodo: 10,
  summary: {
    saldoInicialLibros: 1000,
    saldoFinalLibros: 1000,
    totalDepositosBanco: 0,
    totalRetirosBanco: 250,
    movimientosConciliados: 0,
    movimientosPendientesBanco: 1,
    movimientosPendientesLibros: 1
  },
  statementLines: [
    {
      id: 'line-1',
      companyId: 'comp-1',
      accountId: 'acc-102-01',
      ejercicio: 2026,
      periodo: 10,
      fecha: '2026-10-05',
      referencia: 'REF-001',
      descripcion: 'Transferencia SPEI muy larga de prueba para verificar truncado en tabla bancaria',
      cargoBanco: 250,
      abonoBanco: 0,
      matchedMovementId: null,
      matchedPolizaFolio: null
    }
  ],
  bookMovements: [
    {
      movementId: 'mov-1',
      polizaId: 'pol-1',
      polizaFolio: 'E-001',
      fecha: '2026-10-05',
      referencia: 'REF-001',
      concepto: 'Pago a proveedor con concepto muy largo para verificar truncado en libros contables',
      cargoContable: 0,
      abonoContable: 250,
      isMatched: false
    }
  ]
};

export const SAMPLE_ASSET: FixedAssetWithCalculation = {
  id: 'af-1',
  companyId: 'comp-1',
  codigo: 'AF-001',
  nombre: 'Equipo de cómputo portátil con nombre extenso para validar truncado y tooltip',
  categoria: 'COMPUTO_30',
  fechaAdquisicion: '2026-01-15',
  montoOriginalInversion: 30000,
  tasaAnualPct: 30,
  mesesDepreciadosPrevios: 2,
  estatus: 'ACTIVO',
  inpcAdquisicion: 138.0,
  inpcMedioPeriodo: 140.0,
  cuentaActivoCode: '156-01-001',
  cuentaDepAcumCode: '171-01-001',
  cuentaGastoDepCode: '601-01-006',
  depreciacionMensualContable: 750,
  factorActualizacionInpc: 1.0145,
  depreciacionMensualFiscalActualizada: 760.88,
  depreciacionAcumuladaTotal: 1500,
  valorNetoEnLibros: 28500,
  cfdiUuid: null,
  createdAt: '2026-01-15T00:00:00Z'
};

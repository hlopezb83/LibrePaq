import { z } from 'zod';

export const account = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), code: z.string(), name: z.string(),
  parentCode: z.string().nullable(),
  type: z.enum(['ACTIVO', 'PASIVO', 'CAPITAL', 'INGRESOS', 'COSTOS', 'GASTOS', 'ORDEN']),
  nature: z.enum(['DEUDORA', 'ACREEDORA']), level: z.number(), isAffectable: z.boolean(),
  satGroupCode: z.string(), currency: z.enum(['MXN', 'USD']), initialBalance: z.number(),
});

const polizaMovement = z.looseObject({
  id: z.string().min(1), polizaId: z.string(), accountId: z.string(), accountCode: z.string(),
  accountName: z.string(), referencia: z.string(), concepto: z.string(), cargo: z.number(),
  abono: z.number(), cargoMe: z.number().nullable().optional(),
  abonoMe: z.number().nullable().optional(), tipoCambio: z.number().nullable().optional(),
  cfdiUuid: z.string().nullable(), rfcContraparte: z.string().nullable().optional(),
  cfdiTotal: z.number().nullable().optional(), cfdiMoneda: z.string().nullable().optional(),
  cfdiTipoCambio: z.number().nullable().optional(), paymentMethodSat: z.string().nullable().optional(),
  bankCodeOri: z.string().nullable().optional(), accountOri: z.string().nullable().optional(),
  bankCodeDest: z.string().nullable().optional(), accountDest: z.string().nullable().optional(),
  beneficiaryName: z.string().nullable().optional(), beneficiaryRfc: z.string().nullable().optional(),
  chequeNum: z.string().nullable().optional(), businessSegmentId: z.string().nullable().optional(),
});

export const poliza = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1),
  tipo: z.enum(['ORDEN', 'INGRESO', 'EGRESO', 'DIARIO']), folio: z.number(), fecha: z.string(),
  ejercicio: z.number(), periodo: z.number(), concepto: z.string(), cfdiUuid: z.string().nullable(),
  cfdiUuids: z.array(z.string()).optional(), origin: z.enum(['MANUAL', 'ADD_AUTO', 'CIERRE_ANUAL']),
  reversedPolizaId: z.string().nullable().optional(), systemJobKey: z.string().nullable().optional(),
  reviewStatus: z.enum(['BORRADOR', 'REVISADA', 'APROBADA']).optional(),
  reviewedBy: z.string().nullable().optional(), reviewedAt: z.string().nullable().optional(),
  approvedBy: z.string().nullable().optional(), approvedAt: z.string().nullable().optional(),
  totalCargos: z.number(), totalAbonos: z.number(), isBalanced: z.boolean(), createdAt: z.string(),
  movements: z.array(polizaMovement),
});

export const thirdPartyRecord = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), rfc: z.string(), nombre: z.string(),
  rol: z.enum(['PROVEEDOR', 'CLIENTE', 'AMBOS']), cuentaOperacionCode: z.string(),
  cuentaContrapartidaCode: z.string(), tipoTerceroDiot: z.enum(['04', '05', '15']),
  tipoOperacionDiot: z.enum(['02', '03', '06', '07', '08', '85', '87']),
  tasaIvaDefault: z.union([z.literal(0), z.literal(16), z.literal(8)]),
  estatus69B: z.enum(['LIMPIO', 'PRESUNTO_EFOS', 'DEFINITIVO_EFOS', 'DESVIRTUADO']),
  idFiscal: z.string().nullable().optional(), pais: z.string().nullable().optional(),
  jurisdiccionFiscal: z.string().nullable().optional(),
  regionFronteriza: z.enum(['NORTE', 'SUR']).optional(), deductiblePct: z.number().min(0).max(100).optional(),
  art5IvaClassification: z.enum(['GRAVADO', 'EXENTO', 'MIXTO']).nullable().optional(),
  updatedAt: z.string(),
});

export const fixedAssetRecord = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), codigo: z.string(), nombre: z.string(),
  categoria: z.enum(['COMPUTO_30', 'TRANSPORTE_25', 'MOBILIARIO_10', 'MAQUINARIA_10', 'EDIFICIOS_5']),
  fechaAdquisicion: z.string(), cfdiUuid: z.string().nullable(), montoOriginalInversion: z.number(),
  tasaAnualPct: z.number(), mesesDepreciadosPrevios: z.number(), inpcAdquisicion: z.number(),
  inpcMedioPeriodo: z.number(), cuentaActivoCode: z.string(), cuentaDepAcumCode: z.string(),
  cuentaGastoDepCode: z.string(), estatus: z.enum(['ACTIVO', 'BAJA', 'TOTALMENTE_DEPRECIADO']),
  fechaBaja: z.string().nullable().optional(), precioVenta: z.number().nullable().optional(),
  bajaPolizaId: z.string().nullable().optional(), vehicleCapType: z.string().nullable().optional(),
  createdAt: z.string(),
});

export const periodLock = z.looseObject({
  companyId: z.string().min(1), ejercicio: z.number(), periodo: z.number(), isLocked: z.boolean(),
  lockedAt: z.string().nullable(), notes: z.string(),
});

export const taxParametersRecord = z.looseObject({
  companyId: z.string().min(1), ejercicio: z.number(), periodo: z.number().optional(),
  coeficienteUtilidad: z.number(), perdidasFiscalesPendientes: z.number(),
  pagosProvisionalesAnteriores: z.number(), saldoFavorIvaAnterior: z.number(),
  tipoCambioDofCierre: z.number(), ptuPagadaEjercicio: z.number().optional(),
  mesPagoPtu: z.number().optional(), overridePagosAnteriores: z.boolean().optional(),
  overrideSaldoFavorIva: z.boolean().optional(), overridePerdidasFiscales: z.boolean().optional(),
  ivaRetenidoEnteradoMesAnterior: z.number().optional(),
  overrideIvaRetenidoEnterado: z.boolean().optional(),
});

export const bankStatementLine = z.looseObject({
  id: z.string().min(1), companyId: z.string().min(1), accountId: z.string(), fecha: z.string(),
  ejercicio: z.number(), periodo: z.number(), referencia: z.string(), descripcion: z.string(),
  cargoBanco: z.number(), abonoBanco: z.number(), matchedMovementId: z.string().nullable(),
  matchedPolizaFolio: z.string().nullable(),
});

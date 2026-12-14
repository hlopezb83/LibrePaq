export { TEMPLATES_RECIBIDOS } from './sat-plantillas-recibidos';

export interface MonthlyTemplate {
  dayOffset: number;
  emisorRfc: string;
  emisorNombre: string;
  receptorRfc?: string;
  receptorNombre?: string;
  concepto: string;
  claveProdServ: string;
  subtotal: number;
  iva: number;
  isrRet: number;
  ivaRet: number;
  tipoComprobante: 'I' | 'E' | 'N';
  metodoPago: 'PUE' | 'PPD';
  formaPago: string;
  usoCfdi: string;
  serie: string;
}

export const TEMPLATES_EMITIDOS: MonthlyTemplate[] = [
  {
    dayOffset: 4,
    emisorRfc: '',
    emisorNombre: '',
    receptorRfc: 'DCB080315AA9',
    receptorNombre: 'DISTRIBUIDORA COMERCIAL DEL BAJIO S.A. DE C.V.',
    concepto: 'SERVICIO DE FLETE Y DISTRIBUCION FORANEA DE MERCANCIAS',
    claveProdServ: '78101800',
    subtotal: 48000,
    iva: 7680,
    isrRet: 0,
    ivaRet: 1920,
    tipoComprobante: 'I',
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    serie: 'FAC'
  },
  {
    dayOffset: 9,
    emisorRfc: '',
    emisorNombre: '',
    receptorRfc: 'LCS140722KC5',
    receptorNombre: 'LOGISTICA Y CADENA DE SUMINISTRO DEL NORTE S.A. DE C.V.',
    concepto: 'SERVICIOS INTEGRALES DE ALMACENAJE Y MANIOBRAS DE CARGA',
    claveProdServ: '78141500',
    subtotal: 35000,
    iva: 5600,
    isrRet: 0,
    ivaRet: 0,
    tipoComprobante: 'I',
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    serie: 'FAC'
  },
  {
    dayOffset: 14,
    emisorRfc: '',
    emisorNombre: '',
    receptorRfc: 'GMO1102036L4',
    receptorNombre: 'GRUPO MANUFACTURERO DE OCCIDENTE S.A. DE C.V.',
    concepto: 'TRANSPORTE DE MATERIA PRIMA INDUSTRIAL RUTA INTERMUNICIPAL',
    claveProdServ: '78101802',
    subtotal: 62000,
    iva: 9920,
    isrRet: 0,
    ivaRet: 2480,
    tipoComprobante: 'I',
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    serie: 'FAC'
  },
  {
    dayOffset: 19,
    emisorRfc: '',
    emisorNombre: '',
    receptorRfc: 'CIA160510T89',
    receptorNombre: 'COMERCIALIZADORA INTERNACIONAL DE ALIMENTOS S.A. DE C.V.',
    concepto: 'FLETE REFRIGERADO GRADO ALIMENTICIO CON CADENA DE FRIO',
    claveProdServ: '78101801',
    subtotal: 78500,
    iva: 12560,
    isrRet: 0,
    ivaRet: 3140,
    tipoComprobante: 'I',
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    serie: 'FAC'
  },
  {
    dayOffset: 24,
    emisorRfc: '',
    emisorNombre: '',
    receptorRfc: 'OST1209307K1',
    receptorNombre: 'OPERADORA DE SUPERMERCADOS Y TIENDAS DEL CENTRO S.A.',
    concepto: 'DISTRIBUCION URBANA DE ALTA FRECUENCIA Y CONSOLIDACION',
    claveProdServ: '78101800',
    subtotal: 54000,
    iva: 8640,
    isrRet: 0,
    ivaRet: 2160,
    tipoComprobante: 'I',
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    serie: 'FAC'
  },
  {
    dayOffset: 29,
    emisorRfc: '',
    emisorNombre: '',
    receptorRfc: 'IMT0911043X2',
    receptorNombre: 'INDUSTRIAS METALICAS Y TRANSFORMADORAS S.A. DE C.V.',
    concepto: 'TRANSPORTE PESADO DE BOBINAS DE ACERO Y PERFILES METALICOS',
    claveProdServ: '78101802',
    subtotal: 92000,
    iva: 14720,
    isrRet: 0,
    ivaRet: 3680,
    tipoComprobante: 'I',
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    serie: 'FAC'
  }
];

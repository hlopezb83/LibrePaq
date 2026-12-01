export interface Cfdi40ValidationWarning {
  code: string;
  message: string;
}

const REGIMENES_GENERAL = [
  '601', '603', '606', '612', '620', '621', '622', '623', '624', '625', '626'
] as const;

const REGIMENES_PF_DEDUCCIONES = [
  '605', '606', '607', '608', '611', '612', '614', '615', '621', '625'
] as const;

const VALID_EXPORTACION = new Set(['01', '02', '03', '04']);

const ALL_REGIMENES_RECEPTOR = [
  '601', '603', '605', '606', '607', '608', '610', '611', '612', '614', '615',
  '616', '620', '621', '622', '623', '624', '625', '626'
] as const;

export const C_USO_CFDI: Readonly<
  Record<string, { description: string; regimenes: readonly string[] }>
> = {
  G01: { description: 'Adquisición de mercancías', regimenes: REGIMENES_GENERAL },
  G02: { description: 'Devoluciones, descuentos o bonificaciones', regimenes: REGIMENES_GENERAL },
  G03: { description: 'Gastos en general', regimenes: REGIMENES_GENERAL },
  I01: { description: 'Construcciones', regimenes: REGIMENES_GENERAL },
  I02: { description: 'Mobiliario y equipo de oficina por inversiones', regimenes: REGIMENES_GENERAL },
  I03: { description: 'Equipo de transporte', regimenes: REGIMENES_GENERAL },
  I04: { description: 'Equipo de cómputo y accesorios', regimenes: REGIMENES_GENERAL },
  I05: { description: 'Dados, troqueles, moldes, matrices y herramental', regimenes: REGIMENES_GENERAL },
  I06: { description: 'Comunicaciones telefónicas', regimenes: REGIMENES_GENERAL },
  I07: { description: 'Comunicaciones satelitales', regimenes: REGIMENES_GENERAL },
  I08: { description: 'Otra maquinaria y equipo', regimenes: REGIMENES_GENERAL },
  D01: { description: 'Honorarios médicos, dentales y gastos hospitalarios', regimenes: REGIMENES_PF_DEDUCCIONES },
  D02: { description: 'Gastos médicos por incapacidad o discapacidad', regimenes: REGIMENES_PF_DEDUCCIONES },
  D03: { description: 'Gastos funerales', regimenes: REGIMENES_PF_DEDUCCIONES },
  D04: { description: 'Donativos', regimenes: REGIMENES_PF_DEDUCCIONES },
  D05: { description: 'Intereses reales por créditos hipotecarios', regimenes: REGIMENES_PF_DEDUCCIONES },
  D06: { description: 'Aportaciones voluntarias al SAR', regimenes: REGIMENES_PF_DEDUCCIONES },
  D07: { description: 'Primas por seguros de gastos médicos', regimenes: REGIMENES_PF_DEDUCCIONES },
  D08: { description: 'Gastos de transportación escolar obligatoria', regimenes: REGIMENES_PF_DEDUCCIONES },
  D09: { description: 'Depósitos en cuentas para el ahorro / pensiones', regimenes: REGIMENES_PF_DEDUCCIONES },
  D10: { description: 'Pagos por servicios educativos (colegiaturas)', regimenes: REGIMENES_PF_DEDUCCIONES },
  S01: { description: 'Sin efectos fiscales', regimenes: ALL_REGIMENES_RECEPTOR },
  CP01: { description: 'Pagos', regimenes: ALL_REGIMENES_RECEPTOR },
  CN01: { description: 'Nómina', regimenes: ['605'] }
};

export const C_TASA_O_CUOTA_IVA: readonly string[] = ['0.160000', '0.080000', '0.000000'];

export function isValidSatTasaOCuota(tasa: string | number): boolean {
  const num = typeof tasa === 'number' ? tasa : Number.parseFloat(tasa);
  if (!Number.isFinite(num)) return false;
  return C_TASA_O_CUOTA_IVA.some((allowed) => Math.abs(Number.parseFloat(allowed) - num) < 0.000001);
}

export interface Cfdi40CrossCheckInput {
  tipoComprobante?: string;
  metodoPago?: string;
  formaPago?: string;
  usoCfdi?: string;
  receptorRfc?: string;
  regimenFiscalReceptor?: string;
  domicilioFiscalReceptor?: string;
  exportacion?: string;
  hasInformacionGlobal?: boolean;
}

/**
 * Validaciones cruzadas no bloqueantes CFDI 4.0 (Anexo 20 SAT):
 * - RegimenFiscalReceptor × UsoCFDI
 * - PPD ↔ FormaPago 99
 * - Factura Global (616 / S01 / XAXX010101000)
 */
export function validateCfdi40CrossChecks(
  input: Cfdi40CrossCheckInput
): Cfdi40ValidationWarning[] {
  const warnings: Cfdi40ValidationWarning[] = [];
  const uso = (input.usoCfdi ?? '').trim().toUpperCase();
  const regimen = (input.regimenFiscalReceptor ?? '').trim();
  const metodo = (input.metodoPago ?? '').trim().toUpperCase();
  const forma = (input.formaPago ?? '').trim();
  const tipo = (input.tipoComprobante ?? '').trim().toUpperCase();
  const rfcRec = (input.receptorRfc ?? '').trim().toUpperCase();
  const domicilio = (input.domicilioFiscalReceptor ?? '').trim();
  const exportacion = (input.exportacion ?? '').trim();

  if (domicilio && !/^\d{5}$/.test(domicilio)) {
    warnings.push({
      code: 'INVALID_DOMICILIO_FISCAL_RECEPTOR',
      message: `DomicilioFiscalReceptor "${domicilio}" debe ser un código postal de 5 dígitos.`
    });
  }

  if (exportacion && !VALID_EXPORTACION.has(exportacion)) {
    warnings.push({
      code: 'INVALID_EXPORTACION',
      message: `Exportacion "${exportacion}" no pertenece al catálogo c_Exportacion (01-04).`
    });
  }

  if (uso && regimen) {
    const entry = C_USO_CFDI[uso];
    if (!entry) {
      warnings.push({
        code: 'UNKNOWN_USO_CFDI',
        message: `UsoCFDI "${uso}" no pertenece al catálogo c_UsoCFDI del SAT.`
      });
    } else if (!entry.regimenes.includes(regimen)) {
      warnings.push({
        code: 'USO_CFDI_REGIMEN_MISMATCH',
        message: `UsoCFDI "${uso}" no es compatible con RegimenFiscalReceptor "${regimen}".`
      });
    }
  }

  const skipMetodoFormaCheck = tipo === 'N' || tipo === 'T' || tipo === 'P';
  if (!skipMetodoFormaCheck) {
    if (metodo === 'PPD' && forma && forma !== '99') {
      warnings.push({
        code: 'PPD_REQUIRES_FORMA_99',
        message: `Método de pago PPD requiere FormaPago "99" (Por definir), recibido "${forma}".`
      });
    } else if (metodo === 'PUE' && forma === '99') {
      warnings.push({
        code: 'FORMA_99_WITH_PUE',
        message: 'FormaPago "99" (Por definir) no debe usarse con Método de pago PUE.'
      });
    }
  }

  const isGlobal = Boolean(input.hasInformacionGlobal) || rfcRec === 'XAXX010101000';
  if (isGlobal) {
    if (regimen && regimen !== '616') {
      warnings.push({
        code: 'GLOBAL_REQUIRES_REGIMEN_616',
        message: `Factura Global / Público en General requiere RegimenFiscalReceptor "616", recibido "${regimen}".`
      });
    }
    if (uso && uso !== 'S01') {
      warnings.push({
        code: 'GLOBAL_REQUIRES_USO_S01',
        message: `Factura Global / Público en General requiere UsoCFDI "S01", recibido "${uso}".`
      });
    }
    if (input.hasInformacionGlobal && rfcRec && rfcRec !== 'XAXX010101000') {
      warnings.push({
        code: 'GLOBAL_REQUIRES_RFC_GENERICO',
        message: `InformacionGlobal requiere RFC receptor genérico "XAXX010101000", recibido "${rfcRec}".`
      });
    }
    if (rfcRec === 'XAXX010101000' && !input.hasInformacionGlobal && tipo !== 'P' && tipo !== 'T' && tipo !== 'N') {
      warnings.push({
        code: 'GLOBAL_REQUIRES_INFORMACION_GLOBAL',
        message: 'Factura Global (RFC receptor XAXX010101000) debe incluir nodo InformacionGlobal.'
      });
    }
  }

  return warnings;
}

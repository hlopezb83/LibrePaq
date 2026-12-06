import {
  assertSolicitudAttrsIfStrict,
  buildAnexo24SolicitudAttrs,
  truncXml,
  type Anexo24AuxOptions
} from './sat-anexo24-auxiliaries';
import {
  createUniqueSatPolizaIdResolver,
  isDomesticMexicanRfc,
  isForeignCurrency,
  isGastoSinCfdiComprobante,
  normalizeMetPago,
  resolveForeignTaxId,
  resolveMontoTotalMxn
} from './sat-anexo24-helpers';
import type { Company, Poliza, PolizaMovement } from './types';

const UUID_V4_LIKE_REGEX = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
const RFC_EXTRACT_REGEX = /[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}/i;
const GENERIC_RFC = 'XAXX010101000';

interface FolioCandidate {
  rawUuid: string;
  fallbackAmount: number;
  mov?: PolizaMovement;
}

/**
 * Generador XSD v1.3 para Auxiliar de Folios de Comprobantes (XF.xml):
 * AuxiliarFolios_1_3.xsd. Enriquecido con RFC de beneficiario, método de pago,
 * moneda/TipCamb, `MontoTotal` en MXN y TaxID de terceros extranjeros.
 */
export function buildAuxiliarFoliosXml(
  company: Company,
  year: number,
  period: number,
  polizas: readonly Poliza[],
  options?: Anexo24AuxOptions
): { filename: string; type: string; xml: string; warnings?: string[] } {
  const mes = Math.max(1, Math.min(12, period));
  const mesStr = String(mes).padStart(2, '0');
  const cleanRfc = (company.rfc || '').trim().toUpperCase();
  const safeRfc = truncXml(cleanRfc, 13);
  const solicitudAttrs = buildAnexo24SolicitudAttrs(options);
  assertSolicitudAttrsIfStrict(solicitudAttrs, options?.strictSolicitud);
  const { tipoSolicitud, reqSolicitudAttr } = solicitudAttrs;

  const warnings: string[] = [];
  const detNodes: string[] = [];
  const resolvePolId = createUniqueSatPolizaIdResolver();
  for (const p of polizas) {
    const polId = resolvePolId(p);
    const fecha = p.fecha ? p.fecha.slice(0, 10) : `${year}-${mesStr}-01`;
    const compNal: string[] = [];
    const compExt: string[] = [];
    const seenUuids = new Set<string>();
    let missingRfcWarned = false;

    const appendCfdiNode = ({ rawUuid: rawUuidInput, fallbackAmount, mov }: FolioCandidate) => {
      const rawUuid = rawUuidInput.trim();
      const upperUuid = rawUuid.toUpperCase();
      if (!upperUuid || seenUuids.has(upperUuid)) return;
      seenUuids.add(upperUuid);

      const cfdiInfo = options?.cfdiLookup?.get(upperUuid);
      const extractedRfc =
        mov?.concepto?.match(RFC_EXTRACT_REGEX)?.[0] || p.concepto?.match(RFC_EXTRACT_REGEX)?.[0];
      const explicitRfc =
        cfdiInfo?.rfcContraparte ||
        mov?.beneficiaryRfc ||
        mov?.rfcContraparte ||
        options?.counterpartRfc ||
        extractedRfc ||
        '';
      const rawRfc = (explicitRfc || GENERIC_RFC).trim().toUpperCase();
      const isOwnRfc = rawRfc === cleanRfc;
      // Mantener thirdPartyRfc sin escapar hasta la serialización final del atributo XML.
      const thirdPartyRfc = isOwnRfc ? GENERIC_RFC : rawRfc.slice(0, 13);
      if ((!explicitRfc || isOwnRfc) && !missingRfcWarned) {
        missingRfcWarned = true;
        warnings.push(`Póliza ${polId}: falta RFC de contraparte en XF; se usó ${GENERIC_RFC}.`);
      }

      const monedaRaw = (cfdiInfo?.moneda || mov?.cfdiMoneda || 'MXN').toUpperCase();
      const tcVal = cfdiInfo?.tipoCambio || mov?.cfdiTipoCambio || 1;
      const fxAttrs = isForeignCurrency(monedaRaw)
        ? ` Moneda="${truncXml(monedaRaw, 3)}" TipCamb="${tcVal.toFixed(4)}"`
        : '';
      const monto = resolveMontoTotalMxn({
        cfdiTotal: cfdiInfo?.total,
        movCfdiTotal: mov?.cfdiTotal,
        fallback: fallbackAmount,
        moneda: monedaRaw,
        tipoCambio: tcVal
      });

      if (UUID_V4_LIKE_REGEX.test(upperUuid)) {
        const rawMetPago = (cfdiInfo?.formaPago || mov?.paymentMethodSat || '').trim();
        const metPagoAttr = rawMetPago ? ` MetPagoAux="${normalizeMetPago(rawMetPago)}"` : '';
        compNal.push(
          `    <RepAux:ComprNal UUID_CFDI="${truncXml(upperUuid, 36)}" MontoTotal="${monto}" RFC="${truncXml(thirdPartyRfc, 13)}"${metPagoAttr}${fxAttrs}/>`
        );
      } else if (!isGastoSinCfdiComprobante(upperUuid, rawRfc)) {
        if (
          (isDomesticMexicanRfc(thirdPartyRfc) || isDomesticMexicanRfc(rawRfc)) &&
          !cfdiInfo?.idFiscal?.trim() &&
          !upperUuid.startsWith('EXT-')
        ) {
          warnings.push(
            `Póliza ${polId}: UUID "${rawUuid}" no tiene formato CFDI válido para RFC nacional ${thirdPartyRfc}; omitido de ComprNal/ComprExt.`
          );
          return;
        }
        const taxId = resolveForeignTaxId({
          rawRfc,
          thirdPartyRfc,
          cfdiIdFiscal: cfdiInfo?.idFiscal,
          cfdiEmisorNombre: cfdiInfo?.emisorNombre,
          movBeneficiaryName: mov?.beneficiaryName,
          movRfc: mov?.beneficiaryRfc || mov?.rfcContraparte,
          polizaConcepto: p.concepto,
          thirdParties: options?.thirdParties
        });
        compExt.push(
          `    <RepAux:ComprExt NumFactExt="${truncXml(rawUuid, 36)}" TaxID="${truncXml(taxId, 30)}" MontoTotal="${monto}"${fxAttrs}/>`
        );
      }
    };

    for (const m of p.movements || []) {
      const rawUuid = (m.cfdiUuid || p.cfdiUuid || '').trim();
      if (!rawUuid) continue;
      appendCfdiNode({ rawUuid, fallbackAmount: m.cargo > 0 ? m.cargo : m.abono, mov: m });
    }

    for (const rawHeaderUuid of [...(p.cfdiUuids || []), ...(p.cfdiUuid ? [p.cfdiUuid] : [])]) {
      if (!rawHeaderUuid) continue;
      appendCfdiNode({ rawUuid: rawHeaderUuid, fallbackAmount: p.totalCargos || p.totalAbonos || 0 });
    }

    // XSD v1.3: ComprNal* precede a ComprExt*; se concatenan sin perder ninguno.
    const compNodes = [...compNal, ...compExt];
    if (compNodes.length > 0) {
      detNodes.push(
        `  <RepAux:DetAuxFol NumUnIdenPol="${polId}" Fecha="${fecha}">\n${compNodes.join('\n')}\n  </RepAux:DetAuxFol>`
      );
    }
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<RepAux:RepAuxFol xmlns:RepAux="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarFolios" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarFolios http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/AuxiliarFolios/AuxiliarFolios_1_3.xsd" Version="1.3" RFC="${safeRfc}" Mes="${mesStr}" Anio="${year}" TipoSolicitud="${tipoSolicitud}"${reqSolicitudAttr}>
${detNodes.join('\n')}
</RepAux:RepAuxFol>`;

  return {
    filename: `${cleanRfc}${year}${mesStr}XF.xml`,
    type: 'Auxiliar de Folios Anexo 24 (1.3)',
    xml,
    ...(warnings.length > 0 ? { warnings } : {})
  };
}

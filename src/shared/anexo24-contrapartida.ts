import { truncXml, type SatSolicitudTipo } from './sat-anexo24-auxiliaries';
import type { Poliza, PolizaMovement, ThirdPartyRecord } from './types';

export interface Anexo24CfdiMetadata {
  total: number;
  rfcContraparte: string;
  moneda?: string;
  tipoCambio?: number;
  formaPago?: string;
  ctaDest?: string;
  bancoDestNal?: string;
  idFiscal?: string;
  emisorNombre?: string;
}

export interface SatAnexo24Options {
  tipoEnvio?: 'N' | 'C';
  fechaModBal?: string;
  balanzaLevel?: 'ALL' | 'N2';
  omitZeroAccounts?: boolean;
  counterpartRfc?: string;
  tipoSolicitud?: SatSolicitudTipo;
  numOrden?: string;
  numTramite?: string;
  strictSolicitud?: boolean;
  cfdiLookup?: ReadonlyMap<string, Anexo24CfdiMetadata>;
  thirdParties?: readonly ThirdPartyRecord[];
}

const RFC_EXTRACT_REGEX = /[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}/i;

export function resolveMovementCounterpart(
  companyRfc: string,
  poliza: Poliza,
  mov: PolizaMovement,
  options?: SatAnexo24Options,
  overrideUuid?: string
) {
  const rawUuid = (overrideUuid ?? mov.cfdiUuid ?? poliza.cfdiUuid ?? '').trim();
  const upperUuid = rawUuid.toUpperCase();
  const cfdiInfo = upperUuid ? options?.cfdiLookup?.get(upperUuid) : undefined;
  const extractedRfc =
    mov.concepto?.match(RFC_EXTRACT_REGEX)?.[0] ||
    poliza.concepto?.match(RFC_EXTRACT_REGEX)?.[0];
  const explicitRfc =
    cfdiInfo?.rfcContraparte ||
    mov.beneficiaryRfc ||
    mov.rfcContraparte ||
    options?.counterpartRfc ||
    extractedRfc ||
    '';
  const rawRfc = (explicitRfc || 'XAXX010101000').trim().toUpperCase();
  const matchesOwnCompany = rawRfc === companyRfc.toUpperCase();
  const missingCounterpartRfc = !explicitRfc || matchesOwnCompany;
  // Mantener thirdPartyRfc sin escapar hasta la serialización final del atributo XML.
  const thirdPartyRfc = matchesOwnCompany ? 'XAXX010101000' : rawRfc.slice(0, 13);

  const monedaRaw = (cfdiInfo?.moneda || mov.cfdiMoneda || 'MXN').toUpperCase();
  const tcVal = cfdiInfo?.tipoCambio || mov.cfdiTipoCambio || 1;
  const fxAttrs =
    monedaRaw !== 'MXN' && monedaRaw !== 'XXX'
      ? ` Moneda="${truncXml(monedaRaw, 3)}" TipCamb="${tcVal.toFixed(4)}"`
      : '';

  return {
    rawUuid,
    upperUuid,
    rawRfc,
    cfdiInfo,
    thirdPartyRfc,
    missingCounterpartRfc,
    monedaRaw,
    tcVal,
    fxAttrs
  };
}

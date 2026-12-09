import {
  buildSatConsultaCfdiSoapXml,
  extractSoapTagValue,
  normalizeValidacionEfos,
  parseSatCfdiSoapResponseXml,
  querySatCfdiStatusSoap as querySharedSatCfdiStatusSoap,
  type SatCfdiStatusQueryParams,
  type SatSoapFetchImpl
} from '../shared/sat-cfdi-status';
import type { SatCfdiStatusCheckResult } from '../shared/types';

/**
 * Cliente HTTP en vivo para consultar el Web Service SOAP del SAT (ConsultaCFDIService.svc),
 * inyectando `fetch` explícitamente sobre las funciones puras de `src/shared/sat-cfdi-status.ts`.
 */
export async function querySatCfdiStatusSoap(
  params: SatCfdiStatusQueryParams,
  fetchImpl?: SatSoapFetchImpl
): Promise<SatCfdiStatusCheckResult> {
  const activeFetch: SatSoapFetchImpl | undefined =
    fetchImpl ??
    (typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
      ? (url, init) => globalThis.fetch(url, init)
      : undefined);
  return querySharedSatCfdiStatusSoap(params, { fetchImpl: activeFetch });
}

export {
  buildSatConsultaCfdiSoapXml,
  extractSoapTagValue,
  normalizeValidacionEfos,
  parseSatCfdiSoapResponseXml,
  type SatCfdiStatusQueryParams
};

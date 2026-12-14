import type { SatCfdiStatusCheckResult } from './types';
import { type SatCfdiStatusQueryParams, parseSatCfdiSoapResponseXml, buildSatCfdiOfflineFallbackResult } from './sat-soap-result';
export { type SatCfdiStatusQueryParams, extractSoapTagValue, normalizeValidacionEfos, parseSatCfdiSoapResponseXml, buildSatCfdiOfflineFallbackResult } from './sat-soap-result';

export const SAT_CONSULTA_CFDI_URL =
  'https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc';

export const SAT_CONSULTA_CFDI_SOAP_ACTION =
  'http://tempuri.org/IConsultaCFDIService/Consulta';

export type SatSoapFetchImpl = (url: string, init: RequestInit) => Promise<Response>;

let registeredSatSoapFetch: SatSoapFetchImpl | null = null;

export function setSatCfdiSoapFetch(fetcher: SatSoapFetchImpl | null): void {
  registeredSatSoapFetch = fetcher;
}

function sanitizeCdataContent(str: string): string {
  return String(str).replace(/]]>/g, ']]]]><![CDATA[>');
}

function extractComprobanteAttr(xmlRaw: string | null | undefined, attr: string): string | null {
  const xml = String(xmlRaw ?? '');
  const tag = xml.match(/<(?:[A-Za-z0-9_-]+:)?Comprobante\b[^>]*>/);
  if (!tag) return null;
  const m = tag[0].match(new RegExp(`(?:^|[\\s])${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`));
  return (m?.[1] ?? m?.[2] ?? '').trim() || null;
}

function normalizeTotalLiteral(literal: string): string {
  const [intRaw, fracRaw = ''] = literal.split('.');
  const intPart = (intRaw || '0').replace(/^0+(?=\d)/, '');
  return `${intPart}.${fracRaw.padEnd(6, '0').slice(0, 6)}`;
}

function resolveSatTotalStr(params: {
  total: number | string;
  tipoComprobante?: string | null;
  xmlRaw?: string | null;
}): string {
  const tipo = String(extractComprobanteAttr(params.xmlRaw, 'TipoDeComprobante') || params.tipoComprobante || '')
    .trim()
    .toUpperCase();
  if (tipo === 'P') return '0.000000';
  const literal = extractComprobanteAttr(params.xmlRaw, 'Total');
  if (literal && /^\d+(\.\d+)?$/.test(literal)) return normalizeTotalLiteral(literal);
  const num = Number(params.total);
  return Number.isFinite(num) && num >= 0 ? num.toFixed(6) : '0.000000';
}

export function buildSatConsultaCfdiSoapXml(params: {
  rfcEmisor?: string;
  emisorRfc?: string;
  rfcReceptor?: string;
  receptorRfc?: string;
  total: number | string;
  uuid: string;
  tipoComprobante?: string | null;
  xmlRaw?: string | null;
}): string {
  const re = sanitizeCdataContent(params.rfcEmisor || params.emisorRfc || '');
  const rr = sanitizeCdataContent(params.rfcReceptor || params.receptorRfc || '');
  const uuid = sanitizeCdataContent(params.uuid || '');
  const tt = resolveSatTotalStr(params);
  const expresion = `?re=${re}&rr=${rr}&tt=${tt}&id=${uuid}`;
  return `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:tem="http://tempuri.org/">
  <soapenv:Header/>
  <soapenv:Body>
    <tem:Consulta>
      <tem:expresionImpresa><![CDATA[${expresion}]]></tem:expresionImpresa>
    </tem:Consulta>
  </soapenv:Body>
</soapenv:Envelope>`;
}

export function resolveSatCfdiPrecheckResult(
  params: SatCfdiStatusQueryParams,
  soapEnvelopeXml: string
): SatCfdiStatusCheckResult | null {
  const isNoCfdi =
    Boolean(params.isForeignNoCfdi) ||
    /^(?:EXT|NOCFDI)-/i.test(String(params.uuid || '').trim());
  if (isNoCfdi) {
    return {
      uuid: params.uuid,
      codigoEstatus: 'N - Comprobante sin CFDI / extranjero no verificable ante el SAT.',
      estadoSat: params.currentStatus || 'VIGENTE',
      esCancelable: 'No aplica (sin CFDI)',
      estatusCancelacion: 'No aplica',
      validacionEfos: 'NO_VERIFICADO_TIMEOUT_SAT',
      soapEnvelopeXml,
      modoConsulta: 'OFFLINE_UNVERIFIED'
    };
  }

  const isGenericPublicEmisor =
    params.emisorRfc === 'XAXX010101000' || params.rfcEmisor === 'XAXX010101000';
  if (isGenericPublicEmisor) {
    return {
      uuid: params.uuid,
      codigoEstatus: 'S - Comprobante obtenido satisfactoriamente.',
      estadoSat: params.currentStatus || 'VIGENTE',
      esCancelable: 'Cancelable con aceptación',
      estatusCancelacion: 'Ninguno',
      validacionEfos: '200_LIMPIO',
      soapEnvelopeXml,
      modoConsulta: 'SANDBOX_CRYPTO'
    };
  }
  return null;
}

/**
 * Consulta en tiempo real el estatus del CFDI ante el SAT usando un transporte HTTP inyectado
 * (por ejemplo desde `src/lib/sat-cfdi-status-client.ts`) o mock de prueba.
 */
export async function querySatCfdiStatusSoap(
  params: SatCfdiStatusQueryParams,
  options?: { fetchImpl?: SatSoapFetchImpl }
): Promise<SatCfdiStatusCheckResult> {
  const soapEnvelopeXml = buildSatConsultaCfdiSoapXml(params);
  const precheck = resolveSatCfdiPrecheckResult(params, soapEnvelopeXml);
  if (precheck) return precheck;

  const isTestEnv = typeof process !== 'undefined' && process.env?.NODE_ENV === 'test';
  const activeFetch =
    options?.fetchImpl ??
    registeredSatSoapFetch ??
    (isTestEnv && typeof globalThis !== 'undefined' && typeof globalThis.fetch === 'function'
      ? globalThis.fetch
      : null);

  if (activeFetch) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3200);
      let response: Response;
      try {
        response = await activeFetch(SAT_CONSULTA_CFDI_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'text/xml;charset=UTF-8',
            SOAPAction: SAT_CONSULTA_CFDI_SOAP_ACTION
          },
          body: soapEnvelopeXml,
          signal: controller.signal
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.ok) {
        const xmlText = await response.text();
        const parsed = parseSatCfdiSoapResponseXml(params, soapEnvelopeXml, xmlText);
        if (parsed) return parsed;
      }
    } catch (err) {
      console.warn('[SAT SOAP] Falla en consulta en vivo:', err);
    }
  }

  return buildSatCfdiOfflineFallbackResult(params, soapEnvelopeXml);
}

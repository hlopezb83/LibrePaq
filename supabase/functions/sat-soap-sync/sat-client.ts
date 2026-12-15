import type { SupabaseClient as JsSupabaseClient } from 'jsr:@supabase/supabase-js@2';
import { jsonResponse } from '../_shared/admin-edge-auth.ts';
import {
  extractSoapFault,
  extractSoapTagText,
  findFirstXmlNode,
  getXmlAttr,
  parseSoapXmlDocument
} from '../_shared/soap-xml-parser.ts';
import {
  buildSatAutenticaSoapXml,
  decryptPrivateKeyIfNeeded,
  FielDecryptionError
} from './crypto-helpers.ts';

export { jsonResponse };

// deno-lint-ignore no-explicit-any
export type SupabaseClient = JsSupabaseClient<any>;

export interface SatRequestRecordDto {
  id: string;
  companyId: string;
  idSolicitudSat: string;
  tipoSolicitud: 'RECIBIDOS' | 'EMITIDOS';
  fechaInicial: string;
  fechaFinal: string;
  estadoSolicitud: 'ACEPTADA' | 'TERMINADA';
  codigoEstadoSat: string;
  mensajeSat: string;
  idPaqueteSat: string | null;
  cfdisDescargados: number;
  modoEjecucion: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  soapRequestXml: string;
  soapResponseXml: string;
  createdAt: string;
}

export function parseSatSolicitaXmlResponse(xmlText: string): {
  idSolicitud: string | null;
  codEstatus: string | null;
  mensaje: string | null;
  fault: { code: string | null; message: string | null } | null;
} {
  const doc = parseSoapXmlDocument(xmlText);
  const fault = extractSoapFault(doc);
  if (fault) {
    return { idSolicitud: null, codEstatus: null, mensaje: null, fault: { code: fault.code, message: fault.message } };
  }
  const resultNode =
    findFirstXmlNode(doc, 'SolicitaDescargaEmitidosResult') ??
    findFirstXmlNode(doc, 'SolicitaDescargaRecibidosResult') ??
    findFirstXmlNode(doc, 'SolicitaDescargaResult');
  return {
    idSolicitud: getXmlAttr(resultNode, 'IdSolicitud')?.trim() || null,
    codEstatus: getXmlAttr(resultNode, 'CodEstatus'),
    mensaje: getXmlAttr(resultNode, 'Mensaje'),
    fault: null
  };
}

export interface SatRequestPayload {
  action?: 'store-fiel' | 'solicita-descarga' | 'verifica-descarga' | 'cron-sweep' | 'cron-enqueue-auto-sync' | 'update-auto-sync';
  companyId: string;
  maxCompanies?: number;
  autoSyncEnabled?: boolean;
  autoSyncFrequency?: 'WEEKLY' | 'BIWEEKLY' | 'DAILY';
  passphrase?: string;
  cerBase64?: string;
  keyBase64?: string;
  companyRfc?: string;
  companyName?: string;
  tipoSolicitud?: 'RECIBIDOS' | 'EMITIDOS' | 'AMBOS';
  fechaInicial?: string;
  fechaFinal?: string;
  modoEjecucion?: 'SAT_LIVE' | 'SANDBOX_CRYPTO';
  idSolicitudSat?: string;
}

export async function getSatAuthToken(cerBase64: string, privateKeyPem: string): Promise<string> {
  const { soapXml } = buildSatAutenticaSoapXml({
    certificateBase64: cerBase64,
    privateKeyPem
  });

  const res = await fetch(
    'https://cfdidescargamasivasolicitud.clouda.sat.gob.mx/Autenticacion/Autenticacion.svc',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml;charset=UTF-8',
        SOAPAction: 'http://DescargaMasivaTerceros.gob.mx/IAutenticacion/Autentica'
      },
      body: soapXml,
      signal: AbortSignal.timeout(9000)
    }
  );

  if (!res.ok) {
    throw new Error(`Error HTTP ${res.status} al autenticar con el SAT.`);
  }

  const text = await res.text();
  const doc = parseSoapXmlDocument(text);
  const fault = extractSoapFault(doc);
  if (fault) {
    const codeSuffix = fault.code ? ` (${fault.code})` : '';
    throw new Error(`Falla SOAP del SAT al autenticar${codeSuffix}.`);
  }
  const token = extractSoapTagText(doc, 'AutenticaResult');
  if (!token) {
    throw new Error('El SAT no devolvió un token de sesión válido.');
  }

  return token;
}

export async function resolveCompanyFielCredentials(
  supabase: SupabaseClient,
  companyId: string,
  initialRfc = ''
): Promise<{
  cerBase64: string;
  privateKeyPem: string;
  companyRfc: string;
  rfcMismatch: boolean;
  decryptionError?: string;
}> {
  let cerBase64 = '';
  let privateKeyPem = '';
  let decryptionError: string | undefined;

  const { data: creds, error: credentialError } = await supabase
    .from('fiel_credentials')
    .select('cer_base64, private_key_pem, rfc_titular')
    .eq('company_id', companyId)
    .maybeSingle<{ cer_base64?: string | null; private_key_pem?: string | null; rfc_titular?: string | null }>();

  const { data: comp, error: companyError } = await supabase
    .from('companies')
    .select('rfc')
    .eq('id', companyId)
    .maybeSingle<{ rfc?: string | null }>();

  if (credentialError || companyError) throw new Error('No se pudo consultar la e.firma de la empresa.');
  const dbCompanyRfc = String(comp?.rfc || '').trim().toUpperCase();
  const fielRfc = String(creds?.rfc_titular || '').trim().toUpperCase();

  // P0-02: la e.firma almacenada debe pertenecer al RFC de la empresa.
  const rfcMismatch = Boolean(creds && dbCompanyRfc && fielRfc !== dbCompanyRfc);

  if (creds && !rfcMismatch) {
    cerBase64 = creds.cer_base64 || '';
    if (creds.private_key_pem) {
      try {
        privateKeyPem = await decryptPrivateKeyIfNeeded(creds.private_key_pem);
      } catch (err) {
        if (err instanceof FielDecryptionError) {
          decryptionError = err.message;
        } else {
          throw err;
        }
      }
    }
  }

  const companyRfc = dbCompanyRfc || fielRfc || initialRfc;

  return { cerBase64, privateKeyPem, companyRfc, rfcMismatch, decryptionError };
}

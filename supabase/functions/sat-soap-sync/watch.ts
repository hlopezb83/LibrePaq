import type { SupabaseClient } from './sat-client.ts';
import { metadataTick } from './watch-metadata.ts';
import { buildConsultaCfdiSoapEnvelope, parseSatStatusSoapResponse, resolveSatTotalLiteral } from '../sat-status-verify/verify-helpers.ts';

interface WatchItem {
  doc: string; company_id: string; uuid: string; lease: string;
  emisor: string; receptor: string; tipo: string; total: number; xml_raw: string | null;
}

export async function queryStatus(item: WatchItem, send: typeof fetch = fetch) {
  if (!item.emisor?.trim() || !item.receptor?.trim()) return { error: 'invalid' };
  const body = buildConsultaCfdiSoapEnvelope({
    emisorRfc: item.emisor, receptorRfc: item.receptor, uuid: item.uuid,
    total: resolveSatTotalLiteral({ xmlRaw: item.xml_raw, tipoComprobante: item.tipo, fallbackTotal: item.total })
  });
  try {
    const result = await send('https://consultaqr.facturaelectronica.sat.gob.mx/ConsultaCFDIService.svc', {
      method: 'POST', body, signal: AbortSignal.timeout(7000),
      headers: { 'Content-Type': 'text/xml;charset=UTF-8', SOAPAction: 'http://tempuri.org/IConsultaCFDIService/Consulta' }
    });
    if (!result.ok) return { error: [429, 503].includes(result.status) ? 'saturated' : 'transport' };
    const sat = parseSatStatusSoapResponse(await result.text());
    const status = sat.estado?.trim().toUpperCase();
    if (sat.fault || !/^S\s*-/i.test(sat.codigoEstatus || '') ||
        (status !== 'CANCELADO' && status !== 'VIGENTE')) return { error: 'inconclusive' };
    return { status, cancellation: sat.estatusCancelacion, cancelable: sat.esCancelable };
  } catch (err) {
    return { error: err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'transport' };
  }
}

export async function watchTick(db: SupabaseClient) {
  let verified = 0;
  let retry = 0;
  const deadline = Date.now() + 36000;
  while (Date.now() < deadline) {
    const claim = await db.rpc('sat_claim_check');
    if (claim.error) throw Error('sat_claim_check');
    const item: WatchItem | undefined = claim.data?.[0];
    if (!item) break;
    const start = Date.now();
    const result = await queryStatus(item);
    const saved = await db.rpc('sat_finish_check', {
      p_company: item.company_id, p_doc: item.doc, p_lease: item.lease, p_result: result
    });
    if (saved.error) throw Error('sat_finish_check');
    if (saved.data) verified++;
    else retry++;
    if (result.error === 'saturated') break;
    const delay = 1010 - (Date.now() - start);
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
  }
  return { verified, retry };
}

export async function revalidate(db: SupabaseClient) {
  const [meta, checks] = await Promise.allSettled([metadataTick(db), watchTick(db)]);
  if (meta.status === 'rejected' || checks.status === 'rejected') throw Error('Falló la cola de verificación SAT.');
  return { metadata: meta.value, ...checks.value };
}

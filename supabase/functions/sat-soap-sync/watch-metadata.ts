import { Buffer } from 'node:buffer';
import { fflateMod, extractSatPaqueteBase64 } from './package-ingest.ts';
import { getTodayMexicoIso } from './auto-sync-pure.ts';
import { getSatAuthToken, resolveCompanyFielCredentials, parseSatSolicitaXmlResponse, type SupabaseClient } from './sat-client.ts';
import { parseSatVerificaXmlResponse } from './verifica-outcome.ts';
import { buildSatDescargaPaqueteSoapXml, buildSatSolicitaDescargaSoapXml, buildSatVerificaDescargaSoapXml } from './soap-envelopes.ts';

type Direction = 'EMITIDOS' | 'RECIBIDOS';
type MetadataJob = {
  id: string; lease: string; company_id: string; direction: Direction; year: number;
  ticket: string | null; packages: string[] | null; started_at: string | null; attempts: number;
};
const idPattern = /^[A-F0-9]{8}(?:-[A-F0-9]{4}){3}-[A-F0-9]{12}$/;
const minutes = (m: number) => new Date(Date.now() + m * 60000).toISOString();

// El SAT entrega TXT separados por ~. Ni la ausencia de una fila ni un paquete vacío
// demuestran cancelación. No conservar nombres, RFC ni importes en la cola.
export function metadataRows(bytes: Uint8Array, direction: Direction, rfc: string) {
  const found = new Map<string, string>();
  let size = 0;
  const files = fflateMod.unzipSync(bytes, { filter(file) {
    if (!file.name.toLowerCase().endsWith('.txt')) return false;
    size += file.originalSize;
    if (size > 16 * 1024 * 1024) throw Error('metadata_size');
    return true;
  } });
  for (const content of Object.values(files)) {
    const [header = '', ...lines] = new TextDecoder().decode(content).trim().split(/\r?\n/);
    const keys = header.toLowerCase().split('~').map(v => v.trim());
    const id = keys.indexOf('uuid');
    const issuer = keys.indexOf(direction === 'EMITIDOS' ? 'rfcemisor' : 'rfcreceptor');
    const state = keys.indexOf('estatus');
    if (Math.min(id, issuer, state) < 0) throw Error('metadata_header');
    for (const line of lines) {
      if (!line.trim()) continue;
      const fields = line.split('~');
      const uuid = fields[id]?.trim().toUpperCase();
      const raw = fields[state]?.trim().toUpperCase();
      const status = raw === '1' || raw === 'VIGENTE' ? 'VIGENTE'
        : raw === '0' || raw === 'CANCELADO' ? 'CANCELADO' : null;
      if (!uuid || fields.length !== keys.length || !idPattern.test(uuid) || !status ||
          fields[issuer]?.trim().toUpperCase() !== rfc ||
          (found.has(uuid) && found.get(uuid) !== status)) throw Error('metadata_invalid');
      found.set(uuid, status);
    }
  }
  if (!found.size) throw Error('metadata_empty');
  return Array.from(found, ([uuid, status]) => ({ uuid, status }));
}

async function post(service: string, method: string, body: string, auth: string) {
  const base = service === 'DescargaMasivaService' ? 'cfdidescargamasiva' : 'cfdidescargamasivasolicitud';
  const response = await fetch('https://' + base + '.clouda.sat.gob.mx/' + service + '.svc', {
    method: 'POST', body, signal: AbortSignal.timeout(14000),
    headers: { 'Content-Type': 'text/xml;charset=UTF-8', Authorization: auth,
      SOAPAction: 'http://DescargaMasivaTerceros.sat.gob.mx/' + method }
  });
  if (!response.ok) throw Error('sat_http');
  return response.text();
}

// Avanzar una sola etapa por turno. Los paquetes confirmados se retiran individualmente.
async function advance(db: SupabaseClient, job: MetadataJob) {
  const { cerBase64, privateKeyPem, rfcMismatch, companyRfc } = await resolveCompanyFielCredentials(db, job.company_id);
  if (rfcMismatch || !companyRfc || !cerBase64 || !privateKeyPem) throw Error('fiel');
  const value = await getSatAuthToken(cerBase64, privateKeyPem);
  const auth = value.startsWith('WRAP') ? value : 'WRAP access_token="' + value + '"';
  const identity = { rfcSolicitante: companyRfc, certificateBase64: cerBase64, privateKeyPem };
  const today = getTodayMexicoIso();
  const finish = { ticket: null, packages: null, started_at: null,
    due: minutes(job.year === Number(today.slice(0, 4)) ? 1440 : 10080) };
  if (!job.ticket) {
    const started_at = new Date().toISOString();
    const { soapXml } = buildSatSolicitaDescargaSoapXml({ ...identity, tipoSolicitud: job.direction,
      metadata: true, fechaInicial: job.year + '-01-01', fechaFinal: job.year < Number(today.slice(0, 4)) ? job.year + '-12-31' : today });
    const action = job.direction === 'EMITIDOS' ? 'SolicitaDescargaEmitidos' : 'SolicitaDescargaRecibidos';
    const res = parseSatSolicitaXmlResponse(await post('SolicitaDescargaService',
      'ISolicitaDescargaService/' + action, soapXml, auth));
    if (!res.fault && res.codEstatus === '5004') return finish;
    if (res.fault || res.codEstatus !== '5000' || !res.idSolicitud) throw Error('request');
    return { ticket: res.idSolicitud, started_at, due: minutes(3) };
  }
  if (!job.packages?.length) {
    const { soapXml } = buildSatVerificaDescargaSoapXml({ ...identity, idSolicitudSat: job.ticket });
    const check = parseSatVerificaXmlResponse(await post('VerificaSolicitudDescargaService',
      'IVerificaSolicitudDescargaService/VerificaSolicitudDescarga', soapXml, auth));
    if (check.faultDetected) throw Error('verify');
    if (check.codigoEstadoSol === '5004' || check.codEstatus === '5004') return finish;
    if (check.codEstatus !== '5000') throw Error('verify');
    if (['1', '2'].includes(check.estadoSol)) return { due: minutes(5) };
    if (check.estadoSol !== '3' || !check.idsPaquetes.length) throw Error('packages');
    return { packages: check.idsPaquetes, due: minutes(0) };
  }
  const [next, ...rest] = job.packages;
  if (!next) throw Error('package_id');
  const { soapXml } = buildSatDescargaPaqueteSoapXml({ ...identity, idPaqueteSat: next });
  const zip = extractSatPaqueteBase64(await post('DescargaMasivaService',
    'IDescargaMasivaTercerosService/Descargar', soapXml, auth));
  if (!zip || zip.length > 24000000) throw Error('package');
  const rows = metadataRows(Buffer.from(zip, 'base64'), job.direction, companyRfc);
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await db.rpc('sat_apply_metadata', {
      p_job: job.id, p_lease: job.lease, p_rows: rows.slice(i, i + 1000)
    });
    if (error) throw Error('apply');
  }
  return rest.length ? { packages: rest, due: minutes(0) } : finish;
}

export async function metadataTick(db: SupabaseClient) {
  const claim = await db.rpc('sat_claim_meta');
  if (claim.error) throw Error('sat_claim_meta');
  const job: MetadataJob | undefined = claim.data?.[0];
  if (!job) return 'idle';
  let patch;
  try {
    if (job.started_at && Date.parse(job.started_at) < Date.now() - 48 * 3600000) throw Error('expired');
    patch = { ...await advance(db, job), attempts: 0, last_error: null };
  } catch {
    const tries = job.attempts + 1;
    patch = { attempts: tries, last_error: 'metadata_retry', due: minutes(Math.min(360, 5 * 2 ** Math.min(tries, 7))),
      ...(tries >= 4 || (job.started_at && Date.parse(job.started_at) < Date.now() - 48 * 3600000)
        ? { ticket: null, packages: null, started_at: null } : {}) };
  }
  const { error } = await db.from('sat_meta_jobs').update({ ...patch, lease: null })
    .eq('id', job.id).eq('lease', job.lease).select('id').single();
  if (error) throw Error('sat_save_meta');
  return patch.last_error ? 'retry' : 'ok';
}

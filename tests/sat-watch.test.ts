import { expect, test } from 'bun:test';
import { generateKeyPairSync } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import { metadataRows, metadataTick } from '../supabase/functions/sat-soap-sync/watch-metadata';
import { queryStatus, watchTick } from '../supabase/functions/sat-soap-sync/watch';
import { buildSatSolicitaDescargaSoapXml } from '../supabase/functions/sat-soap-sync/soap-envelopes';

const rfc = 'XEXX010101001';
const ids = Array.from({length: 8}, (_, i) => 'abcdef01-0000-4000-8000-000000000' + (137 + i));
const txt = 'Uuid~RfcEmisor~RfcReceptor~Estatus~FechaCancelacion\r\n' +
  ids.map(u => u + '~' + rfc + '~AAA010101AAA~0~2026-12-07').join('\r\n');
const zip = (t: string) => zipSync({ 'meta.TXT': strToU8(t) });
const identity = { certificateBase64: 'TEST', privateKeyPem: generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
const rep = { doc: 'rep', company_id: 'qa', uuid: ids[0]!, lease: 'test', emisor: rfc, receptor: 'AAA010101AAA',
  tipo: 'P', total: 500, xml_raw: '<Comprobante TipoDeComprobante="P" Total="0"/>' };
const response = (state: string, code = 'S - Comprobante obtenido') =>
  '<s:Envelope><s:Body><ConsultaResult><a:Estado>' + state + '</a:Estado><a:CodigoEstatus>' + code +
  '</a:CodigoEstatus><a:EstatusCancelacion>Cancelado sin aceptación</a:EstatusCancelacion></ConsultaResult></s:Body></s:Envelope>';

test('metadatos para emitidos y recibidos, sin cambiar la solicitud ordinaria de XML', () => {
  for (const tipoSolicitud of ['EMITIDOS', 'RECIBIDOS'] as const) {
    const params = { ...identity, rfcSolicitante: rfc, tipoSolicitud, fechaInicial: '2026-01-01', fechaFinal: '2026-12-16' };
    const xml = buildSatSolicitaDescargaSoapXml(params).soapXml;
    expect(xml).toContain('TipoSolicitud="CFDI"');
    expect(xml).toContain('EstadoComprobante="Vigente"');
    const meta = buildSatSolicitaDescargaSoapXml({ ...params, metadata: true }).soapXml;
    expect(meta).toContain('TipoSolicitud="Metadata"');
    expect(meta).toContain('EstadoComprobante="Todos"');
  }
});

test('TXT por empresa y sentido, sin duplicar ni inferir estados ambiguos', () => {
  expect(metadataRows(zip(txt), 'EMITIDOS', rfc)).toEqual(ids.map(u => ({ uuid: u.toUpperCase(), status: 'CANCELADO' })));
  expect(metadataRows(zip(txt.replaceAll('~0~', '~1~')), 'RECIBIDOS', 'AAA010101AAA')[0]?.status).toBe('VIGENTE');
  expect(() => metadataRows(zip(txt), 'RECIBIDOS', rfc)).toThrow();
  expect(() => metadataRows(zip(txt.replace('~0~', '~?~')), 'EMITIDOS', rfc)).toThrow();
  expect(() => metadataRows(zip(txt + '\n' + txt.split('\r\n')[1]!.replace('~0~','~1~')), 'EMITIDOS', rfc)).toThrow();
  expect(() => metadataRows(zip('incompleto'), 'EMITIDOS', rfc)).toThrow();
});

test('un REP consulta total fiscal cero y sólo un resultado concluyente permite actualizar', async () => {
  for (const uuid of ids) {
    let posted = '';
    const result = await queryStatus({ ...rep, uuid }, (async (_url: string, init?: RequestInit) => {
      posted = String(init?.body);
      return new Response(response('Cancelado'));
    }) as unknown as typeof fetch);
    expect(posted).toContain('&tt=0.000000&id=' + uuid.toUpperCase());
    expect(result.status).toBe('CANCELADO');
  }
  for (const xml of [response('Vigente', 'N - 601'), response('No Encontrado'), response('No vigente'),
    '<Fault><faultstring>Servicio caído</faultstring></Fault>']) {
    const result = await queryStatus(rep, (async () => new Response(xml)) as unknown as typeof fetch);
    expect(result.status).toBeUndefined();
  }
  const timeout = await queryStatus(rep, (async () => { throw new DOMException('timeout', 'TimeoutError'); }) as unknown as typeof fetch);
  expect(timeout.error).toBe('timeout');
});

test('el cron detiene el lote ante saturación sin asignar estatus', async () => {
  const saved = globalThis.fetch;
  const calls: string[] = [];
  let last;
  try {
    globalThis.fetch = (async () => new Response(null, { status: 429 })) as unknown as typeof fetch;
    const db = { rpc(name: string, args: unknown) {
      calls.push(name);
      last = args;
      return { data: name === 'sat_claim_check' ? [rep] : false };
    } };
    expect(await watchTick(db as unknown as Parameters<typeof watchTick>[0])).toEqual({ verified: 0, retry: 1 });
    expect(calls).toEqual(['sat_claim_check', 'sat_finish_check']);
    expect(last).toMatchObject({ p_company:'qa', p_doc:'rep', p_result: { error: 'saturated' } });
  } finally { globalThis.fetch = saved; }
});

test('solicitud, verificación, descarga y aplicación reanudable sin salida al SAT', async () => {
  const job = { id: 'job', company_id:'qa', direction:'EMITIDOS', year:2026, attempts:0 };
  const applied: unknown[] = [];
  const db = {
    rpc(name: string, args: unknown) {
      if (name === 'sat_apply_metadata') applied.push(args);
      return { data: [{ ...job, lease:'active' }] };
    },
    from(name: string) {
      return {
        update(patch: object) { Object.assign(job,patch); return this; },
        eq() { return this; }, select() { return this; }, single() { return { data: job }; },
        maybeSingle() { return { data: name === 'companies' ? { rfc } :
          { rfc_titular:rfc,cer_base64:'TEST',private_key_pem:identity.privateKeyPem } }; }
      };
    }
  };
  const saved = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = (async (url: string) => {
      calls++;
      const name = String(url);
      if (name.endsWith('Autenticacion.svc')) return new Response('<AutenticaResult>fake</AutenticaResult>');
      if (name.endsWith('SolicitaDescargaService.svc')) return new Response('<SolicitaDescargaEmitidosResult CodEstatus="5000" IdSolicitud="A"/>');
      if (name.endsWith('VerificaSolicitudDescargaService.svc')) return new Response(
        '<VerificaSolicitudDescargaResult EstadoSolicitud="3" NumeroCFDIs="8" CodEstatus="5000"><IdsPaquetes>zip1</IdsPaquetes></VerificaSolicitudDescargaResult>');
      if (name.endsWith('DescargaMasivaService.svc')) return new Response('<Paquete>' + Buffer.from(zip(txt)).toString('base64') + '</Paquete>');
      throw Error('unexpected request');
    }) as unknown as typeof fetch;
    for (let step = 0; step < 3; step++) {
      expect(await metadataTick(db as unknown as Parameters<typeof metadataTick>[0])).toBe('ok');
    }
    expect(calls).toBe(6);
    expect(applied).toEqual([{ p_job: 'job', p_lease:'active', p_rows: metadataRows(zip(txt),'EMITIDOS',rfc) }]);
    expect(job).toMatchObject({ packages:null, ticket:null, attempts:0 });
  } finally { globalThis.fetch = saved; }
});

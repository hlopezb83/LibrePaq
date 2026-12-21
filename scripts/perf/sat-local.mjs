// Usar exclusivamente el gateway desechable del laboratorio local de LibrePaq.
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { createClient } from '@supabase/supabase-js';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { ingestSatPackage } from '../../supabase/functions/sat-soap-sync/package-ingest.ts';
import { parseCfdiFull } from '../../supabase/functions/sat-soap-sync/cfdi-full-parser.ts';

assert.match(process.env.PUENTE_DIRECT_REPLAY_ID || '', /^replay-[0-9a-f]{32}$/);
const key = process.env.PERF_LOCAL_KEY;
assert(key && JSON.parse(Buffer.from(key.split('.')[1],'base64url')).iss === 'supabase-demo');
const host = 'http://127.0.0.1:56892';
const original = globalThis.fetch;
let soap, stats;
globalThis.fetch = async (url, opts) => {
  const address = new URL(url instanceof Request ? url.url : String(url));
  if (address.pathname.endsWith('/DescargaMasivaService.svc')) return new Response(soap);
  assert.equal(address.origin, host);
  const start = performance.now();
  const response = await original(url,opts);
  const phase = address.pathname.endsWith('/erp_existing_uuids') || address.searchParams.has('uuid')
    ? 'lookup' : opts?.method === 'POST' ? 'writes' : 'validation';
  stats[phase] += performance.now() - start;
  stats.calls++;
  stats.bytes += Number(response.headers.get('content-length') || 0);
  return response;
};
const supabase = createClient(host,key,{auth:{persistSession:false,autoRefreshToken:false}});
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const companyId='perf_sat_local';
const config = {supabase, companyId, companyRfc:'OPE280101AA1', idPaq:'LOCAL',
  cerBase64:'VEVTVA==', privateKeyPem:privateKey.export({type:'pkcs8',format:'pem'}),authHeader:'demo'};
for (const n of [50,100,2500]) {
  for (let round=1; round<=Number(process.argv[2]||3); round++) {
    const files={};
    for (let i=0; i<n; i++) {
      const uuid=randomUUID().toUpperCase();
      files[i+'.xml']=strToU8(`<?xml version="1.0" encoding="utf-8"?><cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-10-15T12:00:00" TipoDeComprobante="I" SubTotal="100" Total="116" Moneda="MXN"><cfdi:Emisor Rfc="OPE280101AA1" Nombre="Emisor"/><cfdi:Receptor Rfc="CLI010101AA1" Nombre="Cliente"/><cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Cantidad="1" ClaveUnidad="ACT" Descripcion="Serv" ValorUnitario="100" Importe="100"/></cfdi:Conceptos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${uuid}" FechaTimbrado="2026-10-15T12:01:00"/></cfdi:Complemento></cfdi:Comprobante>`);
    }
    const bytes=zipSync(files,{level:3});
    soap='<s:Envelope><Paquete>'+Buffer.from(bytes).toString('base64')+'</Paquete></s:Envelope>';
    const started=performance.now();
    const plain=unzipSync(bytes);
    const extracted=performance.now();
    const decoder=new TextDecoder();
    for(const data of Object.values(plain))assert(parseCfdiFull(decoder.decode(data))?.uuid);
    const parse=performance.now()-extracted;
    for (const retry of [false,true]) {
      Bun.gc(true);
      stats={validation:0,lookup:0,writes:0,calls:0,bytes:0};
      const start=performance.now();
      const result=await ingestSatPackage(config);
      const ms=performance.now()-start;
      assert.equal(result.totalParsed,n);
      assert.equal(result.insertedCount,retry?0:n);
      assert.equal(result.skippedDuplicates,retry?n:0);
      assert(!result.truncatedAtLimit && !result.hadInsertErrors);
      console.log(JSON.stringify({n,round,retry,ms,unzip:extracted-started,parse,...stats,peak:process.memoryUsage.rss(),result}));
    }
  }
}

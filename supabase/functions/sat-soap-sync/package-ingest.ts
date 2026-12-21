import { Buffer } from 'node:buffer';
import {
  extractSoapFault,
  extractSoapTagText,
  parseSoapXmlDocument
} from '../_shared/soap-xml-parser.ts';
import { buildSatDescargaPaqueteSoapXml, fetchSatWithRetry } from './crypto-helpers.ts';
import { parseCfdiFull, type ParsedCfdiFull } from './cfdi-full-parser.ts';
import { applyIngestGuards } from './ingest-guards.ts';
import type { SupabaseClient } from './sat-client.ts';

export interface FflateUnzipModule {
  unzipSync: (
    data: Uint8Array,
    opts?: { filter?: (file: { name: string; originalSize: number }) => boolean }
  ) => Record<string, Uint8Array>;
}
export let fflateMod: FflateUnzipModule;
try {
  // @ts-ignore: Bun/Node resolves 'fflate'; Deno resolves 'npm:fflate@0.8.3'
  fflateMod = await import('fflate');
} catch {
  // @ts-ignore: Deno resolves 'npm:fflate@0.8.3'; tsc ignores npm: specifier
  fflateMod = await import('npm:fflate@0.8.3');
}

export interface IngestPackageResult {
  insertedCount: number;
  skippedDuplicates: number;
  totalParsed: number;
  hadInsertErrors: boolean;
  truncatedAtLimit: boolean;
  downloadedZip: boolean;
  skippedLocked?: number;
  skippedQuota?: number;
  invalidXml?: number;
  foreignRfc?: number;
}

export const MAX_XML_FILES_PER_PACKAGE = 2500;
export const MAX_SINGLE_FILE_UNCOMPRESSED_BYTES = 5 * 1024 * 1024;
export const MAX_TOTAL_UNCOMPRESSED_BYTES = 80 * 1024 * 1024;

export function extractSatPaqueteBase64(xmlText: string): string | null {
  const doc = parseSoapXmlDocument(xmlText);
  if (extractSoapFault(doc)) return null;
  return extractSoapTagText(doc, 'Paquete');
}

export async function ingestSatPackage(params: {
  supabase: SupabaseClient;
  companyId: string;
  companyRfc: string;
  idPaq: string;
  cerBase64: string;
  privateKeyPem: string;
  authHeader: string;
}): Promise<IngestPackageResult> {
  const { supabase, companyId, companyRfc, idPaq, cerBase64, privateKeyPem, authHeader } = params;
  const { soapXml: descXml } = buildSatDescargaPaqueteSoapXml({
    rfcSolicitante: companyRfc,
    idPaqueteSat: idPaq,
    certificateBase64: cerBase64,
    privateKeyPem
  });

  const descRes = await fetchSatWithRetry(
    'https://cfdidescargamasiva.clouda.sat.gob.mx/DescargaMasivaService.svc',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml;charset=UTF-8',
        SOAPAction: 'http://DescargaMasivaTerceros.sat.gob.mx/IDescargaMasivaTercerosService/Descargar',
        Authorization: authHeader
      },
      body: descXml,
      signal: AbortSignal.timeout(30000)
    }
  );
  if (!descRes.ok) {
    return { insertedCount: 0, skippedDuplicates: 0, totalParsed: 0, hadInsertErrors: true, truncatedAtLimit: false, downloadedZip: false };
  }

  const descText = await descRes.text();
  const paqueteB64 = extractSatPaqueteBase64(descText);
  if (!paqueteB64) {
    return { insertedCount: 0, skippedDuplicates: 0, totalParsed: 0, hadInsertErrors: true, truncatedAtLimit: false, downloadedZip: false };
  }

  const zipBuf = Buffer.from(paqueteB64, 'base64');
  const downloadedZip = zipBuf.length > 0;
  let xmlEntryCount = 0;
  let totalUncompressedBytes = 0;
  let truncatedAtLimit = false;
  const unzipped = fflateMod.unzipSync(zipBuf, {
    filter(file) {
      if (!file.name.toLowerCase().endsWith('.xml')) return false;
      xmlEntryCount += 1;
      if (xmlEntryCount > MAX_XML_FILES_PER_PACKAGE) {
        truncatedAtLimit = true;
        return false;
      }
      if (file.originalSize > MAX_SINGLE_FILE_UNCOMPRESSED_BYTES) {
        truncatedAtLimit = true;
        return false;
      }
      if (totalUncompressedBytes + file.originalSize > MAX_TOTAL_UNCOMPRESSED_BYTES) {
        truncatedAtLimit = true;
        return false;
      }
      totalUncompressedBytes += file.originalSize;
      return true;
    }
  });

  const parsedList: Array<{ parsed: ParsedCfdiFull; xmlRaw: string }> = [];
  const rfc = companyRfc.trim().toUpperCase();
  if (!rfc) throw new Error('Falta el RFC de la empresa para validar el paquete.');
  let foreignRfc = 0;
  let invalidXml = 0;
  const decoder = new TextDecoder();
  for (const fName of Object.keys(unzipped)) {
    if (!fName.toLowerCase().endsWith('.xml')) continue;
    const xmlRaw = decoder.decode(unzipped[fName]);
    delete unzipped[fName];
    try {
      const parsed = parseCfdiFull(xmlRaw);
      if (!parsed?.uuid) invalidXml++;
      else if (parsed.emisorRfc.trim().toUpperCase() !== rfc && parsed.receptorRfc.trim().toUpperCase() !== rfc) foreignRfc++;
      else parsedList.push({ parsed, xmlRaw });
    } catch {
      invalidXml++;
    }
  }
  if (parsedList.length === 0) {
    return { insertedCount: 0, skippedDuplicates: 0, totalParsed: 0, hadInsertErrors: false, truncatedAtLimit, downloadedZip, invalidXml, foreignRfc };
  }

  const uuids = Array.from(new Set(parsedList.map((p) => p.parsed.uuid)));
  const existingUuids = new Set<string>();
  // Un único POST evita enlaces largos al validar miles de UUID.
  if (uuids.length > 100 && typeof supabase.rpc === 'function') {
    const { data, error } = await supabase.rpc('erp_existing_uuids', { p_company: companyId, ids: uuids });
    if (error || !Array.isArray(data) || !data.every(id => typeof id === 'string')) {
      throw new Error('No se pudo verificar si los comprobantes ya existen.');
    }
    for (const id of data) existingUuids.add(id);
  } else for (let i = 0; i < uuids.length; i += 100) {
    const chunk = uuids.slice(i, i + 100);
    const { data: exRows, error } = await supabase
      .from('cfdi_documents')
      .select('uuid')
      .eq('company_id', companyId)
      .in('uuid', chunk);
    if (error) throw new Error('No se pudo verificar si los comprobantes ya existen.');
    for (const row of exRows || []) existingUuids.add(row.uuid);
  }

  const toInsert: Array<Record<string, unknown> & { fecha: string }> = [];
  let skippedDuplicates = 0;
  for (const item of parsedList) {
    const p = item.parsed;
    if (existingUuids.has(p.uuid)) {
      skippedDuplicates += 1;
      continue;
    }
    existingUuids.add(p.uuid);

    const dir = p.emisorRfc.trim().toUpperCase() === rfc ? 'EMITIDO' : 'RECIBIDO';
    toInsert.push({
      id: `cfdi_${crypto.randomUUID().slice(0, 12)}`,
      company_id: companyId,
      uuid: p.uuid,
      direction: dir,
      tipo_comprobante: p.tipoComprobante || 'I',
      serie: p.serie || '',
      folio: p.folio || '',
      fecha: p.fecha || new Date().toISOString(),
      fecha_pago: p.fechaPago ?? null,
      emisor_rfc: p.emisorRfc,
      emisor_nombre: p.emisorNombre || 'PROVEEDOR SAT',
      receptor_rfc: p.receptorRfc,
      receptor_nombre: p.receptorNombre || companyRfc,
      concepto_principal: p.conceptoPrincipal || 'Operación comercial',
      clave_prod_serv: p.claveProdServ || '80101500',
      moneda: p.moneda || 'MXN',
      tipo_cambio: p.tipoCambio || 1,
      tipo_cambio_invalido: Boolean(p.tipoCambioInvalido),
      subtotal: p.subtotal || 0,
      descuento: p.descuento || 0,
      iva_trasladado: p.ivaTrasladado || 0,
      isr_retenido: p.isrRetenido || 0,
      iva_retenido: p.ivaRetenido || 0,
      total: p.total || 0,
      metodo_pago: p.metodoPago || 'PUE',
      forma_pago: p.formaPago || '03',
      uso_cfdi: p.usoCfdi || 'G03',
      uuid_relacionado: p.uuidRelacionado || null,
      exportacion: p.exportacion ?? null,
      informacion_global: p.informacionGlobal ?? null,
      carta_porte: p.cartaPorte ?? null,
      tax_breakdown: p.taxBreakdown ?? null,
      related_docs: p.relatedDocs ?? null,
      xml_raw: item.xmlRaw
    });
  }

  // Liberar XML descartados y objetos del parser antes de esperar las consultas y el guardado.
  const totalParsed = parsedList.length;
  parsedList.length = 0;
  existingUuids.clear();
  uuids.length = 0;
  // P0-03: service_role omite RLS/triggers → validar candados de periodo y cupo mensual.
  const guarded = await applyIngestGuards(supabase, companyId, toInsert);
  if (guarded.allowed !== toInsert) toInsert.length = 0;

  let totalIngested = 0;
  let hadInsertErrors = false;
  // Mantener orden de recepción y acotar la memoria para XML voluminosos.
  while (guarded.allowed.length) {
    let i = 0;
    let units = 0;
    while (i < guarded.allowed.length && i < 250) {
      const length = String(guarded.allowed[i]?.xml_raw ?? '').length;
      if (i > 0 && units + length > 1024 * 1024) break;
      units += length;
      i++;
    }
    const batch = guarded.allowed.splice(0, i);
    const { data: insertedRows, error: insErr } = await supabase
      .from('cfdi_documents')
      .upsert(batch, { onConflict: 'company_id,uuid', ignoreDuplicates: true })
      .select('id');
    if (!insErr && Array.isArray(insertedRows)) {
      const inserted = insertedRows.length;
      totalIngested += inserted;
      skippedDuplicates += Math.max(0, batch.length - inserted);
    } else {
      hadInsertErrors = true;
      console.warn('[Error batch upsert CFDI]', insErr);
    }
  }
  return {
    insertedCount: totalIngested,
    skippedDuplicates,
    totalParsed,
    hadInsertErrors,
    truncatedAtLimit,
    downloadedZip,
    skippedLocked: guarded.skippedLocked,
    skippedQuota: guarded.skippedQuota,
    foreignRfc,
    invalidXml
  };
}

import { deflateSync, strToU8, Zip, ZipPassThrough } from 'fflate';
import { apiClient } from '../../lib/api-client';
import { downloadBlobFile } from '../../lib/formatters';
import { vaultBlockSize, type VaultReader } from '../../shared/vault-query';
import type { CfdiDocument } from '../../shared/types';
import { vaultXmlName } from './exportCfdisZip';
import { downloadVaultCsv, vaultCsvPart } from './exportCfdisCsv';

async function* vaultPages(company: string, ids: string[], xml: boolean, reader: VaultReader = apiClient) {
  for (let i = 0; i < ids.length; i += vaultBlockSize) {
    const keys = ids.slice(i, i + vaultBlockSize);
    yield await reader.getVaultRows(company, keys, xml);
  }
}

export async function readSelection(company: string, ids: string[], signal: AbortSignal) {
  const result: CfdiDocument[] = [];
  for await (const docs of vaultPages(company, ids, false)) {
    signal.throwIfAborted();
    result.push(...docs);
  }
  return result;
}

// Cada XML se comprime de una vez. El directorio ZIP conserva el CRC y el nombre,
// sin retener un compresor con su propio búfer de trabajo por cada comprobante.
class XmlEntry extends ZipPassThrough {
  override compression = 8;
  protected override process(data: Uint8Array<ArrayBuffer>, final: boolean) {
    this.ondata(null, deflateSync(data, { level: 6 }), final);
  }
}

async function buildVaultZip(pages: AsyncIterable<CfdiDocument[]>) {
  const names = new Set<string>();
  const parts: Blob[] = [];
  let chunks: BlobPart[] = [];
  const zip = new Zip((error, data) => {
    if (error) throw error;
    chunks.push(data);
  });
  for await (const docs of pages) {
    for (const doc of docs) {
      if (!doc.xmlRaw?.trim()) continue;
      const entry = new XmlEntry(vaultXmlName(doc, names));
      zip.add(entry);
      entry.push(strToU8(doc.xmlRaw), true);
    }
    parts.push(new Blob(chunks));
    chunks = [];
  }
  zip.end();
  return { count: names.size, blob: new Blob([...parts, ...chunks], { type: 'application/zip' }) };
}

export async function saveVaultFile(
  company: string, rfc: string, year: number, period: number, ids: string[], zip: boolean
) {
  const pages = vaultPages(company, ids, zip);
  if (!zip) {
    const parts: Blob[] = [];
    for await (const docs of pages) parts.push(new Blob([vaultCsvPart(docs, parts.length === 0)]));
    if (parts.length) downloadVaultCsv(parts, rfc, year, period);
    return ids.length;
  }
  const { count, blob } = await buildVaultZip(pages);
  if (count) downloadBlobFile(`XML_ADD_${rfc}_${year}_P${String(period).padStart(2, '0')}.zip`, blob);
  return count;
}

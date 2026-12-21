import { sha256Hex, sourceDigest } from './huellaPdf';
import { isPdfDocument, MAX_PDF } from '../../../supabase/functions/librecarga/pdf';
import { getRequiredSupabase } from '../supabase';
import type { TypedSupabaseClient } from '../supabase';
export type PdfSource = { event: string; support: string } | { document: string };
const pathPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\/([\da-f]{64})\.pdf$/;
export async function resolveOriginalPdf(
  company: string,
  source: PdfSource,
  db: TypedSupabaseClient = getRequiredSupabase(),
  signal?: AbortSignal,
) {
  const expected = 'event' in source ? sourceDigest(source.support) : null;
  if (
    !company || ('event' in source && (!source.event || !expected)) ||
    ('document' in source && !source.document)
  ) throw Error('Falta un respaldo PDF acreditado en LibreCarga.');
  let q = db.rpc(
    'lc_pdf',
    'event' in source
      ? { p_company: company, p_event: source.event }
      : { p_company: company, p_document: source.document },
  );
  if (signal) q = q.abortSignal(signal);
  const { data, error } = await q;
  if (error) {
    throw Error('No se pudo autorizar el PDF para esta empresa. Revisa tu acceso y vuelve a intentar.');
  }
  if (!data) throw Error('El PDF original no está disponible para este documento.');
  const digest = data.length === 105 ? pathPattern.exec(data)?.[1] : undefined;
  if (!digest || (expected && digest !== expected)) {
    throw Error('La referencia del PDF no coincide con el respaldo de LibreCarga.');
  }
  return { path: data, digest };
}
export async function downloadOriginalPdf(
  company: string,
  source: PdfSource,
  db: TypedSupabaseClient = getRequiredSupabase(),
  signal?: AbortSignal,
): Promise<Blob> {
  const { path, digest } = await resolveOriginalPdf(company, source, db, signal);
  const { data, error } = await db.storage.from('librecarga-pdf').download(path, {}, {
    signal,
    cache: 'no-store',
  });
  if (error || !data) throw Error('No se pudo recuperar el PDF original. Vuelve a intentar.');
  if (data.size > MAX_PDF) throw Error('El archivo PDF excede el límite de 10 MiB.');
  const bytes = await data.arrayBuffer();
  if ((await sha256Hex(bytes)) !== digest) {
    throw Error('El archivo recibido no coincide con la huella SHA-256 acreditada.');
  }
  if (!await isPdfDocument(data)) {
    throw Error('El contenido verificado no es un archivo PDF.');
  }
  signal?.throwIfAborted();
  return data.slice(0, data.size, 'application/pdf');
}

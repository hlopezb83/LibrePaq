import { getRequiredSupabase, isCloudBackendActive } from './supabase';
import { fetchWithTimeout, handleResponse } from './api/api-helpers';
import { isGuestDemoMode } from './sandbox/guest-demo-mode';
import { maxPdfBytes, type DossierCommand, type DocumentRow, type Dossier } from '../shared/fiscal-dossier';

export async function dossierRequest<T>(companyId: string, month: number, cmd: DossierCommand): Promise<T> {
  if (isGuestDemoMode()) throw new Error('Expediente no disponible en demo.');
  if (isCloudBackendActive()) {
    const { data, error } = await getRequiredSupabase().rpc('fiscal_dossier', {
      p_company: companyId, p_month: month, p_cmd: cmd
    });
    if (error) throw new Error(error.code === '23505' ? 'Referencia de pago ya registrada.' : error.message);
    return data as T;
  }
  return handleResponse<T>(await fetchWithTimeout('/api/fiscal-dossier', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ companyId,month,...cmd })
  }));
}
export async function readPdf(file: File) {
  if (!file || !file.size || file.size > maxPdfBytes || !/\.pdf$/i.test(file.name))
    throw new Error('Seleccione un PDF de hasta 6 MiB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = '';
  for (let i=0; i<bytes.length; i+=16384) raw += String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(raw);
}
function saveFile(name: string, type: string, data: Uint8Array) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([new Uint8Array(data)], { type }));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function downloadEvidence(companyId: string, month: number, dossier: Dossier, single?: DocumentRow) {
  const files: Record<string,Uint8Array> = {};
  const { strToU8, zipSync } = await import('fflate');
  for (const row of single ? [single] : dossier.documents) {
    const result = await dossierRequest<{ pdf: string }>(companyId,month,{ action:'download', id:row.id });
    const bytes = Uint8Array.from(atob(result.pdf), c => c.charCodeAt(0));
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), b => b.toString(16).padStart(2,'0')).join('');
    if (hash !== row.hash) throw new Error('La huella del archivo no coincide con el original.');
    if (single) return saveFile(row.name,'application/pdf',bytes);
    files[row.folio + '/' + row.kind + '-' + row.id + '.pdf'] = bytes;
  }
  files['indice.json'] = strToU8(JSON.stringify({ companyId, month, documents:dossier.documents, reviews:dossier.reviews, journal:dossier.journal },null,2));
  saveFile('Expediente-' + month + '.zip','application/zip',zipSync(files,{level:0}));
}

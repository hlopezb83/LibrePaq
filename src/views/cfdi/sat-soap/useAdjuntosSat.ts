export interface SatFileSelection { target: { files: ArrayLike<File> | null } }
import { useLayoutEffect, useRef } from 'react';
import { toFriendlyErrorMessage } from '../../../lib/friendly-error';
import { fileToBase64 } from './satSoapHelpers';
import type { useEstadoDescargaSat } from './useEstadoDescargaSat';

type Attachment = 'certificate' | 'key';

export function useAdjuntosSat(datos: ReturnType<typeof useEstadoDescargaSat>, read = fileToBase64) {
  const {
    companyId, latestCompanyIdRef, isReadOnlyClient, setCerFileName, setKeyFileName,
    setCerBase64, setKeyBase64, setPanelError
  } = datos;
  const current = useRef({ certificate: 0, key: 0, message: 0 });
  useLayoutEffect(() => () => {
    current.current = { certificate: 0, key: 0, message: 0 };
  }, [companyId, isReadOnlyClient]);

  // Reserve both slots before the first await. A second selection can replace
  // a single file without invalidating a concurrent read of the other one.
  async function loadFiles(files: Partial<Record<Attachment, File>>, invalidFiles: string[], fallback: string) {
    if (isReadOnlyClient || companyId !== latestCompanyIdRef.current) return;
    const scope = current.current;
    const active = () => scope === current.current && companyId === latestCompanyIdRef.current;
    const request = ++scope.message;
    const slots = ['certificate', 'key'] as const;
    for (const slot of slots) if (files[slot]) scope[slot] = request;
    try {
      for (const slot of slots) {
        const file = files[slot];
        if (!file || scope[slot] !== request) continue;
        const content = await read(file);
        if (!active()) return;
        if (scope[slot] !== request) continue;
        if (slot === 'certificate') {
          setCerBase64(content);
          setCerFileName(file.name);
        } else {
          setKeyBase64(content);
          setKeyFileName(file.name);
        }
      }
      if (scope.message === request) setPanelError(invalidFiles.length
        ? `Formato no compatible (${invalidFiles.join(', ')}). Arrastra únicamente archivos .cer y .key de tu e.firma.`
        : null);
    } catch (err: unknown) {
      if (active() && scope.message === request) setPanelError(toFriendlyErrorMessage(err, fallback));
    }
  }

  const handleCerSelect = async (e: SatFileSelection) => {
    const certificate = e.target.files?.[0];
    if (certificate) await loadFiles({ certificate }, [], 'No se pudo leer el archivo .cer');
  };

  const handleKeySelect = async (e: SatFileSelection) => {
    const key = e.target.files?.[0];
    if (key) await loadFiles({ key }, [], 'No se pudo leer el archivo .key');
  };

  const handleFilesDrop = async (files: File[]) => {
    const selected: Partial<Record<Attachment, File>> = {};
    const invalidFiles: string[] = [];
    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.cer') || lower.endsWith('.crt')) selected.certificate = file;
      else if (lower.endsWith('.key') || lower.endsWith('.der')) selected.key = file;
      else invalidFiles.push(file.name);
    }
    await loadFiles(selected, invalidFiles, 'Error al leer los archivos de e.firma');
  };

  return { handleCerSelect, handleKeySelect, handleFilesDrop };
}

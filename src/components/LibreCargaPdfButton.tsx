import { useEffect, useRef, useState } from 'react';
import { Button } from './ui';
import { downloadBlobFile } from '../lib/formatters';
import { downloadOriginalPdf, type PdfSource } from '../lib/librecarga/pdf';

interface Props {
  company: string;
  source: PdfSource;
  reference: string;
}
export function LibreCargaPdfButton({ company, source, reference }: Props) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const request = useRef<AbortController | null>(null);
  const identity = 'event' in source ? source.event + source.support : source.document;
  useEffect(() => {
    setBusy(false);
    setMessage('');
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [company, identity]);
  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage('');
    try {
      const file = await downloadOriginalPdf(company, source, undefined, controller.signal);
      if (controller.signal.aborted) return;
      const name = reference.replace(/[^a-z\d._-]+/gi, '-').slice(0, 90) || 'documento';
      downloadBlobFile(name + '.pdf', file);
      setMessage('PDF original verificado y descargado.');
    } catch (error) {
      if (!controller.signal.aborted) {
        setMessage(error instanceof Error ? error.message : 'No se pudo descargar el PDF.');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <div className='space-y-1'>
      <Button type='button' variant='secondary' size='sm' onClick={() => void download()} loading={busy}>
        Descargar PDF original
      </Button>
      {message && <p role='status' className='text-sm'>{message}</p>}
    </div>
  );
}

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Period } from '../lib/bank-review';
import { statementPdf, type StatementReceipt } from '../lib/librecarga/estados';

type Detail = { scope: Period & { account?: string }; item: StatementReceipt; page?: number };
export function OriginalBancario({ scope, item, page }: Detail) {
  const file = useQuery({
    retry: false, retryOnMount: false, gcTime: 0, refetchOnWindowFocus: false,
    queryKey: ['erp27-original', scope, item.id, item.support],
    queryFn: ({ signal }) => statementPdf(item, signal),
  });
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!file.data) return;
    const path = URL.createObjectURL(file.data);
    setUrl(path);
    return () => URL.revokeObjectURL(path);
  }, [file.data]);
  if (file.isError) return <p role="alert">No se pudo verificar el original. Revisa tu acceso.{' '}
    <button type="button" className="underline" onClick={() => void file.refetch()}>Reintentar</button></p>;
  if (!url) return <p role="status">Verificando el PDF…</p>;
  return <div className="flex flex-wrap gap-4 font-medium text-blue-800">
    <a className="underline" target="_blank" rel="noopener noreferrer" href={page ? url + '#page=' + page : url}>Abrir PDF en otra pestaña{page ? ' · pág. ' + page : ''}</a>
    <a className="underline" download={'Estado-' + item.from + '-' + item.currency + '.pdf'} href={url}>Descargar original</a>
  </div>;
}

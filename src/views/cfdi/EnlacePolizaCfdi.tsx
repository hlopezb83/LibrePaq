import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ExternalLink } from 'lucide-react';
import { useOptionalCompany } from '../../context/CompanyContext';
import { apiClient } from '../../lib/api-client';
import { linkedPolizaSearch } from '../../lib/linked-poliza';
import type { CfdiDocument } from '../../shared/types';

interface EnlaceProps {
  row: Pick<CfdiDocument, 'companyId' | 'polizaId' | 'polizaFolio'>;
  label?: string;
  onOpen?: () => void;
}

export function EnlacePolizaCfdi({ row, label, onOpen }: EnlaceProps) {
  const navigate = useNavigate();
  const session = useOptionalCompany();
  const { companyId, polizaId, polizaFolio } = row;
  const [state, setState] = useState<'idle' | 'loading' | 'missing' | 'error'>('idle');
  const request = useRef(0);
  useEffect(() => {
    setState('idle');
    return () => { request.current++; };
  }, [companyId, polizaId, session?.actorId, session?.activeCompanyId]);
  const busy = state === 'loading';
  async function open() {
    if (busy || !companyId || !polizaId || session?.activeCompanyId !== companyId) return;
    const id = ++request.current;
    setState('loading');
    try {
      // El periodo del pago puede ser distinto del timbrado y del selector global.
      const list = await apiClient.getPolizas(companyId, undefined, 'ALL', polizaId);
      if (request.current !== id) return;
      const saved = list.find(p => p.companyId === companyId && p.id === polizaId);
      if (!saved) return setState('missing');
      await navigate({ to: '/polizas', search: linkedPolizaSearch(saved) });
      if (request.current === id) {
        setState('idle');
        onOpen?.();
      }
    } catch {
      if (request.current === id) setState('error');
    }
  }
  return <div className="space-y-1">
    <button type="button" disabled={busy || session?.activeCompanyId !== companyId} onClick={open}
      className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg bg-blue-50 px-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-blue-700 disabled:opacity-65">
      {busy ? 'Localizando…' : label || 'Abrir ' + (polizaFolio || 'póliza')}
      <ExternalLink className="size-3" aria-hidden="true" />
    </button>
    {(state === 'missing' || state === 'error') && <p role="status" className="max-w-48 whitespace-normal text-xs text-amber-950">
      {state === 'missing' ? 'Póliza vinculada no disponible. Verifica el enlace con Contabilidad.' :
        'No se pudo consultar la póliza. Vuelve a pulsar Abrir.'}
    </p>}
  </div>;
}

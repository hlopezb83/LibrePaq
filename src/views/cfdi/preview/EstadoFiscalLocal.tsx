import { useEffect, useState } from 'react';
import { z } from 'zod';
import { isGuestDemoMode } from '../../../lib/sandbox/guest-demo-mode';
import { getRequiredSupabase, isCloudBackendActive } from '../../../lib/supabase';
import type { CfdiDocument } from '../../../shared/types';

const sources = { manual: 'Consulta manual', metadata: 'Metadatos SAT', uuid: 'Consulta por UUID', vault: 'Registro local' };
const checkSchema = z.object({
  satCheckedAt: z.iso.datetime({ offset: true }).nullable(),
  satSource: z.enum(['manual', 'metadata', 'uuid', 'vault']),
});
const fallback = 'Registro local · sin fecha de verificación';

export function fuenteFiscal(value: unknown) {
  const row = checkSchema.safeParse(value);
  if (!row.success || !row.data.satCheckedAt) return fallback;
  const date = new Date(row.data.satCheckedAt);
  const when = date.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone: 'America/Mexico_City' });
  return sources[row.data.satSource] + ' · ' + when + ' CDMX';
}

export function EstadoFiscalLocal({ cfdi }: { cfdi: CfdiDocument }) {
  const { companyId, id, statusSat, estatusCancelacion, sinEstadoSat } = cfdi;
  const [result, setResult] = useState<{ key: string; label: string }>();
  const key = JSON.stringify([companyId, id, statusSat, estatusCancelacion]);
  useEffect(() => {
    if (!companyId || !id || sinEstadoSat || !isCloudBackendActive() || isGuestDemoMode()) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      const { data, error } = await getRequiredSupabase().rpc('erp_cfdi_checks', {
        p_company: companyId, p_ids: [id],
      }).abortSignal(signal);
      if (!signal.aborted && !error && data && typeof data === 'object' && Object.hasOwn(data, id)) {
        setResult({ key, label: fuenteFiscal(Reflect.get(data, id)) });
      }
    }
    void read().catch(() => { if (!signal.aborted) setResult(undefined); });
    return () => controller.abort();
  }, [companyId, id, key, sinEstadoSat]);
  const phase = estatusCancelacion?.trim();
  return <div className="space-y-1 text-xs text-slate-700 sm:text-right">
    <p>{!sinEstadoSat && result?.key === key ? result.label : fallback}</p>
    {phase && !/^(en proceso|ninguno|no aplica)$/i.test(phase) && <p>Trámite de cancelación · {phase}</p>}
    {cfdi.tipoComprobante === 'P' && <>
      <p>{cfdi.polizaFolio ? 'Póliza vinculada · ' + cfdi.polizaFolio : cfdi.polizaId ? 'Con póliza' : 'Sin póliza vinculada'}.
        {' '}Consulta la conciliación en Bancos.</p>
      {(cfdi.repSustituto || statusSat === 'CANCELADO' || /proceso|rechaz/i.test(phase ?? '')) &&
        <p>Acuse de cancelación · sin confirmar en la Bóveda</p>}
    </>}
  </div>;
}

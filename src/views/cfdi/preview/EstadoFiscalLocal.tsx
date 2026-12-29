import { useEffect, useState } from 'react';
import { z } from 'zod';
import { consultarVigenciaLocal } from '../../../lib/consulta-comprobante';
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
  const { companyId, id, uuid, statusSat, estatusCancelacion, sinEstadoSat } = cfdi;
  type Check = Awaited<ReturnType<typeof consultarVigenciaLocal>>;
  const [result, setResult] = useState<{ key: string; data: Check }>();
  const key = JSON.stringify([companyId, id, uuid, statusSat, estatusCancelacion]);
  useEffect(() => {
    if (sinEstadoSat) return;
    const controller = new AbortController();
    const { signal } = controller;
    void consultarVigenciaLocal(companyId, id, uuid, statusSat, signal).then(data => {
      if (!signal.aborted) setResult({ key, data });
    }).catch(() => { if (!signal.aborted) setResult(undefined); });
    return () => controller.abort();
  }, [companyId, id, uuid, statusSat, key, sinEstadoSat]);
  const current = !sinEstadoSat && result?.key === key ? result.data : null;
  const pairs = current?.substitutions ?? [];
  const phase = estatusCancelacion?.trim();
  return <div className="space-y-1 text-xs text-slate-700 sm:text-right">
    <p>{fuenteFiscal(current)}</p>
    {pairs.map(pair => <p key={pair.originalUuid + pair.replacementUuid} className="break-words">
      {pair.originalFolio || pair.originalUuid} → {pair.replacementFolio || pair.replacementUuid} · Sustitución según el XML.
      {' '}Original · {pair.originalSatStatus || 'sin estado confirmado'}
      {pair.cancellationStatus && ' · ' + pair.cancellationStatus}
    </p>)}
    {!pairs.length && phase && !/^(en proceso|ninguno|no aplica)$/i.test(phase) && <p>Trámite de cancelación · {phase}</p>}
    {cfdi.tipoComprobante === 'P' && <>
      <p>{cfdi.polizaFolio ? 'Póliza vinculada · ' + cfdi.polizaFolio : cfdi.polizaId ? 'Con póliza' : 'Sin póliza vinculada'}.
        {' '}Consulta la conciliación en Bancos.</p>
      {(pairs.length > 0 || cfdi.repSustituto || statusSat === 'CANCELADO' || /proceso|rechaz/i.test(phase ?? '')) &&
        <p>Acuse de cancelación · sin confirmar en la Bóveda</p>}
    </>}
  </div>;
}

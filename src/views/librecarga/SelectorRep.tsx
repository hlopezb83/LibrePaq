import type { UseQueryResult } from '@tanstack/react-query';
import type { repCandidates } from '../../lib/librecarga/servicio';
import type { BridgeData } from '../../lib/librecarga/types';
import { input, message, money } from './comun';
import { c210 } from '../../components/ui/cls';

type Props = {
  reps: UseQueryResult<Awaited<ReturnType<typeof repCandidates>>>;
  batch?: BridgeData['supplierBatch'];
  value?: string;
  select: (uuid: string) => void;
};

export function SelectorRep({ reps, batch, value, select }: Props) {
  return (
    <>
      <label className={c210}>
        REP recibido de la bóveda
        <select className={input + ' erp-select-standalone'} value={value || ''} onChange={(e) => select(e.target.value)}>
          <option value=''>Seleccionar REP de la factura</option>
          {reps.data?.map((r) => (
            <option key={r.uuid} value={r.uuid}>
              {r.date} · {money(r.amount, r.currency)} · {r.uuid}
            </option>
          ))}
        </select>
        {reps.isError
          ? message(reps.error)
          : reps.data?.length === 0
          ? 'Importa el XML del REP relacionado en la bóveda para continuar.'
          : ''}
      </label>
      {batch && (
        <details>
          <summary>Ver las {batch.applications.length} aplicaciones de la transferencia</summary>
          <ul>
            {batch.applications.map((a) => (
              <li className='break-all' key={a.id}>{a.uuid} · {money(a.applied, a.currency)}</li>
            ))}
          </ul>
          <p>Si el REP cubre el lote completo, la aprobación resolverá todas estas aplicaciones.</p>
        </details>
      )}
    </>
  );
}

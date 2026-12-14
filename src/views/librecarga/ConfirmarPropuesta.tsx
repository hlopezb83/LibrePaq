import { Partidas } from './Partidas';
import { Button } from '../../components/ui';
import type { Plan, Proposal } from '../../lib/librecarga/types';
import { money } from './comun';

export function ConfirmarPropuesta({ shown, data, disabled, approve }: {
  shown: Plan; data: Proposal['data']; disabled: boolean; approve: () => void;
}) {
  return (
    <div className='space-y-2'>
      {shown.poliza.supplierBatchId && data.supplierBatch && (
        <div role='status' className='rounded-md border p-3'>
          <p>Este REP cubre el lote completo. Al aprobar se vinculan todos estos pagos.</p>
          <ul>
            {data.supplierBatch.applications.map((a) => (
              <li key={a.id} className='break-all'>
                {a.uuid} · {money(a.amount, data.currency)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <Partidas shown={shown} currency={data.currency} reversal={data.state === 'cancelled'} />
      <Button
        disabled={disabled}
        onClick={approve}
      >
        Aprobar {data.state === 'cancelled' ? 'reversión' : 'propuesta'}
      </Button>
    </div>
  );
}

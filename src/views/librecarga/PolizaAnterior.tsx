import type { UseQueryResult } from '@tanstack/react-query';
import type { previousJournal } from '../../lib/librecarga/servicio';
import { message, money } from './comun';

export function PolizaAnterior({ prior, registered }: {
  prior: UseQueryResult<Awaited<ReturnType<typeof previousJournal>>>;
  registered: boolean;
}) {
  return (
    <details>
      <summary>{registered ? 'Póliza original y reversión registrada' : 'Póliza original y reversión propuesta'}</summary>
      {prior.isSuccess
        ? (
          <>
            <p>{prior.data.pol.tipo} {prior.data.pol.folio} · {prior.data.pol.fecha.slice(0, 10)}</p>
            <ul>
              {prior.data.rows.map((m, i) => (
                <li key={i}>
                  {String(m.account_code)} · {String(m.account_name)} · cargo inverso{' '}
                  {money(Number(m.abono))} · abono inverso {money(Number(m.cargo))}
                </li>
              ))}
            </ul>
          </>
        )
        : <p>{prior.isError ? message(prior.error) : 'Cargando partidas originales…'}</p>}
    </details>
  );
}
